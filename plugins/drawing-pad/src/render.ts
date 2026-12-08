// Ink rendering, bounds and hit testing. Ported from ejuhelp's
// src/whiteboard/render.ts (see THIRD-PARTY.md), with pressure-dependent width
// added and text blocks removed.
import { maxWidth, widthAt, type Box, type Ink, type Pt, type ShapeKind, type Stroke } from "./model.ts";

export interface Palette {
  /** Identity of everything below; a changed key means "repaint". */
  key: string;
  background: string;
  grid: string;
  accent: string;
  danger: string;
  inks: Record<Ink, string>;
}
type Ctx = CanvasRenderingContext2D;
type InkLike = Pick<Stroke, "size" | "pen" | "points">;

// Closed, lightly filled polygon (triangle / square / sampled circle). Corners
// are the literal points, so straight edges stay crisp.
function drawShape(ctx: Ctx, stroke: Stroke, color: string): void {
  const points = stroke.points;
  if (points.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(points[0]!.x, points[0]!.y);
  for (let index = 1; index < points.length; index++) ctx.lineTo(points[index]!.x, points[index]!.y);
  ctx.closePath();
  const alpha = ctx.globalAlpha;
  ctx.globalAlpha = alpha * 0.16; ctx.fillStyle = color; ctx.fill();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color; ctx.lineWidth = stroke.size; ctx.lineJoin = "round"; ctx.lineCap = "round";
  ctx.stroke();
}

/** The smoothed path of a constant-width stroke: quadratic curves through the
 * midpoints of consecutive points, straight to the last point. */
function inkPath(path: Ctx | Path2D, points: readonly Pt[]): void {
  path.moveTo(points[0]!.x, points[0]!.y);
  for (let index = 1; index < points.length - 1; index++) {
    path.quadraticCurveTo(points[index]!.x, points[index]!.y, (points[index]!.x + points[index + 1]!.x) / 2, (points[index]!.y + points[index + 1]!.y) / 2);
  }
  const last = points[points.length - 1]!;
  path.lineTo(last.x, last.y);
}

// Width is quantised so runs of near-equal pressure share one path and one
// stroke() call; a quarter of a board unit is below what the eye separates.
const quantum = (width: number) => Math.max(0.25, Math.round(width * 4) / 4);

/** Stroke curves `first..last` of a pressure stroke (curve i bends at point i and
 * ends at the midpoint to point i + 1), each at the width of its own point. */
function strokeCurves(ctx: Ctx, stroke: InkLike, first: number, last: number): void {
  const points = stroke.points;
  let open = -1;
  for (let index = first; index <= last; index++) {
    const point = points[index]!, next = points[index + 1]!;
    const width = quantum(widthAt(stroke, point.p));
    if (width !== open) {
      if (open >= 0) ctx.stroke();
      open = width; ctx.lineWidth = width; ctx.beginPath();
      if (index === 1) ctx.moveTo(points[0]!.x, points[0]!.y);
      else ctx.moveTo((points[index - 1]!.x + point.x) / 2, (points[index - 1]!.y + point.y) / 2);
    }
    ctx.quadraticCurveTo(point.x, point.y, (point.x + next.x) / 2, (point.y + next.y) / 2);
  }
  if (open >= 0) ctx.stroke();
}
function strokeEnd(ctx: Ctx, stroke: InkLike): void {
  const points = stroke.points, count = points.length, last = points[count - 1]!;
  ctx.lineWidth = quantum(widthAt(stroke, last.p)); ctx.beginPath();
  if (count === 2) ctx.moveTo(points[0]!.x, points[0]!.y);
  else ctx.moveTo((points[count - 2]!.x + last.x) / 2, (points[count - 2]!.y + last.y) / 2);
  ctx.lineTo(last.x, last.y); ctx.stroke();
}

// Committed strokes never change (an edit makes a new stroke object), so their
// path and bounds are built once and reused by every redraw.
const pathCache = new WeakMap<Stroke, Path2D>();
const boundsCache = new WeakMap<Stroke, Box>();

/** Board-space box around a stroke, including its widest ink. */
export function strokeBounds(stroke: Stroke): Box {
  const cached = boundsCache.get(stroke);
  if (cached) return cached;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const point of stroke.points) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  const reach = maxWidth(stroke) / 2 + 1;
  const box = { minX: minX - reach, minY: minY - reach, maxX: maxX + reach, maxY: maxY + reach };
  boundsCache.set(stroke, box);
  return box;
}

