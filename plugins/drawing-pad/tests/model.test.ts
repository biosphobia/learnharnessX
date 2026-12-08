import assert from "node:assert/strict";
import { it } from "node:test";
import { decodeBoard, encodeBoard, encodeStroke, isSavedStrokes } from "../src/codec.ts";
import { BoardModel, UNDO_LIMIT, maxWidth, newId, widthAt, type Stroke } from "../src/model.ts";

const stroke = (id: string, extra: Partial<Stroke> = {}): Stroke => ({ id, color: "ink", size: 4, points: [{ x: 0, y: 0, p: 0.5 }, { x: 10, y: 5, p: 0.5 }], ...extra });
const ids = (model: BoardModel) => model.strokes.map(item => item.id).join(",");

it("encodes strokes as flat rounded triples and decodes them back", () => {
  const model = new BoardModel();
  model.add(stroke("a", { pen: true, color: "red", size: 7, points: [{ x: 1.04, y: -2.06, p: 0.123 }, { x: 100.449, y: 3.951, p: 0.987 }, { x: -0.04, y: 0, p: 1.4 }] }));
  model.add(stroke("b", { shape: "triangle", color: "blue", points: [{ x: 5, y: 0, p: 0.5 }, { x: 10, y: 10, p: 0.5 }, { x: 0, y: 10, p: 0.5 }] }));
  model.add(stroke("c"));
  model.markSent(["b"]);
  const saved = encodeBoard(model);
  assert.deepEqual(saved, [
    { i: "a", c: "red", s: 7, p: [1, -2.1, 0.12, 100.4, 4, 0.99, 0, 0, 1], pen: 1 },
    { i: "b", c: "blue", s: 4, p: [5, 0, 0.5, 10, 10, 0.5, 0, 10, 0.5], sh: "triangle", sent: 1 },
    { i: "c", c: "ink", s: 4, p: [0, 0, 0.5, 10, 5, 0.5] },
  ]);
  assert.ok(saved[0]!.p.every(number => !Object.is(number, -0)), "negative zero never reaches the file");
  assert.equal(isSavedStrokes(saved), true);
  // Round trip: what was saved decodes to a board that saves identically.
  const decoded = decodeBoard(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(decoded.sent, ["b"]);
  assert.deepEqual(decoded.strokes[0], { id: "a", color: "red", size: 7, pen: true, points: [{ x: 1, y: -2.1, p: 0.12 }, { x: 100.4, y: 4, p: 0.99 }, { x: 0, y: 0, p: 1 }] });
  assert.deepEqual(decoded.strokes[1]!.shape, "triangle");
  assert.equal("pen" in decoded.strokes[2]!, false);
  const again = new BoardModel();
  again.load(decoded.strokes, decoded.sent);
  assert.deepEqual(encodeBoard(again), saved);
  assert.deepEqual(encodeStroke(decoded.strokes[0]!, false), saved[0]);
});

it("refuses journal content that is not stroke-shaped", () => {
  for (const value of [null, {}, [null], [{ i: "a", c: "ink", s: 4, p: [0, 0] }], [{ i: "a", c: "ink", s: 4, p: [0, 0, Number.NaN] }], [{ i: 1, c: "ink", s: 4, p: [] }]]) assert.equal(isSavedStrokes(value), false);
});

it("pen pressure modulates width; mouse and finger ink is constant", () => {
  assert.equal(widthAt({ size: 4 }, 0.1), 4);
  assert.equal(widthAt({ size: 4 }, 0.9), 4);
  assert.equal(widthAt({ size: 4, pen: true }, 0.5), 4);
  assert.ok(Math.abs(widthAt({ size: 4, pen: true }, 0) - 1.6) < 1e-9);
  assert.ok(Math.abs(widthAt({ size: 4, pen: true }, 1) - 6.4) < 1e-9);
  assert.ok(Math.abs(widthAt({ size: 4, pen: true }, 7) - 6.4) < 1e-9, "pressure is clamped");
  assert.ok(Math.abs(maxWidth({ size: 4, pen: true }) - 6.4) < 1e-9);
  assert.equal(maxWidth({ size: 4 }), 4);
});

it("undo and redo walk the history; a new edit drops the redo branch", () => {
  const model = new BoardModel(), changes: string[] = [];
  model.subscribe(change => changes.push(change));
  assert.equal(model.canUndo, false); assert.equal(model.undo(), false); assert.equal(model.redo(), false);
  model.add(stroke("a")); model.add(stroke("b")); model.add(stroke("c"));
  model.erase(["b"]);
  assert.equal(ids(model), "a,c");
  model.update([{ id: "c", points: [{ x: 50, y: 50, p: 0.5 }] }]);
  assert.equal(model.strokes[1]!.points[0]!.x, 50);
  assert.equal(model.undo(), true); assert.equal(model.strokes[1]!.points[0]!.x, 0);
  assert.equal(model.undo(), true); assert.equal(ids(model), "a,b,c");
  assert.equal(model.undo(), true); assert.equal(ids(model), "a,b");
  assert.equal(model.canRedo, true);
  assert.equal(model.redo(), true); assert.equal(ids(model), "a,b,c");
  assert.equal(model.redo(), true); assert.equal(ids(model), "a,c");
  assert.equal(model.undo(), true); assert.equal(ids(model), "a,b,c");
  model.add(stroke("d"));
  assert.equal(model.canRedo, false, "a new edit drops what could have been redone");
  assert.equal(model.redo(), false);
  assert.equal(ids(model), "a,b,c,d");
  model.clear(); assert.equal(ids(model), "");
  model.undo(); assert.equal(ids(model), "a,b,c,d");
  assert.ok(changes.every(change => change === "strokes"));
  // Edits that change nothing leave no history entry.
  const before = model.revision;
  model.erase(["missing"]); model.update([{ id: "missing", points: [] }]);
  assert.equal(model.revision, before);
});

it("keeps a bounded history and forgets it on load", () => {
  const model = new BoardModel();
  for (let index = 0; index < UNDO_LIMIT + 10; index++) model.add(stroke(`s${index}`));
  let undone = 0;
  while (model.undo()) undone++;
  assert.equal(undone, UNDO_LIMIT);
  assert.equal(model.strokes.length, 10);
  model.load([stroke("x")], []);
  assert.equal(model.canUndo, false); assert.equal(model.canRedo, false);
});

it("tracks ink written since the last accepted submission across undo and redo", () => {
  const model = new BoardModel(), changes: string[] = [];
  model.add(stroke("a")); model.add(stroke("b"));
  assert.deepEqual(model.unsent().map(item => item.id), ["a", "b"]);
  model.subscribe(change => changes.push(change));
  assert.equal(model.markSent(["a", "b"]), true);
  assert.equal(model.markSent(["a"]), false, "marking again changes nothing");
  assert.deepEqual(changes, ["sent"]);
  assert.deepEqual(model.unsent(), []);
  model.add(stroke("c"));
  assert.deepEqual(model.unsent().map(item => item.id), ["c"]);
  // Erasing and restoring a sent stroke does not make it new again.
  model.erase(["a"]); model.undo();
  assert.deepEqual(model.unsent().map(item => item.id), ["c"]);
  // Moving a sent stroke keeps it sent; undoing past the submission does not unsend.
  model.update([{ id: "b", points: [{ x: 9, y: 9, p: 0.5 }] }]);
  assert.deepEqual(model.unsent().map(item => item.id), ["c"]);
  model.undo(); model.undo();
  assert.deepEqual(model.unsent(), []);
  model.redo();
  assert.deepEqual(model.unsent().map(item => item.id), ["c"]);
  // A reloaded board remembers what was sent.
  const reloaded = new BoardModel(), decoded = decodeBoard(encodeBoard(model));
  reloaded.load(decoded.strokes, decoded.sent);
  assert.deepEqual(reloaded.unsent().map(item => item.id), ["c"]);
});

it("makes ids the host accepts", () => {
  const seen = new Set<string>();
  for (let index = 0; index < 200; index++) { const id = newId(); assert.match(id, /^[a-z0-9]{12}$/); seen.add(id); }
  assert.equal(seen.size, 200);
});
