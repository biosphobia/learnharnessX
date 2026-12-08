// The drawing surface: low-latency ink, palm rejection, pan/zoom, shapes, the
// whole-stroke eraser and the selection tool. Ported from ejuhelp's
// src/whiteboard/Whiteboard.tsx (a React effect over a zustand store) to a plain
// function over BoardModel; see THIRD-PARTY.md. Text blocks, pages and the debug
// HUD are not ported; pressure-dependent width and area selection are new.
import { normalizeBox, usableRegion } from "./export.ts";
import { MAX_SCALE, MIN_SCALE, newId, type BoardModel, type Box, type Ink, type Pt, type ShapeKind, type Stroke, type Tool } from "./model.ts";
import { buildShapePoints, drawStroke, drawStrokeTail, strokeBounds, strokeHit, type Palette } from "./render.ts";

const ERASER_RADIUS = 14; // screen px
const STYLUS_MAX = 14; // px: a lone touch this tiny (and positive) is treated as a stylus tip
const PALM_AFTER_PEN_MS = 350; // a touch this soon after the pen lifts is a resting palm
const TOUCH_TO_PEN_MS = 200; // a pen pointer this soon after a stylus touch continues its stroke
const HANDLE_HIT = 24; // screen px

export interface ToolState { tool: Tool; color: Ink; size: number; shape: ShapeKind; fingerDraw: boolean }
export interface View { scale: number; x: number; y: number }
export interface BoardCanvasOptions {
  model: BoardModel;
  /** Live tool choices; call toolsChanged() after mutating. */
  tools: ToolState;
  /** Pan and zoom, mutated in place so it survives closing the pane. */
  view: View;
  palette(): Palette;
  /** The pen (or a drawing finger) went down or lifted. */
  setInking(on: boolean): void;
  /** Selection appeared, changed or went away. */
  onSelection?(): void;
}
export interface BoardCanvas {
  dispose(): void;
  toolsChanged(): void;
  paletteChanged(): void;
  resetView(): void;
  hasSelection(): boolean;
  deleteSelection(): void;
  /** Let the learner drag one rectangle; resolves it in board coordinates, or
   * undefined when cancelled. Returns cancel. */
  selectRegion(done: (box: Box | undefined) => void): () => void;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
type XY = { x: number; y: number };
type Live = { tx: number; ty: number; scale: number; rot: number };
type DrawKind = "pen" | "finger" | "touch-pen";
interface Drawing { color: Ink; size: number; pen: boolean; points: Pt[] }
interface Manip {
  type: "marquee" | "move" | "scale" | "rotate" | "vertex";
  pointerId: number;
  startWorld: XY;
  center: XY;
  startDist: number;
  startAngle: number;
  snapshot: Map<string, Stroke>;
  live: Live;
  // vertex edit only: which shape and corner are dragged, and its live points
  shapeId?: string;
  vertexIndex?: number;
  livePoints?: Pt[];
}
const IDENT: Live = { tx: 0, ty: 0, scale: 1, rot: 0 };

export function mountBoardCanvas(canvas: HTMLCanvasElement, options: BoardCanvasOptions): BoardCanvas {
  const { model, tools, view: vp } = options;
  // desynchronized = low-latency canvas (skips compositor sync): noticeably less pen lag.
  const ctx = canvas.getContext("2d", { desynchronized: true });
  const cache = document.createElement("canvas");
  const cctx = cache.getContext("2d");
  if (!ctx || !cctx) throw new Error("Could not create the drawing canvas.");
  let palette = options.palette();

  let dpr = Math.max(1, window.devicePixelRatio || 1);
  let cacheDirty = true, rafId = 0, skipInvalidate = false, disposed = false;
  let penSeen = false; // once a real "pen" pointer was seen, trust it for drawing
  let lastPenUp = 0; // when the pen last lifted: a touch right after it is a resting palm

  // interaction state
  let drawing: Drawing | null = null;
  // shapes tool: rubber-band a shape between two board points, commit on release
  let shapeDraft: { kind: ShapeKind; color: Ink; size: number; start: XY; cur: XY } | null = null;
  let shapePointer: number | null = null;
  let erasing = false;
  const pendingErase = new Set<string>();
  let eraserScreen: XY | null = null;
  let drawId: number | null = null;
  let drawKind: DrawKind | null = null;
  let activeStylusTouchId: number | null = null;
  let touchPenStartTime = 0; // never upgrade a stale or stuck touch
  let liveLastIdx = 0; // last curve of the live stroke already painted (see drawStrokeTail)
  let cacheVp = { scale: 1, x: 0, y: 0 }; // the view the cache bitmap was drawn for
  let quickView = false; // pan/zoom in progress: move the cached image, redraw sharply after
  let quickTimer: ReturnType<typeof setTimeout> | undefined;

  const touches = new Map<number, XY>();
  let mousePan: { pointerId: number; x: number; y: number; vx: number; vy: number } | null = null;
  let gestureActive = false;
  let gesture: { cx: number; cy: number; dist: number; vx: number; vy: number; scale: number } | null = null;

  // ---- selection (select tool: marquee -> move / scale / rotate / delete) ----
  let selectedIds: string[] = [];
  let selBox: Box | null = null;
  let marquee: { x0: number; y0: number; x1: number; y1: number } | null = null; // board coordinates
  const manipHidden = new Set<string>();
  let manip: Manip | null = null;
  // ---- area selection for an attachment: one drag, whatever the tool ----
  let region: { done(box: Box | undefined): void; pointerId: number | null; start: XY; cur: XY } | null = null;

  const setInking = (on: boolean) => { try { options.setInking(on); } catch { /* the board keeps drawing */ } };
  const selectionChanged = () => { try { options.onSelection?.(); } catch { /* chrome only */ } };

  // ---- geometry ----
  // The canvas position, read once per interaction: reading it for every input
  // point can force a layout in the middle of a stroke.
  let cachedRect: DOMRect | null = null;
  const rect = () => (cachedRect ??= canvas.getBoundingClientRect());
  const freshRect = () => { cachedRect = null; };
  function toWorld(clientX: number, clientY: number): XY {
    const r = rect();
    return { x: (clientX - r.left - vp.x) / vp.scale, y: (clientY - r.top - vp.y) / vp.scale };
  }
  function localPt(clientX: number, clientY: number): XY {
    const r = rect();
    return { x: clientX - r.left, y: clientY - r.top };
  }
  const worldToScreen = (wx: number, wy: number): XY => ({ x: wx * vp.scale + vp.x, y: wy * vp.scale + vp.y });
  const isStylus = (touch: Touch) => (touch as Touch & { touchType?: string }).touchType === "stylus";
  // Raw pressure jitters from sample to sample; easing it keeps the width even.
  function eased(raw: number): number {
    const last = drawing?.points[drawing.points.length - 1];
    const value = raw > 0 ? Math.min(1, raw) : 0.5;
    return last ? last.p + (value - last.p) * 0.5 : value;
  }
  function touchPoint(touch: Touch): Pt {
    const world = toWorld(touch.clientX, touch.clientY);
    return { x: world.x, y: world.y, p: eased(touch.force) };
  }
  function pointerPoint(event: PointerEvent): Pt {
    const world = toWorld(event.clientX, event.clientY);
    return { x: world.x, y: world.y, p: drawing?.pen && event.pointerType === "pen" ? eased(event.pressure) : 0.5 };
  }
  function setWorldTransform(c: CanvasRenderingContext2D): void {
    c.setTransform(vp.scale * dpr, 0, 0, vp.scale * dpr, vp.x * dpr, vp.y * dpr);
  }

  // ---- rendering ----
  function drawGrid(c: CanvasRenderingContext2D): void {
    const step = 40;
    if (step * vp.scale < 12) return;
    const x0 = Math.floor(-vp.x / vp.scale / step) * step, y0 = Math.floor(-vp.y / vp.scale / step) * step;
    const x1 = (canvas.clientWidth - vp.x) / vp.scale, y1 = (canvas.clientHeight - vp.y) / vp.scale;
    c.save();
    c.globalAlpha = 0.45; c.strokeStyle = palette.grid; c.lineWidth = 1 / vp.scale;
    c.beginPath();
    for (let x = x0; x <= x1; x += step) { c.moveTo(x, y0); c.lineTo(x, y1); }
    for (let y = y0; y <= y1; y += step) { c.moveTo(x0, y); c.lineTo(x1, y); }
    c.stroke();
    c.restore();
  }
  function renderCache(): void {
    cctx!.setTransform(1, 0, 0, 1, 0, 0);
    cctx!.fillStyle = palette.background;
    cctx!.fillRect(0, 0, cache.width, cache.height);
    setWorldTransform(cctx!);
    drawGrid(cctx!);
    // Only strokes that can be seen are drawn.
    const x0 = -vp.x / vp.scale, y0 = -vp.y / vp.scale;
    const x1 = (canvas.clientWidth - vp.x) / vp.scale, y1 = (canvas.clientHeight - vp.y) / vp.scale;
    for (const stroke of model.strokes) {
      if (pendingErase.has(stroke.id) || manipHidden.has(stroke.id)) continue;
      const box = strokeBounds(stroke);
      if (box.maxX < x0 || box.minX > x1 || box.maxY < y0 || box.minY > y1) continue;
      drawStroke(cctx!, stroke, palette);
    }
    cacheVp = { scale: vp.scale, x: vp.x, y: vp.y };
    cacheDirty = false;
  }
  function dashedRect(a: XY, b: XY): void {
    ctx!.save();
    ctx!.globalAlpha = 0.08; ctx!.fillStyle = palette.accent;
    ctx!.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx!.restore();
    ctx!.strokeStyle = palette.accent; ctx!.lineWidth = 1.5;
    ctx!.setLineDash([6, 4]); ctx!.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y); ctx!.setLineDash([]);
  }
  function render(): void {
    if (disposed) return;
    ctx!.setTransform(1, 0, 0, 1, 0, 0);
    if (quickView && !cacheDirty) {
      // Panning / zooming: move the image already drawn instead of drawing every
      // stroke again each frame; it is redrawn sharply once the view stops moving.
      const k = vp.scale / cacheVp.scale;
      ctx!.fillStyle = palette.background;
      ctx!.fillRect(0, 0, canvas.width, canvas.height);
      ctx!.setTransform(k, 0, 0, k, (vp.x - k * cacheVp.x) * dpr, (vp.y - k * cacheVp.y) * dpr);
      ctx!.drawImage(cache, 0, 0);
      ctx!.setTransform(1, 0, 0, 1, 0, 0);
    } else {
      if (cacheDirty) renderCache();
      ctx!.clearRect(0, 0, canvas.width, canvas.height);
      ctx!.drawImage(cache, 0, 0);
    }
    if (drawing && drawing.points.length) {
      setWorldTransform(ctx!);
      drawStroke(ctx!, { id: "tmp", color: drawing.color, size: drawing.size, points: drawing.points, ...(drawing.pen ? { pen: true } : {}) }, palette);
    }
    if (shapeDraft) {
      setWorldTransform(ctx!);
      drawStroke(ctx!, { id: "tmp", color: shapeDraft.color, size: shapeDraft.size, points: buildShapePoints(shapeDraft.kind, shapeDraft.start, shapeDraft.cur), shape: shapeDraft.kind }, palette);
    }
    if (eraserScreen) {
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx!.save(); ctx!.globalAlpha = 0.45;
      ctx!.beginPath(); ctx!.arc(eraserScreen.x, eraserScreen.y, ERASER_RADIUS, 0, Math.PI * 2);
      ctx!.strokeStyle = palette.inks.ink; ctx!.lineWidth = 1.5; ctx!.stroke();
      ctx!.restore();
    }
    // selected strokes, transformed live during a manipulation
    if (manip && manip.type !== "marquee") {
      const current = manip;
      setWorldTransform(ctx!);
      if (current.type === "vertex" && current.livePoints && current.shapeId) {
        const stroke = current.snapshot.get(current.shapeId);
        if (stroke) drawStroke(ctx!, { ...stroke, id: "sel", points: current.livePoints }, palette);
      } else {
        for (const stroke of current.snapshot.values()) {
          drawStroke(ctx!, { ...stroke, id: "sel", points: stroke.points.map(point => transformPoint(point, current.center, current.live)) }, palette);
        }
      }
    }
    // selection overlay (box, handles, marquee) in screen space
    if (tools.tool === "select" && !region) {
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (marquee) {
        dashedRect(worldToScreen(Math.min(marquee.x0, marquee.x1), Math.min(marquee.y0, marquee.y1)),
          worldToScreen(Math.max(marquee.x0, marquee.x1), Math.max(marquee.y0, marquee.y1)));
      }
      const geometry = selScreenGeom();
      if (geometry && selectedIds.length) {
        ctx!.strokeStyle = palette.accent; ctx!.lineWidth = 1.5;
        ctx!.setLineDash([6, 4]);
        ctx!.beginPath();
        ctx!.moveTo(geometry.corners[0]!.x, geometry.corners[0]!.y);
        for (let index = 1; index < 4; index++) ctx!.lineTo(geometry.corners[index]!.x, geometry.corners[index]!.y);
        ctx!.closePath(); ctx!.stroke();
        ctx!.setLineDash([]);
        const shape = editableShape();
        if (shape) {
          // round handles sit on the shape's actual corners for individual editing
          const points = manip && manip.type === "vertex" && manip.livePoints ? manip.livePoints : shape.points;
          for (const point of points) drawHandle(worldToScreen(point.x, point.y), true);
        } else for (const corner of geometry.corners) drawHandle(corner, false);
        ctx!.strokeStyle = palette.accent; ctx!.lineWidth = 1.5;
        ctx!.beginPath(); ctx!.moveTo(geometry.topMid.x, geometry.topMid.y); ctx!.lineTo(geometry.rotate.x, geometry.rotate.y); ctx!.stroke();
        drawHandle(geometry.rotate, true);
        drawDelete(geometry.del);
      }
    }
    if (region && region.pointerId !== null) {
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      const box = normalizeBox(region.start, region.cur);
      dashedRect(worldToScreen(box.minX, box.minY), worldToScreen(box.maxX, box.maxY));
    }
  }
  function drawHandle(at: XY, circle: boolean): void {
    ctx!.fillStyle = palette.background; ctx!.strokeStyle = palette.accent; ctx!.lineWidth = 1.5;
    ctx!.beginPath();
    if (circle) ctx!.arc(at.x, at.y, 7, 0, Math.PI * 2);
    else ctx!.rect(at.x - 6, at.y - 6, 12, 12);
    ctx!.fill(); ctx!.stroke();
  }
  function drawDelete(at: XY): void {
    ctx!.fillStyle = palette.danger;
    ctx!.beginPath(); ctx!.arc(at.x, at.y, 11, 0, Math.PI * 2); ctx!.fill();
    ctx!.strokeStyle = "#ffffff"; ctx!.lineWidth = 2;
    ctx!.beginPath();
    ctx!.moveTo(at.x - 4, at.y - 4); ctx!.lineTo(at.x + 4, at.y + 4);
    ctx!.moveTo(at.x + 4, at.y - 4); ctx!.lineTo(at.x - 4, at.y + 4);
    ctx!.stroke();
  }

