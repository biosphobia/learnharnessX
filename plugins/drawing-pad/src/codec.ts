// Saved-board encoding: one flat, rounded number list per stroke. The idea of
// flattening and rounding points comes from ejuhelp's src/lib/persistence.ts.
import type { BoardStroke } from "learnharness-plugin-api";
import type { BoardModel, Pt, Stroke } from "./model.ts";

const round1 = (value: number) => Math.round(value * 10) / 10 || 0;
const round2 = (value: number) => Math.round(value * 100) / 100 || 0;

/** Board coordinates keep one decimal (a tenth of a CSS pixel at 100% zoom),
 * pressure two. Rounding is idempotent, so a decoded board re-encodes identically. */
export function encodeStroke(stroke: Stroke, sent: boolean): BoardStroke {
  const p: number[] = [];
  for (const point of stroke.points) p.push(round1(point.x), round1(point.y), round2(Math.min(1, Math.max(0, point.p))));
  return {
    i: stroke.id, c: stroke.color, s: stroke.size, p,
    ...(stroke.shape ? { sh: stroke.shape } : {}), ...(stroke.pen ? { pen: 1 as const } : {}), ...(sent ? { sent: 1 as const } : {}),
  };
}
export function encodeBoard(model: BoardModel): BoardStroke[] {
  return model.strokes.map(stroke => encodeStroke(stroke, model.isSent(stroke.id)));
}
export function decodeStroke(saved: BoardStroke): Stroke {
  const points: Pt[] = [];
  for (let index = 0; index + 2 < saved.p.length; index += 3) points.push({ x: saved.p[index]!, y: saved.p[index + 1]!, p: saved.p[index + 2]! });
  return { id: saved.i, color: saved.c, size: saved.s, points, ...(saved.sh ? { shape: saved.sh } : {}), ...(saved.pen ? { pen: true } : {}) };
}
export function decodeBoard(saved: readonly BoardStroke[]): { strokes: Stroke[]; sent: string[] } {
  return { strokes: saved.map(decodeStroke), sent: saved.filter(stroke => stroke.sent === 1).map(stroke => stroke.i) };
}
/** A cheap structural check for strokes that did not come from the host (the
 * local journal); the host validates strictly when they are saved. */
export function isSavedStrokes(value: unknown): value is BoardStroke[] {
  return Array.isArray(value) && value.every(item => !!item && typeof item === "object" && typeof (item as BoardStroke).i === "string" &&
    typeof (item as BoardStroke).c === "string" && typeof (item as BoardStroke).s === "number" && Array.isArray((item as BoardStroke).p) &&
    (item as BoardStroke).p.length % 3 === 0 && (item as BoardStroke).p.every(number => typeof number === "number" && Number.isFinite(number)));
}
