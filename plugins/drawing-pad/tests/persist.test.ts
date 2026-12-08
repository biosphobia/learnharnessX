import assert from "node:assert/strict";
import { it } from "node:test";
import type { BoardFile, BoardStroke } from "learnharness-plugin-api";
import { BoardSync, INKING_RETRY_MS, KEEPALIVE_MAX_BYTES, SAVE_DELAY_MS, localJournal, type Journal } from "../src/persist.ts";

const stroke = (id: string, numbers = 6): BoardStroke => ({ i: id, c: "ink", s: 4, p: Array.from({ length: numbers }, (_, index) => index % 3 === 2 ? 0.5 : index) });
const tick = async () => { for (let index = 0; index < 10; index++) await Promise.resolve(); };
function fixture(options: { fail?: () => boolean } = {}) {
  const timers: { callback: () => void; ms: number; cancelled: boolean }[] = [];
  const writes: { strokes: BoardStroke[]; keepalive: boolean }[] = [], errors: unknown[] = [];
  let board: BoardStroke[] = [], inking = false, stored: Journal | undefined, saves = 0;
  let release: (() => void) | undefined, hold = false;
  const sync = new BoardSync({
    async write(strokes, writeOptions) {
      writes.push({ strokes, keepalive: writeOptions?.keepalive === true });
      if (hold) await new Promise<void>(resolve => { release = resolve; });
      if (options.fail?.()) throw new Error("offline");
      return strokes.length ? { version: 1, updatedAt: `t${++saves}`, strokes } as BoardFile : null;
    },
    encode: () => board, inking: () => inking, onError: error => errors.push(error),
    journal: { get: () => stored, set: journal => { stored = journal; }, clear: () => { stored = undefined; } },
    setTimer: (callback, ms) => { const timer = { callback, ms, cancelled: false }; timers.push(timer); return timer; },
    clearTimer: timer => { (timer as { cancelled: boolean }).cancelled = true; },
  });
  return { sync, writes, errors, timers,
    set board(value: BoardStroke[]) { board = value; }, set inking(value: boolean) { inking = value; }, set hold(value: boolean) { hold = value; },
    get journal() { return stored; }, set journal(value: Journal | undefined) { stored = value; },
    release() { release?.(); release = undefined; },
    fire() { const timer = timers.filter(item => !item.cancelled).at(-1); assert.ok(timer, "a save is scheduled"); timer.cancelled = true; timer.callback(); return timer.ms; },
    live: () => timers.filter(item => !item.cancelled).length,
  };
}

it("debounces: many changes, one save after a quiet moment", async () => {
  const f = fixture();
  f.board = [stroke("a")]; f.sync.markDirty();
  f.board = [stroke("a"), stroke("b")]; f.sync.markDirty(); f.sync.markDirty();
  assert.equal(f.writes.length, 0); assert.equal(f.live(), 1, "each change replaces the pending timer");
  assert.equal(f.fire(), SAVE_DELAY_MS); await tick();
  assert.deepEqual(f.writes.map(write => write.strokes.map(item => item.i)), [["a", "b"]]);
  assert.equal(f.sync.base, "t1"); assert.equal(f.sync.pending, false); assert.equal(f.live(), 0);
});

it("holds the save while the pen is down and saves after it lifts", async () => {
  const f = fixture();
  f.board = [stroke("a")]; f.sync.markDirty();
  f.inking = true;
  f.fire(); await tick();
  assert.equal(f.writes.length, 0, "no save mid-stroke");
  assert.equal(f.fire(), INKING_RETRY_MS); await tick();
  assert.equal(f.writes.length, 0);
  f.inking = false; f.board = [stroke("a"), stroke("b")];
  f.fire(); await tick();
  assert.deepEqual(f.writes.map(write => write.strokes.length), [2], "the save carries the finished stroke");
});

it("writes one at a time and follows up with what changed meanwhile", async () => {
  const f = fixture();
  f.hold = true;
  f.board = [stroke("a")]; f.sync.markDirty();
  const first = f.sync.flush(); await tick();
  f.board = [stroke("a"), stroke("b")]; f.sync.markDirty();
  const second = f.sync.flush(); await tick();
  assert.equal(f.writes.length, 1, "the second save waits for the first");
  f.hold = false; f.release(); await first; await second; await tick();
  assert.deepEqual(f.writes.map(write => write.strokes.length), [1, 2]);
  assert.equal(f.sync.pending, false);
  await f.sync.flush();
  assert.equal(f.writes.length, 2, "nothing unsaved, nothing written");
});