  // Synchronous paint: lowest latency for the active stroke (no rAF wait).
  function paintNow(): void {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    render();
  }
  function schedule(): void {
    if (!rafId && !disposed) rafId = requestAnimationFrame(() => { rafId = 0; render(); });
  }
  // Paint now (low latency) AND queue one rAF frame, so a static result like a
  // single dot is actually presented on the desynchronized canvas.
  function commitPresent(): void { paintNow(); schedule(); }
  function invalidate(): void { cacheDirty = true; schedule(); }
  /** The view is moving (pan, pinch, wheel): cheap frames now, one sharp redraw when it settles. */
  function viewMoved(settleMs?: number): void {
    quickView = true;
    schedule();
    if (quickTimer) clearTimeout(quickTimer);
    quickTimer = settleMs !== undefined ? setTimeout(viewSettled, settleMs) : undefined;
  }
  function viewSettled(): void {
    if (quickTimer) clearTimeout(quickTimer);
    quickTimer = undefined;
    if (!quickView) return;
    quickView = false;
    invalidate();
  }
  function resize(): void {
    dpr = Math.max(1, window.devicePixelRatio || 1);
    const width = Math.round(canvas.clientWidth * dpr), height = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; cache.width = width; cache.height = height; }
    freshRect();
    cacheDirty = true;
    // Resizing clears the bitmap; repaint in the same task so a dragged divider
    // never shows a blank board.
    if (width && height) paintNow();
  }

  // ---- strokes ----
  function doErase(wx: number, wy: number): void {
    const radius = ERASER_RADIUS / vp.scale;
    let changed = false;
    for (const stroke of model.strokes) {
      if (!pendingErase.has(stroke.id) && strokeHit(stroke, wx, wy, radius)) { pendingErase.add(stroke.id); changed = true; }
    }
    if (changed) cacheDirty = true;
  }
  function commitStroke(stroke: Stroke): void {
    setWorldTransform(cctx!);
    drawStroke(cctx!, stroke, palette); // bake into the cache (no full rebuild)
    skipInvalidate = true;
    try { model.add(stroke); } finally { skipInvalidate = false; }
  }
  function beginStroke(event: PointerEvent, kind: "pen" | "finger"): void {
    drawId = event.pointerId; drawKind = kind;
    setInking(true);
    const world = toWorld(event.clientX, event.clientY);
    if (tools.tool === "eraser") {
      erasing = true;
      eraserScreen = localPt(event.clientX, event.clientY);
      doErase(world.x, world.y);
    } else {
      // Only a real pen reports pressure worth drawing with: a mouse reports a
      // constant 0.5 and a finger whatever the screen makes up.
      const pen = event.pointerType === "pen";
      drawing = { color: tools.color, size: tools.size, pen, points: [] };
      drawing.points.push({ x: world.x, y: world.y, p: pen ? eased(event.pressure) : 0.5 });
      liveLastIdx = 0;
    }
  }
  // Draw only the newest part of the in-progress stroke directly onto the canvas
  // (no full clear/blit): the lowest-latency path for live ink. It uses the same
  // curves and widths as the finished stroke, so nothing moves when the pen lifts.
  function drawLiveSegments(): void {
    if (!drawing || quickView) return;
    setWorldTransform(ctx!);
    liveLastIdx = drawStrokeTail(ctx!, drawing, palette.inks[drawing.color], liveLastIdx);
  }
  function penLifted(): void { if (drawKind === "pen" || drawKind === "touch-pen") lastPenUp = performance.now(); }
  function endStroke(): void {
    if (drawing) {
      const finished = drawing;
      drawing = null;
      if (finished.points.length) commitStroke({ id: newId(), color: finished.color, size: finished.size, points: finished.points, ...(finished.pen ? { pen: true } : {}) });
      penLifted();
      drawId = null; drawKind = null; activeStylusTouchId = null;
      setInking(false);
      commitPresent();
      return;
    }
    if (erasing) {
      erasing = false; eraserScreen = null;
      if (pendingErase.size) {
        const ids = [...pendingErase];
        pendingErase.clear();
        model.erase(ids);
      }
      invalidate();
    }
    penLifted();
    drawId = null; drawKind = null; activeStylusTouchId = null;
    setInking(false);
  }
  function abortStroke(): void {
    setInking(false);
    drawing = null; erasing = false; eraserScreen = null;
    pendingErase.clear();
    drawId = null; drawKind = null; activeStylusTouchId = null;
    invalidate();
  }

  // ---- shapes tool ----
  function startShape(event: PointerEvent): void {
    shapePointer = event.pointerId;
    const world = toWorld(event.clientX, event.clientY);
    shapeDraft = { kind: tools.shape, color: tools.color, size: tools.size, start: world, cur: world };
  }
  function endShape(): void {
    const draft = shapeDraft;
    shapeDraft = null; shapePointer = null;
    // ignore accidental taps that did not actually drag out a shape
    if (draft && Math.hypot(draft.cur.x - draft.start.x, draft.cur.y - draft.start.y) * vp.scale >= 4) {
      commitStroke({ id: newId(), color: draft.color, size: draft.size, points: buildShapePoints(draft.kind, draft.start, draft.cur), shape: draft.kind });
    }
    commitPresent();
  }
  function abortShape(): void { shapeDraft = null; shapePointer = null; invalidate(); }

  // ---- gestures (touch navigation: 1 finger pan, 2 fingers pinch-scale) ----
  function readGesture(): { cx: number; cy: number; dist: number; n: number } {
    const r = rect();
    const locals = [...touches.values()].map(point => ({ x: point.x - r.left, y: point.y - r.top }));
    const n = locals.length;
    const cx = locals.reduce((sum, point) => sum + point.x, 0) / n, cy = locals.reduce((sum, point) => sum + point.y, 0) / n;
    const dist = n >= 2 ? Math.hypot(locals[0]!.x - locals[1]!.x, locals[0]!.y - locals[1]!.y) : 0;
    return { cx, cy, dist, n };
  }
  function startGesture(): void {
    if (touches.size === 0) return;
    const g = readGesture();
    gesture = { cx: g.cx, cy: g.cy, dist: g.dist, vx: vp.x, vy: vp.y, scale: vp.scale };
  }
  function updateGesture(): void {
    if (!gesture) { startGesture(); return; }
    const g = readGesture();
    const anchorX = (gesture.cx - gesture.vx) / gesture.scale, anchorY = (gesture.cy - gesture.vy) / gesture.scale;
    let scale = gesture.scale;
    if (g.n >= 2 && gesture.dist > 0) scale = clamp(gesture.scale * (g.dist / gesture.dist), MIN_SCALE, MAX_SCALE);
    vp.scale = scale; vp.x = g.cx - anchorX * scale; vp.y = g.cy - anchorY * scale;
    viewMoved();
  }
  function cancelGesture(): void { gestureActive = false; gesture = null; viewSettled(); }

  // ---- selection helpers ----
  function transformPoint(point: Pt, center: XY, live: Live): Pt {
    const dx = point.x - center.x, dy = point.y - center.y, cos = Math.cos(live.rot), sin = Math.sin(live.rot);
    return { x: center.x + (dx * cos - dy * sin) * live.scale + live.tx, y: center.y + (dx * sin + dy * cos) * live.scale + live.ty, p: point.p };
  }
  function computeSelBox(ids: readonly string[]): Box | null {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const wanted = new Set(ids);
    for (const stroke of model.strokes) {
      if (!wanted.has(stroke.id)) continue;
      for (const point of stroke.points) {
        if (point.x < minX) minX = point.x;
        if (point.y < minY) minY = point.y;
        if (point.x > maxX) maxX = point.x;
        if (point.y > maxY) maxY = point.y;
      }
    }
    return minX === Infinity ? null : { minX, minY, maxX, maxY };
  }
  function selScreenGeom(): { corners: XY[]; topMid: XY; rotate: XY; del: XY } | null {
    if (!selBox) return null;
    const moving = manip && manip.type !== "marquee" ? manip : null;
    const center = moving ? moving.center : { x: (selBox.minX + selBox.maxX) / 2, y: (selBox.minY + selBox.maxY) / 2 };
    const live = moving ? moving.live : IDENT;
    const corners = [
      { x: selBox.minX, y: selBox.minY }, { x: selBox.maxX, y: selBox.minY }, { x: selBox.maxX, y: selBox.maxY }, { x: selBox.minX, y: selBox.maxY },
    ].map(point => {
      const moved = transformPoint({ x: point.x, y: point.y, p: 0 }, center, live);
      return worldToScreen(moved.x, moved.y);
    });
    const topMid = { x: (corners[0]!.x + corners[1]!.x) / 2, y: (corners[0]!.y + corners[1]!.y) / 2 };
    const centerScreen = worldToScreen(center.x + live.tx, center.y + live.ty);
    let dx = topMid.x - centerScreen.x, dy = topMid.y - centerScreen.y;
    const length = Math.hypot(dx, dy) || 1;
    dx /= length; dy /= length;
    if (!Number.isFinite(dx) || (dx === 0 && dy === 0)) { dx = 0; dy = -1; }
    return { corners, topMid, rotate: { x: topMid.x + dx * 34, y: topMid.y + dy * 34 }, del: { x: corners[1]!.x + 16, y: corners[1]!.y - 16 } };
  }
  // The single selected shape whose corners can be edited individually. Circles
  // are sampled polygons (too many points to edit by hand), so they fall back to
  // the regular scale/rotate handles.
  function editableShape(): Stroke | null {
    if (selectedIds.length !== 1) return null;
    const stroke = model.strokes.find(candidate => candidate.id === selectedIds[0]);
    return stroke && stroke.shape && stroke.shape !== "circle" ? stroke : null;
  }
  function resetSelection(): void {
    const had = selectedIds.length > 0;
    selectedIds = []; selBox = null; marquee = null; manip = null;
    manipHidden.clear();
    if (had) selectionChanged();
  }
  function clearSelection(): void { resetSelection(); invalidate(); }
  function cancelManip(): void { manip = null; marquee = null; manipHidden.clear(); }
  function snapshotOf(ids: readonly string[]): Map<string, Stroke> {
    const wanted = new Set(ids), snapshot = new Map<string, Stroke>();
    for (const stroke of model.strokes) if (wanted.has(stroke.id)) snapshot.set(stroke.id, stroke);
    return snapshot;
  }
  function beginManip(type: "move" | "scale" | "rotate", pointerId: number, world: XY): void {
    if (!selBox) return;
    const center = { x: (selBox.minX + selBox.maxX) / 2, y: (selBox.minY + selBox.maxY) / 2 };
    manipHidden.clear();
    for (const id of selectedIds) manipHidden.add(id);
    manip = {
      type, pointerId, startWorld: world, center,
      startDist: Math.hypot(world.x - center.x, world.y - center.y) || 1,
      startAngle: Math.atan2(world.y - center.y, world.x - center.x),
      snapshot: snapshotOf(selectedIds), live: { ...IDENT },
    };
    invalidate();
  }
  function beginVertex(pointerId: number, world: XY, shape: Stroke, index: number): void {
    manipHidden.clear();
    manipHidden.add(shape.id);
    manip = {
      type: "vertex", pointerId, startWorld: world, center: { x: 0, y: 0 }, startDist: 0, startAngle: 0,
      snapshot: new Map([[shape.id, shape]]), live: { ...IDENT }, shapeId: shape.id, vertexIndex: index, livePoints: shape.points.slice(),
    };
    invalidate();
  }
  function deleteSelection(): void {
    if (!selectedIds.length) return;
    const ids = selectedIds;
    resetSelection();
    model.erase(ids);
    invalidate();
  }
  function startSelect(event: PointerEvent): void {
    const local = localPt(event.clientX, event.clientY), world = toWorld(event.clientX, event.clientY);
    if (selBox && selectedIds.length) {
      const geometry = selScreenGeom();
      if (geometry) {
        const near = (handle: XY) => Math.hypot(local.x - handle.x, local.y - handle.y) <= HANDLE_HIT;
        if (near(geometry.del)) { deleteSelection(); return; }
        if (near(geometry.rotate)) return beginManip("rotate", event.pointerId, world);
        // Editable shape: drag a corner to reshape it; otherwise corners scale.
        const shape = editableShape();
        if (shape) {
          for (let index = 0; index < shape.points.length; index++) {
            if (near(worldToScreen(shape.points[index]!.x, shape.points[index]!.y))) return beginVertex(event.pointerId, world, shape, index);
          }
        } else if (geometry.corners.some(near)) return beginManip("scale", event.pointerId, world);
        if (world.x >= selBox.minX && world.x <= selBox.maxX && world.y >= selBox.minY && world.y <= selBox.maxY) return beginManip("move", event.pointerId, world);
      }
    }
    // start a fresh marquee
    resetSelection();
    marquee = { x0: world.x, y0: world.y, x1: world.x, y1: world.y };
    manip = { type: "marquee", pointerId: event.pointerId, startWorld: world, center: { x: 0, y: 0 }, startDist: 0, startAngle: 0, snapshot: new Map(), live: { ...IDENT } };
    invalidate();
  }
  function updateSelect(event: PointerEvent): void {
    if (!manip) return;
    const world = toWorld(event.clientX, event.clientY);
    if (manip.type === "marquee") {
      if (marquee) { marquee.x1 = world.x; marquee.y1 = world.y; }
      invalidate();
      return;
    }
    if (manip.type === "vertex") {
      const shape = manip.snapshot.get(manip.shapeId!);
      if (shape && manip.vertexIndex !== undefined) {
        const points = shape.points.map(point => ({ ...point }));
        points[manip.vertexIndex] = { x: world.x, y: world.y, p: points[manip.vertexIndex]!.p };
        manip.livePoints = points;
      }
      paintNow();
      return;
    }
    const center = manip.center;
    if (manip.type === "move") manip.live = { tx: world.x - manip.startWorld.x, ty: world.y - manip.startWorld.y, scale: 1, rot: 0 };
    else if (manip.type === "scale") manip.live = { tx: 0, ty: 0, scale: clamp(Math.hypot(world.x - center.x, world.y - center.y) / manip.startDist, 0.1, 20), rot: 0 };
    else manip.live = { tx: 0, ty: 0, scale: 1, rot: Math.atan2(world.y - center.y, world.x - center.x) - manip.startAngle };
    paintNow();
  }
  function endSelect(): void {
    if (!manip) return;
    const finished = manip;
    if (finished.type === "marquee") {
      const drawn = marquee;
      marquee = null; manip = null;
      if (drawn) {
        const box = normalizeBox({ x: drawn.x0, y: drawn.y0 }, { x: drawn.x1, y: drawn.y1 });
        selectedIds = model.strokes.filter(stroke => stroke.points.some(point => point.x >= box.minX && point.x <= box.maxX && point.y >= box.minY && point.y <= box.maxY)).map(stroke => stroke.id);
        selBox = selectedIds.length ? computeSelBox(selectedIds) : null;
        selectionChanged();
      }
      invalidate();
      return;
    }
    manipHidden.clear();
    manip = null;
    const kept = selectedIds;
    if (finished.type === "vertex") model.update([{ id: finished.shapeId!, points: finished.livePoints! }]);
    else {
      const moved = finished.live.tx !== 0 || finished.live.ty !== 0 || finished.live.scale !== 1 || finished.live.rot !== 0;
      if (moved) model.update([...finished.snapshot].map(([id, stroke]) => ({ id, points: stroke.points.map(point => transformPoint(point, finished.center, finished.live)) })));
    }
    selectedIds = kept;
    selBox = computeSelBox(selectedIds);
    invalidate();
  }

  // ---- area selection ----
  function finishRegion(box: Box | undefined): void {
    const current = region;
    if (!current) return;
    region = null;
    canvas.removeAttribute("data-selecting-area");
    invalidate();
    current.done(box);
  }

  // ---- pointer events ----
  function onPointerDown(event: PointerEvent): void {
    if (event.pointerType === "mouse" && event.button !== 0) {
      // A mouse has no second finger: its middle or right button drags the board.
      if ((event.button === 1 || event.button === 2) && !mousePan && drawId === null && !manip && !shapeDraft) {
        event.preventDefault();
        mousePan = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, vx: vp.x, vy: vp.y };
      }
      return;
    }
    if (drawId === null && !gestureActive) freshRect();
    if (event.pointerType === "pen") { penSeen = true; event.preventDefault(); }
    // A pen press that prevents its default also skips focus; the board's
    // keyboard shortcuts follow focus, so take it explicitly.
    if (document.activeElement !== canvas) canvas.focus({ preventScroll: true });

    // AREA selection: pen/mouse/single touch drag one rectangle; two fingers pan/zoom.
    if (region) {
      if (event.pointerType === "touch") {
        touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (touches.size >= 2) { region.pointerId = null; gestureActive = true; startGesture(); invalidate(); return; }
      }
      if (region.pointerId !== null) return;
      region.pointerId = event.pointerId;
      region.start = region.cur = toWorld(event.clientX, event.clientY);
      invalidate();
      return;
    }

    // SELECT tool: pen/mouse/single touch manipulate the selection; two fingers pan/zoom.
    if (tools.tool === "select") {
      if (event.pointerType === "touch") {
        touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (touches.size >= 2) { cancelManip(); gestureActive = true; startGesture(); invalidate(); return; }
      }
      if (manip) return;
      startSelect(event);
      return;
    }

    // SHAPES tool: pen/mouse rubber-band a shape; touch pans unless fingers draw.
    if (tools.tool === "shapes") {
      if (event.pointerType === "pen" || event.pointerType === "mouse") {
        cancelGesture();
        if (shapeDraft) abortShape();
        startShape(event);
        commitPresent();
        return;
      }
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (touches.size >= 2) { if (shapeDraft) abortShape(); gestureActive = true; startGesture(); return; }
      const tinyStylus = !penSeen && event.width > 0 && event.width <= STYLUS_MAX && event.height > 0 && event.height <= STYLUS_MAX;
      if (tools.fingerDraw || tinyStylus) { startShape(event); commitPresent(); }
      else { gestureActive = true; startGesture(); } // single-finger pan
      return;
    }

    // Pen / mouse always draw and take priority.
    if (event.pointerType === "pen" || event.pointerType === "mouse") {
      cancelGesture();
      // Safari reports an Apple Pencil through Touch events first. If one just
      // started this stroke, continue it with the higher-fidelity pen pointer;
      // the time limit keeps an old, stuck touch from being merged.
      if (drawId !== null && drawKind === "touch-pen" && event.pointerType === "pen" && performance.now() - touchPenStartTime < TOUCH_TO_PEN_MS) {
        drawId = event.pointerId; drawKind = "pen";
        activeStylusTouchId = null; // detach the touch so its touchend cannot end this stroke
        if (drawing) { drawing.points.push(pointerPoint(event)); drawLiveSegments(); }
        return;
      }
      // Finish any previous stroke first; a stuck finger or touch-pen stroke is dropped.
      if (drawId !== null) {
        if (drawKind === "finger" || drawKind === "touch-pen") abortStroke();
        else endStroke();
      }
      beginStroke(event, "pen");
      commitPresent();
      return;
    }

    // TOUCH. While a stylus is drawing, ignore touches entirely (palm rejection),
    // also when the stroke was started by the faster stylus touch path.
    if (drawId !== null && (drawKind === "pen" || drawKind === "touch-pen")) return;
    // A hand landing just after the pen lifted is a resting palm, not a pan.
    if (penSeen && touches.size === 0 && performance.now() - lastPenUp < PALM_AFTER_PEN_MS) return;

    touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touches.size >= 2) {
      if (drawId !== null) abortStroke(); // a one-finger draw becomes a gesture
      gestureActive = true;
      startGesture();
      return;
    }
    // exactly one touch
    const tinyStylus = !penSeen && event.width > 0 && event.width <= STYLUS_MAX && event.height > 0 && event.height <= STYLUS_MAX;
    if (tools.fingerDraw) { beginStroke(event, "finger"); commitPresent(); }
    else if (tinyStylus) { beginStroke(event, "pen"); commitPresent(); } // a touch-reported stylus tip
    else { gestureActive = true; startGesture(); } // single-finger pan
  }

  function onPointerMove(event: PointerEvent): void {
    if (mousePan && mousePan.pointerId === event.pointerId) {
      vp.x = mousePan.vx + event.clientX - mousePan.x; vp.y = mousePan.vy + event.clientY - mousePan.y;
      viewMoved();
      return;
    }
    if (event.pointerType === "touch" && touches.has(event.pointerId)) touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (region && region.pointerId === event.pointerId) {
      region.cur = toWorld(event.clientX, event.clientY);
      paintNow();
      return;
    }
    if (manip && manip.pointerId === event.pointerId) { updateSelect(event); return; }
    if (shapeDraft && shapePointer === event.pointerId) {
      shapeDraft.cur = toWorld(event.clientX, event.clientY);
      paintNow();
      return;
    }
    if (drawId === event.pointerId && (drawing || erasing)) {
      if (drawing) {
        const coalesced = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
        for (const sample of coalesced.length ? coalesced : [event]) drawing.points.push(pointerPoint(sample));
        drawLiveSegments(); // incremental, low-latency
      } else {
        eraserScreen = localPt(event.clientX, event.clientY);
        const world = toWorld(event.clientX, event.clientY);
        doErase(world.x, world.y);
        paintNow();
      }
      return;
    }
    if (event.pointerType === "touch" && gestureActive && touches.has(event.pointerId)) updateGesture();
  }

  function endPointer(event: PointerEvent): void {
    if (mousePan && mousePan.pointerId === event.pointerId) {
      if (event.type === "pointerup" && event.button === 0) return; // the other button is still dragging
      mousePan = null;
      viewSettled();
      return;
    }
    if (region && region.pointerId === event.pointerId) {
      if (event.pointerType === "touch") touches.delete(event.pointerId);
      region.pointerId = null;
      const box = normalizeBox(region.start, region.cur);
      // A tap or a cancelled drag keeps waiting for a real rectangle.
      if (event.type === "pointerup" && usableRegion(box)) finishRegion(box);
      else invalidate();
      return;
    }
    if (manip && manip.pointerId === event.pointerId) {
      if (event.pointerType === "touch") touches.delete(event.pointerId);
      endSelect();
      return;
    }
    if (shapeDraft && shapePointer === event.pointerId) {
      if (event.pointerType === "touch") touches.delete(event.pointerId);
      endShape();
      return;
    }
    const penUp = event.pointerType === "pen" || event.pointerType === "mouse";
    if (drawId !== null && (drawId === event.pointerId || (drawKind === "pen" && penUp))) {
      if (event.pointerType === "touch") touches.delete(event.pointerId);
      endStroke();
      return;
    }
    // One of our gesture fingers lifted.
    if (event.pointerType === "touch") {
      const wasOurs = touches.delete(event.pointerId);
      if (gestureActive && wasOurs) {
        if (touches.size === 0) cancelGesture();
        else startGesture(); // rebaseline the remaining finger(s)
      }
    }
  }

  // ---- Touch events: instant Apple Pencil response in Safari ----
  function onTouchStart(event: TouchEvent): void {
    if (drawId === null && !gestureActive) freshRect();
    const changed = Array.from(event.changedTouches);
    if (!changed.some(isStylus)) return;
    if (event.cancelable) event.preventDefault();
    for (const touch of changed) {
      if (!isStylus(touch)) continue;
      if (drawId !== null || region || tools.tool === "select" || tools.tool === "shapes") continue;
      if (tools.tool === "eraser") {
        erasing = true;
        eraserScreen = localPt(touch.clientX, touch.clientY);
        const world = toWorld(touch.clientX, touch.clientY);
        doErase(world.x, world.y);
      } else {
        drawing = { color: tools.color, size: tools.size, pen: true, points: [] };
        drawing.points.push(touchPoint(touch));
        liveLastIdx = 0;
      }
      drawId = touch.identifier; drawKind = "touch-pen";
      setInking(true);
      activeStylusTouchId = touch.identifier;
      touchPenStartTime = performance.now();
      commitPresent();
    }
  }
  function onTouchMove(event: TouchEvent): void {
    const changed = Array.from(event.changedTouches);
    if (changed.some(isStylus) && event.cancelable) event.preventDefault();
    for (const touch of changed) {
      if (touch.identifier !== activeStylusTouchId || drawKind !== "touch-pen") continue;
      if (drawing) { drawing.points.push(touchPoint(touch)); drawLiveSegments(); }
      else if (erasing) {
        eraserScreen = localPt(touch.clientX, touch.clientY);
        const world = toWorld(touch.clientX, touch.clientY);
        doErase(world.x, world.y);
        paintNow();
      }
    }
  }
  function onTouchEnd(event: TouchEvent): void {
    for (const touch of Array.from(event.changedTouches)) {
      if (touch.identifier !== activeStylusTouchId) continue;
      // Only commit if Safari has not handed this stroke to a pen pointer yet.
      if (drawKind === "touch-pen") endStroke();
      activeStylusTouchId = null;
    }
  }

  function onWheel(event: WheelEvent): void {
    event.preventDefault();
    freshRect();
    const local = localPt(event.clientX, event.clientY);
    const anchorX = (local.x - vp.x) / vp.scale, anchorY = (local.y - vp.y) / vp.scale;
    const scale = clamp(vp.scale * Math.exp(-event.deltaY * 0.0015), MIN_SCALE, MAX_SCALE);
    vp.scale = scale; vp.x = local.x - anchorX * scale; vp.y = local.y - anchorY * scale;
    viewMoved(150);
  }
  const stop = (event: Event) => event.preventDefault();

  canvas.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", endPointer);
  window.addEventListener("pointercancel", endPointer);
  canvas.addEventListener("touchstart", onTouchStart, { passive: false });
  canvas.addEventListener("touchmove", onTouchMove, { passive: false });
  canvas.addEventListener("touchend", onTouchEnd, { passive: false });
  canvas.addEventListener("touchcancel", onTouchEnd, { passive: false });
  canvas.addEventListener("wheel", onWheel, { passive: false });
  // Safari's own pinch gesture would zoom the page under the board.
  canvas.addEventListener("gesturestart", stop);
  canvas.addEventListener("gesturechange", stop);
  canvas.addEventListener("gestureend", stop);
  canvas.addEventListener("contextmenu", stop);

  const unsubscribe = model.subscribe(change => {
    if (change === "sent") return; // nothing on the board looks different
    if (skipInvalidate) { schedule(); return; }
    if (change === "load") {
      pendingErase.clear();
      drawing = null; shapeDraft = null; shapePointer = null; erasing = false; eraserScreen = null;
      drawId = null; drawKind = null; activeStylusTouchId = null;
      resetSelection();
    } else if (selectedIds.length && !manip) {
      // Undo, redo or an erase changed the strokes under the selection.
      const present = new Set(model.strokes.map(stroke => stroke.id));
      const before = selectedIds.length;
      selectedIds = selectedIds.filter(id => present.has(id));
      selBox = selectedIds.length ? computeSelBox(selectedIds) : null;
      if (selectedIds.length !== before) selectionChanged();
    }
    invalidate();
  });

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      if (drawId !== null) setInking(false);
      const pending = region;
      region = null;
      pending?.done(undefined);
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", endPointer);
      window.removeEventListener("pointercancel", endPointer);
      canvas.removeEventListener("touchstart", onTouchStart);
      canvas.removeEventListener("touchmove", onTouchMove);
      canvas.removeEventListener("touchend", onTouchEnd);
      canvas.removeEventListener("touchcancel", onTouchEnd);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("gesturestart", stop);
      canvas.removeEventListener("gesturechange", stop);
      canvas.removeEventListener("gestureend", stop);
      canvas.removeEventListener("contextmenu", stop);
      unsubscribe();
      observer.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
      if (quickTimer) clearTimeout(quickTimer);
    },
    toolsChanged() {
      if (tools.tool !== "select" && (selectedIds.length || marquee || manip)) resetSelection();
      if (tools.tool !== "shapes" && shapeDraft) { shapeDraft = null; shapePointer = null; }
      invalidate();
    },
    paletteChanged() { palette = options.palette(); invalidate(); },
    resetView() { vp.scale = 1; vp.x = 0; vp.y = 0; quickView = false; invalidate(); },
    hasSelection: () => selectedIds.length > 0,
    deleteSelection,
    selectRegion(done) {
      region?.done(undefined);
      if (drawId !== null) abortStroke();
      if (shapeDraft) abortShape();
      cancelManip();
      const mine = { done, pointerId: null, start: { x: 0, y: 0 }, cur: { x: 0, y: 0 } };
      region = mine;
      canvas.setAttribute("data-selecting-area", "");
      invalidate();
      return () => { if (region === mine) finishRegion(undefined); };
    },
  };
}
