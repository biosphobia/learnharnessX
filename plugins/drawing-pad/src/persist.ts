// Saving a board: debounced, never while the pen is down (a save must not make
// ink stutter; the idea is ejuhelp's src/lib/inking.ts), one write at a time, and
// flushed when the page is hidden or going away.
import type { BoardFile, BoardStroke } from "learnharness-plugin-api";

export const SAVE_DELAY_MS = 800;
export const INKING_RETRY_MS = 250;
/** Browsers cap the total body size of keepalive requests at 64 KiB. */
export const KEEPALIVE_MAX_BYTES = 60_000;

/** What survives a page that went away before its last save was confirmed. */
export interface Journal { base: string | null; strokes: BoardStroke[] }
export interface JournalStore {
  get(): Journal | undefined;
  set(journal: Journal): void;
  clear(): void;
}
export interface SyncOptions {
  write(strokes: BoardStroke[], options?: { keepalive?: boolean }): Promise<BoardFile | null>;
  /** The board as it should be saved right now. */
  encode(): BoardStroke[];
  /** True while a stroke is being written. */
  inking(): boolean;
  journal: JournalStore;
  onError(error: unknown): void;
  delay?: number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export class BoardSync {
  /** `updatedAt` of the board this window last read or wrote; null for none. */
  base: string | null = null;
  private dirty = false;
  private timer: unknown;
  private writing: Promise<void> | undefined;
  private stopped = false;
  private readonly setTimer: (callback: () => void, ms: number) => unknown;
  private readonly clearTimer: (timer: unknown) => void;
  constructor(private readonly options: SyncOptions) {
    this.setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.clearTimer = options.clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>));
  }
  get pending(): boolean { return this.dirty || !!this.writing; }

  /** The board changed: save it after a quiet moment. */
  markDirty(): void {
    if (this.stopped) return;
    this.dirty = true;
    this.schedule(this.options.delay ?? SAVE_DELAY_MS);
  }
  private schedule(ms: number): void {
    if (this.timer !== undefined) this.clearTimer(this.timer);
    this.timer = this.setTimer(() => {
      this.timer = undefined;
      // Hold the save while the pen is down; try again shortly after.
      if (this.options.inking()) { this.schedule(INKING_RETRY_MS); return; }
      void this.flush();
    }, ms);
  }
  /** Save now if anything is unsaved; resolves when the board is stored or the
   * attempt failed (failures stay dirty and are retried on the next change). */
  flush(): Promise<void> {
    if (this.timer !== undefined) { this.clearTimer(this.timer); this.timer = undefined; }
    if (this.writing) return this.writing.then(() => this.dirty && !this.stopped ? this.flush() : undefined);
    if (!this.dirty || this.stopped) return Promise.resolve();
    this.dirty = false;
    const strokes = this.options.encode();
    const writing = this.options.write(strokes).then(file => {
      this.base = file?.updatedAt ?? null;
      if (!this.dirty) this.options.journal.clear();
    }, error => {
      this.dirty = true;
      this.options.onError(error);
    }).finally(() => { if (this.writing === writing) this.writing = undefined; });
    this.writing = writing;
    return writing;
  }
  /** The page is being hidden or unloaded. An in-flight or new request may be
   * cut off, so the unsaved board is also journalled locally; a board small
   * enough goes out as a keepalive request that outlives the page. */
  leave(): void {
    if (this.stopped || !this.pending) return;
    if (this.timer !== undefined) { this.clearTimer(this.timer); this.timer = undefined; }
    const strokes = this.options.encode();
    try { this.options.journal.set({ base: this.base, strokes }); } catch { /* storage full or unavailable */ }
    if (!this.dirty) return; // the in-flight write already carries this content
    const small = JSON.stringify(strokes).length <= KEEPALIVE_MAX_BYTES;
    this.dirty = false;
    const writing = this.options.write(strokes, small ? { keepalive: true } : undefined).then(file => {
      this.base = file?.updatedAt ?? null;
      if (!this.dirty) this.options.journal.clear();
    }, error => { this.dirty = true; this.options.onError(error); }).finally(() => { if (this.writing === writing) this.writing = undefined; });
    this.writing = writing;
  }
  /** A journal left by an earlier page is adopted only if the saved board has
   * not changed since that page read it; otherwise the saved board wins. */
  recover(saved: BoardFile | null): BoardStroke[] | undefined {
    this.base = saved?.updatedAt ?? null;
    let journal: Journal | undefined;
    try { journal = this.options.journal.get(); } catch { return undefined; }
    if (!journal) return undefined;
    if (journal.base !== this.base) { try { this.options.journal.clear(); } catch { /* ignore */ } return undefined; }
    return journal.strokes;
  }
  stop(): void {
    this.stopped = true;
    if (this.timer !== undefined) { this.clearTimer(this.timer); this.timer = undefined; }
  }
}

/** localStorage-backed journal for one session; every failure reads as "none". */
export function localJournal(sessionId: string, storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined): JournalStore {
  const key = `lh.drawing-pad.journal.${sessionId}`;
  return {
    get() {
      const raw = storage?.getItem(key);
      if (!raw) return undefined;
      const value = JSON.parse(raw) as Partial<Journal> | null;
      if (!value || (value.base !== null && typeof value.base !== "string") || !Array.isArray(value.strokes)) return undefined;
      return { base: value.base ?? null, strokes: value.strokes };
    },
    set(journal) { storage?.setItem(key, JSON.stringify(journal)); },
    clear() { try { storage?.removeItem(key); } catch { /* ignore */ } },
  };
}
