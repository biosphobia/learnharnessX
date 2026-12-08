// The board's in-memory model: strokes, undo/redo history and which strokes the
// learner has already submitted. Ported from ejuhelp's src/lib/board.ts (a
// zustand store) to a plain observable class; see THIRD-PARTY.md.

export type Ink = "ink" | "red" | "blue" | "green";
export type ShapeKind = "square" | "triangle" | "circle";
export type Tool = "pen" | "eraser" | "select" | "shapes";
export interface Pt { x: number; y: number; p: number }
/** Strokes are immutable: an edit replaces the object, so caches keyed on it stay valid. */
export interface Stroke {
  readonly id: string;
  readonly color: Ink;
  readonly size: number;
  readonly points: readonly Pt[];
  readonly shape?: ShapeKind;
  /** Written with a pressure-reporting pen: pressure modulates the width. */
  readonly pen?: boolean;
}
export interface Box { minX: number; minY: number; maxX: number; maxY: number }

export const INKS: readonly Ink[] = ["ink", "red", "blue", "green"];
export const PEN_SIZES: readonly number[] = [2, 4, 7, 12];
export const SHAPES: readonly ShapeKind[] = ["square", "triangle", "circle"];
export const MIN_SCALE = 0.2;
export const MAX_SCALE = 6;
export const UNDO_LIMIT = 50;

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
export function newId(random: () => number = Math.random): string {
  let id = "";
  for (let index = 0; index < 12; index++) id += ALPHABET[Math.floor(random() * ALPHABET.length)];
  return id;
}

/** Width of a stroke at one pressure. Mouse and finger ink is constant; pen ink
 * runs from 0.4× (lightest touch) to 1.6× (full pressure), 1× at the midpoint. */
export function widthAt(stroke: Pick<Stroke, "size" | "pen">, pressure: number): number {
  return stroke.pen ? stroke.size * (0.4 + 1.2 * Math.min(1, Math.max(0, pressure))) : stroke.size;
}
export const maxWidth = (stroke: Pick<Stroke, "size" | "pen">): number => stroke.pen ? stroke.size * 1.6 : stroke.size;

export type ModelChange = "strokes" | "sent" | "load";

export class BoardModel {
  strokes: readonly Stroke[] = [];
  /** Bumped on every stroke change; cheap cache key for exports and previews. */
  revision = 0;
  private undoStack: (readonly Stroke[])[] = [];
  private redoStack: (readonly Stroke[])[] = [];
  /** Ids on the board at the learner's last accepted submission. Kept apart from
   * the strokes so undoing an erase brings a sent stroke back as sent. */
  private sent = new Set<string>();
  private listeners = new Set<(change: ModelChange) => void>();

  subscribe(listener: (change: ModelChange) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  private emit(change: ModelChange): void { for (const listener of [...this.listeners]) listener(change); }
  private commit(next: readonly Stroke[]): void {
    this.undoStack.push(this.strokes);
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.strokes = next; this.revision++;
    this.emit("strokes");
  }

  /** Replace everything (a loaded board). History does not survive a load. */
  load(strokes: readonly Stroke[], sent: Iterable<string>): void {
    this.strokes = strokes; this.sent = new Set(sent);
    this.undoStack = []; this.redoStack = []; this.revision++;
    this.emit("load");
  }
  add(stroke: Stroke): void { this.commit([...this.strokes, stroke]); }
  erase(ids: Iterable<string>): void {
    const gone = new Set(ids);
    const next = this.strokes.filter(stroke => !gone.has(stroke.id));
    if (next.length !== this.strokes.length) this.commit(next);
  }
  /** Replace the points of existing strokes (move, scale, rotate, vertex edit). */
  update(changes: readonly { id: string; points: readonly Pt[] }[]): void {
    const byId = new Map(changes.map(change => [change.id, change.points]));
    let changed = false;
    const next = this.strokes.map(stroke => {
      const points = byId.get(stroke.id);
      if (!points) return stroke;
      changed = true;
      return { ...stroke, points };
    });
    if (changed) this.commit(next);
  }
  clear(): void { if (this.strokes.length) this.commit([]); }
  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }
  undo(): boolean {
    const previous = this.undoStack.pop();
    if (!previous) return false;
    this.redoStack.push(this.strokes);
    this.strokes = previous; this.revision++;
    this.emit("strokes");
    return true;
  }
  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(this.strokes);
    this.strokes = next; this.revision++;
    this.emit("strokes");
    return true;
  }

  isSent(id: string): boolean { return this.sent.has(id); }
  /** Ink written since the learner's last accepted submission. */
  unsent(): Stroke[] { return this.strokes.filter(stroke => !this.sent.has(stroke.id)); }
  /** An accepted submission: these strokes now count as already sent. Not an
   * undoable edit. Returns whether anything changed. */
  markSent(ids: Iterable<string>): boolean {
    let changed = false;
    for (const id of ids) if (!this.sent.has(id)) { this.sent.add(id); changed = true; }
    if (changed) { this.revision++; this.emit("sent"); }
    return changed;
  }
}