it("a failed save stays unsaved and is retried on the next flush", async () => {
  let failing = true;
  const f = fixture({ fail: () => failing });
  f.board = [stroke("a")]; f.sync.markDirty();
  await f.sync.flush();
  assert.equal(f.errors.length, 1); assert.equal(f.sync.pending, true); assert.equal(f.sync.base, null);
  failing = false;
  await f.sync.flush();
  assert.equal(f.writes.length, 2); assert.equal(f.sync.pending, false); assert.equal(f.sync.base, "t1");
});

it("leaving the page journals the unsaved board and sends a small one as keepalive", async () => {
  const f = fixture();
  f.sync.leave();
  assert.equal(f.writes.length, 0, "nothing unsaved, nothing to do"); assert.equal(f.journal, undefined);
  f.board = [stroke("a")]; f.sync.markDirty();
  f.hold = true;
  f.sync.leave();
  assert.equal(f.live(), 0, "the debounce is not waited for");
  assert.deepEqual(f.writes, [{ strokes: [stroke("a")], keepalive: true }]);
  assert.deepEqual(f.journal, { base: null, strokes: [stroke("a")] }, "journalled before the request can be cut off");
  f.hold = false; f.release(); await tick();
  assert.equal(f.journal, undefined, "a confirmed save clears the journal");
  assert.equal(f.sync.base, "t1");

  // A board too large for a keepalive body is sent normally and still journalled.
  const large = fixture();
  large.board = [stroke("big", 30_000)];
  assert.ok(JSON.stringify([stroke("big", 30_000)]).length > KEEPALIVE_MAX_BYTES);
  large.sync.markDirty(); large.hold = true; large.sync.leave();
  assert.equal(large.writes[0]!.keepalive, false);
  assert.equal(large.journal!.strokes[0]!.i, "big");
});

it("a journal is adopted only when the saved board is the one that page had read", () => {
  const saved = (updatedAt: string): BoardFile => ({ version: 1, updatedAt, strokes: [stroke("saved")] });
  const f = fixture();
  assert.equal(f.sync.recover(saved("t5")), undefined);
  assert.equal(f.sync.base, "t5");
  f.journal = { base: "t5", strokes: [stroke("saved"), stroke("unsaved")] };
  assert.deepEqual(f.sync.recover(saved("t5"))!.map(item => item.i), ["saved", "unsaved"]);
  // The board moved on since (another window, or the cut-off request did land).
  assert.equal(f.sync.recover(saved("t6")), undefined);
  assert.equal(f.journal, undefined, "a stale journal is dropped");
  f.journal = { base: null, strokes: [stroke("first")] };
  assert.deepEqual(f.sync.recover(null)!.map(item => item.i), ["first"]);
});

it("the local journal tolerates missing, full and corrupt storage", () => {
  const store = new Map<string, string>();
  const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } };
  const journal = localJournal("chat_a", storage);
  assert.equal(journal.get(), undefined);
  journal.set({ base: "t1", strokes: [stroke("a")] });
  assert.deepEqual([...store.keys()], ["lh.drawing-pad.journal.chat_a"]);
  assert.deepEqual(journal.get(), { base: "t1", strokes: [stroke("a")] });
  assert.equal(localJournal("chat_b", storage).get(), undefined, "journals are per session");
  store.set("lh.drawing-pad.journal.chat_a", JSON.stringify({ base: 3, strokes: "x" }));
  assert.equal(journal.get(), undefined);
  journal.clear(); assert.equal(store.size, 0);
  const none = localJournal("chat_a", undefined);
  assert.equal(none.get(), undefined); none.set({ base: null, strokes: [] }); none.clear();
  // A stopped sync neither schedules nor writes.
  const f = fixture();
  f.sync.stop(); f.board = [stroke("a")]; f.sync.markDirty(); f.sync.leave();
  assert.equal(f.live(), 0); assert.equal(f.writes.length, 0);
});