/** Draw one finished stroke. Much cheaper than a freehand outline polygon, which
 * matters on older tablets. */
export function drawStroke(ctx: Ctx, stroke: Stroke, palette: Palette): void {
  const points = stroke.points;
  if (!points.length) return;
  const color = palette.inks[stroke.color];
  if (stroke.shape) { drawShape(ctx, stroke, color); return; }
  if (points.length === 1) {
    ctx.fillStyle = color; ctx.beginPath();
    ctx.arc(points[0]!.x, points[0]!.y, Math.max(0.75, widthAt(stroke, points[0]!.p) / 2), 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.strokeStyle = color; ctx.lineCap = "round"; ctx.lineJoin = "round";
  if (stroke.pen) {
    strokeCurves(ctx, stroke, 1, points.length - 2);
    strokeEnd(ctx, stroke);
    return;
  }
  ctx.lineWidth = stroke.size;
  if (typeof Path2D === "undefined") { ctx.beginPath(); inkPath(ctx, points); ctx.stroke(); return; }
  let path = pathCache.get(stroke);
  if (!path) { path = new Path2D(); inkPath(path, points); pathCache.set(stroke, path); }
  ctx.stroke(path);
}

/**
 * Draw the part of a stroke still being written that is not on screen yet, with
 * exactly the curves and widths drawStroke uses for the finished stroke. `from`
 * is the last curve already drawn (0 = none); returns the new index. The short
 * final piece to the newest point is left for drawStroke at pen-up, so nothing
 * drawn here ever has to change.
 */
export function drawStrokeTail(ctx: Ctx, stroke: InkLike, color: string, from: number): number {
  const upTo = stroke.points.length - 2; // curve i needs point i + 1
  if (upTo <= from) return from;
  ctx.strokeStyle = color; ctx.lineCap = "round"; ctx.lineJoin = "round";
  if (stroke.pen) strokeCurves(ctx, stroke, from + 1, upTo);
  else {
    const points = stroke.points, first = from + 1;
    ctx.lineWidth = stroke.size; ctx.beginPath();
    if (first === 1) ctx.moveTo(points[0]!.x, points[0]!.y);
    else ctx.moveTo((points[first - 1]!.x + points[first]!.x) / 2, (points[first - 1]!.y + points[first]!.y) / 2);
    for (let index = first; index <= upTo; index++) {
      ctx.quadraticCurveTo(points[index]!.x, points[index]!.y, (points[index]!.x + points[index + 1]!.x) / 2, (points[index]!.y + points[index + 1]!.y) / 2);
    }
    ctx.stroke();
  }
  return upTo;
}

function distanceToSegment(px: number, py: number, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy;
  if (length2 === 0) return Math.hypot(px - a.x, py - a.y);
  const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / length2));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}
/** True if the eraser circle (board coordinates, radius r) touches the stroke. */
export function strokeHit(stroke: Stroke, x: number, y: number, r: number): boolean {
  const reach = r + maxWidth(stroke) / 2, points = stroke.points;
  if (points.length === 1) return Math.hypot(points[0]!.x - x, points[0]!.y - y) <= reach;
  for (let index = 1; index < points.length; index++) if (distanceToSegment(x, y, points[index - 1]!, points[index]!) <= reach) return true;
  // A shape is closed: its last edge runs back to the first corner.
  return !!stroke.shape && points.length > 2 && distanceToSegment(x, y, points[points.length - 1]!, points[0]!) <= reach;
}

/** Outline points of a shape dragged between two board points: literal corners
 * for a square or triangle, a 48-point polygon for the inscribed ellipse. */
export function buildShapePoints(kind: ShapeKind, a: { x: number; y: number }, b: { x: number; y: number }): Pt[] {
  const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x), minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
  const at = (x: number, y: number): Pt => ({ x, y, p: 0.5 });
  if (kind === "square") return [at(minX, minY), at(maxX, minY), at(maxX, maxY), at(minX, maxY)];
  if (kind === "triangle") return [at((minX + maxX) / 2, minY), at(maxX, maxY), at(minX, maxY)];
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, rx = (maxX - minX) / 2, ry = (maxY - minY) / 2, count = 48;
  const outline: Pt[] = [];
  for (let index = 0; index < count; index++) {
    const angle = (index / count) * Math.PI * 2;
    outline.push(at(cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry));
  }
  return outline;
}
