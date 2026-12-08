// Turning ink into the image a submission carries. The crop-to-ink export is
// ported from ejuhelp's src/whiteboard/export.ts (see THIRD-PARTY.md); region
// export and the size planning are new.
import type { Box, Stroke } from "./model.ts";
import { drawStroke, strokeBounds, type Palette } from "./render.ts";

/** The longest side of any exported image, in pixels. */
export const EXPORT_MAX_SIDE = 2000;
/** Image pixels per board unit at an image scale of 100%. */
export const EXPORT_FULL_SCALE = 4;
/** Margin around cropped ink, in board units. */
export const EXPORT_PAD = 24;
/** A selected area smaller than this (board units) is a slip, not a selection. */
export const REGION_MIN_SIDE = 4;

export interface ExportPlan { box: Box; width: number; height: number; scale: number }
export interface BoardImage { type: "image"; data: string; mimeType: "image/png" }

export const intersects = (a: Box, b: Box): boolean => a.maxX >= b.minX && a.minX <= b.maxX && a.maxY >= b.minY && a.minY <= b.maxY;
export function normalizeBox(a: { x: number; y: number }, b: { x: number; y: number }): Box {
  return { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) };
}
export const usableRegion = (box: Box): boolean => box.maxX - box.minX >= REGION_MIN_SIDE && box.maxY - box.minY >= REGION_MIN_SIDE;

/** The box around a set of strokes plus a margin, or undefined for no ink. */
export function inkBounds(strokes: readonly Stroke[], pad = EXPORT_PAD): Box | undefined {
  if (!strokes.length) return undefined;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const stroke of strokes) {
    const box = strokeBounds(stroke);
    if (box.minX < minX) minX = box.minX;
    if (box.minY < minY) minY = box.minY;
    if (box.maxX > maxX) maxX = box.maxX;
    if (box.maxY > maxY) maxY = box.maxY;
  }
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
}
/** Every stroke with ink inside the area, including strokes only partly inside. */
export function strokesInRegion(strokes: readonly Stroke[], box: Box): Stroke[] {
  return strokes.filter(stroke => intersects(strokeBounds(stroke), box));
}

/** Pixel size of the image for a board area: the learner's image scale, reduced
 * as far as needed to keep the longest side within the cap. The image always
 * covers exactly `box`, never more and never less. */
export function exportPlan(box: Box, imageScale: number, maxSide = EXPORT_MAX_SIDE): ExportPlan {
  const width = Math.max(1, box.maxX - box.minX), height = Math.max(1, box.maxY - box.minY);
  const scale = Math.min(EXPORT_FULL_SCALE * imageScale / 100, maxSide / width, maxSide / height);
  return { box, scale, width: Math.max(1, Math.min(maxSide, Math.round(width * scale))), height: Math.max(1, Math.min(maxSide, Math.round(height * scale))) };
}

/** Paint a planned area: opaque board background, then the given strokes. Ink
 * outside the area is clipped by the canvas edge. */
export function renderExport(strokes: readonly Stroke[], plan: ExportPlan, palette: Palette, makeCanvas: () => HTMLCanvasElement = () => document.createElement("canvas")): HTMLCanvasElement {
  const canvas = makeCanvas();
  canvas.width = plan.width; canvas.height = plan.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create the board image.");
  ctx.fillStyle = palette.background; ctx.fillRect(0, 0, plan.width, plan.height);
  const sx = plan.width / Math.max(1, plan.box.maxX - plan.box.minX), sy = plan.height / Math.max(1, plan.box.maxY - plan.box.minY);
  ctx.setTransform(sx, 0, 0, sy, -plan.box.minX * sx, -plan.box.minY * sy);
  for (const stroke of strokes) drawStroke(ctx, stroke, palette);
  return canvas;
}
export function toBoardImage(canvas: HTMLCanvasElement): BoardImage {
  const url = canvas.toDataURL("image/png"), comma = url.indexOf(",");
  if (!url.startsWith("data:image/png;base64,") || comma < 0) throw new Error("Could not encode the board image.");
  return { type: "image", data: url.slice(comma + 1), mimeType: "image/png" };
}
