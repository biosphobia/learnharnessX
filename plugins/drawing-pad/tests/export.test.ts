import assert from "node:assert/strict";
import { it } from "node:test";
import { appendImages, allowsImageOnly, fieldKey, resolveAttachment } from "../src/attachments.ts";
import { EXPORT_MAX_SIDE, EXPORT_PAD, exportPlan, inkBounds, intersects, normalizeBox, renderExport, strokesInRegion, toBoardImage, usableRegion, type BoardImage } from "../src/export.ts";
import { BoardModel, type Stroke } from "../src/model.ts";
import { buildShapePoints, strokeBounds, strokeHit, type Palette } from "../src/render.ts";
import type { PluginSubmission, PluginSubmissionTarget, PluginSurfaceTarget } from "learnharness-plugin-api";

const line = (id: string, x0: number, y0: number, x1: number, y1: number, extra: Partial<Stroke> = {}): Stroke =>
  ({ id, color: "ink", size: 4, points: [{ x: x0, y: y0, p: 0.5 }, { x: x1, y: y1, p: 0.5 }], ...extra });
const palette: Palette = { key: "t", background: "#000", grid: "#222", accent: "#00f", danger: "#f00", inks: { ink: "#fff", red: "#f00", blue: "#00f", green: "#0f0" } };

it("bounds include the stroke's widest ink", () => {
  assert.deepEqual(strokeBounds(line("a", 0, 0, 100, 50)), { minX: -3, minY: -3, maxX: 103, maxY: 53 });
  // A pen stroke can be 1.6× its nominal width.
  const pen = strokeBounds(line("b", 0, 0, 100, 50, { pen: true, size: 10 }));
  assert.deepEqual(pen, { minX: -9, minY: -9, maxX: 109, maxY: 59 });
  assert.deepEqual(inkBounds([]), undefined);
  assert.deepEqual(inkBounds([line("a", 0, 0, 100, 50), line("c", 200, -40, 210, 10)]),
    { minX: -3 - EXPORT_PAD, minY: -43 - EXPORT_PAD, maxX: 213 + EXPORT_PAD, maxY: 53 + EXPORT_PAD });
});

it("a selected area takes every stroke with ink inside it, including partly inside", () => {
  const strokes = [line("inside", 10, 10, 20, 20), line("crossing", -50, 15, 15, 15), line("outside", 200, 200, 220, 220), line("touching", 100, 0, 150, 0)];
  const box = normalizeBox({ x: 100, y: 100 }, { x: 0, y: 0 });
  assert.deepEqual(box, { minX: 0, minY: 0, maxX: 100, maxY: 100 });
  assert.deepEqual(strokesInRegion(strokes, box).map(stroke => stroke.id), ["inside", "crossing", "touching"]);
  assert.equal(intersects(box, { minX: 101, minY: 0, maxX: 120, maxY: 10 }), false);
  assert.equal(usableRegion(box), true);
  assert.equal(usableRegion({ minX: 0, minY: 0, maxX: 3, maxY: 100 }), false, "a tap is not a selection");
});

it("an exported image covers exactly its area, at the image scale, within the cap", () => {
  // 160 × 120 board units at 50% of 4 px/unit.
  const region = exportPlan({ minX: 140, minY: 320, maxX: 300, maxY: 440 }, 50);
  assert.deepEqual({ width: region.width, height: region.height, scale: region.scale }, { width: 320, height: 240, scale: 2 });
  assert.deepEqual(region.box, { minX: 140, minY: 320, maxX: 300, maxY: 440 });
  assert.equal(exportPlan({ minX: 0, minY: 0, maxX: 100, maxY: 50 }, 100).width, 400);
  // A large area is scaled down so its longest side is the cap, keeping its shape.
  const wide = exportPlan({ minX: 0, minY: 0, maxX: 5000, maxY: 1000 }, 100);
  assert.deepEqual({ width: wide.width, height: wide.height }, { width: EXPORT_MAX_SIDE, height: 400 });
  const tall = exportPlan({ minX: -10, minY: 0, maxX: 90, maxY: 40000 }, 50);
  assert.deepEqual({ width: tall.width, height: tall.height }, { width: 5, height: EXPORT_MAX_SIDE });
  for (const plan of [region, wide, tall, exportPlan({ minX: 0, minY: 0, maxX: 0, maxY: 0 }, 1)]) {
    assert.ok(plan.width >= 1 && plan.height >= 1 && plan.width <= EXPORT_MAX_SIDE && plan.height <= EXPORT_MAX_SIDE);
  }
  // The thumbnail uses the same planning with a smaller cap.
  const thumb = exportPlan({ minX: 0, minY: 0, maxX: 459, maxY: 375 }, 100, 192);
  assert.deepEqual({ width: thumb.width, height: thumb.height }, { width: 192, height: 157 });
});

it("renders the area's origin at the image's corner and fills the background", () => {
  const calls: unknown[][] = [];
  const context = new Proxy({}, { get: (_, key) => key === "getContext" ? undefined : (...args: unknown[]) => { calls.push([key, ...args]); }, set: (_, key, value) => { calls.push(["set", key, value]); return true; } });
  const canvas = { width: 0, height: 0, getContext: () => context, toDataURL: () => "data:image/png;base64,QUJD" } as unknown as HTMLCanvasElement;
  const plan = exportPlan({ minX: 100, minY: 50, maxX: 200, maxY: 100 }, 50);
  const rendered = renderExport([line("a", 110, 60, 190, 90)], plan, palette, () => canvas);
  assert.equal(rendered.width, 200); assert.equal(rendered.height, 100);
  assert.deepEqual(calls.find(call => call[0] === "fillRect"), ["fillRect", 0, 0, 200, 100]);
  assert.deepEqual(calls.find(call => call[0] === "setTransform"), ["setTransform", 2, 0, 0, 2, -200, -100]);
  assert.ok(calls.some(call => call[0] === "stroke"));
  assert.deepEqual(toBoardImage(rendered), { type: "image", data: "QUJD", mimeType: "image/png" });
});

it("shapes are literal corners, or a sampled ellipse, inside the dragged box", () => {
  assert.deepEqual(buildShapePoints("square", { x: 10, y: 20 }, { x: 0, y: 0 }).map(point => [point.x, point.y]), [[0, 0], [10, 0], [10, 20], [0, 20]]);
  assert.deepEqual(buildShapePoints("triangle", { x: 0, y: 0 }, { x: 10, y: 20 }).map(point => [point.x, point.y]), [[5, 0], [10, 20], [0, 20]]);
  const circle = buildShapePoints("circle", { x: 0, y: 0 }, { x: 20, y: 10 });
  assert.equal(circle.length, 48);
  assert.ok(circle.every(point => Math.abs(((point.x - 10) / 10) ** 2 + ((point.y - 5) / 5) ** 2 - 1) < 1e-9));
  // The whole-stroke eraser hits a shape on any edge, including the closing one.
  const square: Stroke = { id: "s", color: "ink", size: 2, shape: "square", points: buildShapePoints("square", { x: 0, y: 0 }, { x: 100, y: 100 }) };
  assert.equal(strokeHit(square, 0, 50, 5), true, "closing edge");
  assert.equal(strokeHit(square, 50, 0, 5), true);
  assert.equal(strokeHit(square, 50, 50, 5), false, "the interior is not ink");
  assert.equal(strokeHit(line("l", 0, 0, 100, 0), 50, 6, 5), true);
  assert.equal(strokeHit(line("l", 0, 0, 100, 0), 50, 9, 5), false);
});

const surfaceTarget = {} as PluginSurfaceTarget;
const occurrence = (toolCallId: string) => ({ messageId: "m1", contentIndex: 0, toolCallId, toolName: "explain" });
const text: PluginSubmissionTarget = { type: "text", sessionId: "s1", sessionKind: "teaching", surfaceTarget, channels: ["content"] };
const answer = (mode: "text" | "single", toolCallId = "q1") => ({ type: "answer", sessionId: "s1", sessionKind: "teaching", surfaceTarget, channels: ["answer", "thinking"],
  question: { mode, occurrence: occurrence(toolCallId) } }) as unknown as PluginSubmissionTarget;
const image = (data: string): BoardImage => ({ type: "image", data, mimeType: "image/png" });

it("a field is a session, the exact thing answered and a channel", () => {
  assert.equal(fieldKey(text, "content"), "s1|text||content");
  assert.notEqual(fieldKey(answer("text", "q1"), "answer"), fieldKey(answer("text", "q2"), "answer"), "the next question is a new field");
  assert.notEqual(fieldKey(answer("text"), "answer"), fieldKey(answer("text"), "thinking"));
  assert.notEqual(fieldKey(text, "content"), fieldKey({ ...text, sessionId: "s2" }, "content"));
});

it("'new ink' is everything unsent at send time; an area is exactly its strokes", () => {
  const model = new BoardModel();
  assert.equal(resolveAttachment(model, { kind: "new" }), undefined, "an empty board sends nothing");
  model.add(line("old", 0, 0, 10, 10));
  model.markSent(["old"]);
  assert.equal(resolveAttachment(model, { kind: "new" }), undefined, "already-sent ink is not new");
  model.add(line("new1", 100, 100, 150, 100)); model.add(line("new2", 300, 300, 300, 350));
  const fresh = resolveAttachment(model, { kind: "new" })!;
  assert.deepEqual(fresh.strokes.map(stroke => stroke.id), ["new1", "new2"]);
  assert.deepEqual(fresh.box, inkBounds(fresh.strokes));
  // Later ink joins an existing "new ink" attachment: it is resolved when sent.
  model.add(line("new3", 0, 500, 10, 500));
  assert.deepEqual(resolveAttachment(model, { kind: "new" })!.strokes.map(stroke => stroke.id), ["new1", "new2", "new3"]);
  const box = { minX: -5, minY: -5, maxX: 120, maxY: 120 };
  const area = resolveAttachment(model, { kind: "region", box })!;
  assert.deepEqual(area.strokes.map(stroke => stroke.id), ["old", "new1"], "an area includes sent ink and partly-inside strokes");
  assert.equal(area.box, box);
  assert.equal(resolveAttachment(model, { kind: "region", box: { minX: 1000, minY: 1000, maxX: 1100, maxY: 1100 } }), undefined);
});

it("only fields whose text is the whole answer may be sent as an image alone", () => {
  assert.equal(allowsImageOnly(text, "content"), true);
  assert.equal(allowsImageOnly({ ...text, type: "thinking", problem: { occurrence: occurrence("p"), statement: "" } } as PluginSubmissionTarget, "content"), true);
  assert.equal(allowsImageOnly(answer("text"), "answer"), true);
  assert.equal(allowsImageOnly(answer("text"), "thinking"), false);
  assert.equal(allowsImageOnly(answer("single"), "answer"), false, "a choice still has to be chosen");
  assert.equal(allowsImageOnly(answer("single"), "thinking"), false);
  assert.equal(allowsImageOnly({ ...text, type: "plugin-question-answer", channels: ["answer"], question: { occurrence: occurrence("x") } } as unknown as PluginSubmissionTarget, "answer"), false);
});

it("appends images to their own channels and touches nothing else", () => {
  const plain: PluginSubmission = { type: "text", content: { text: "hello", images: [image("kept")] } };
  assert.equal(appendImages(plain, new Map()), plain);
  assert.deepEqual(appendImages(plain, new Map([["content", image("board")]])), { type: "text", content: { text: "hello", images: [image("kept"), image("board")] } });
  assert.deepEqual(appendImages(plain, new Map([["thinking", image("board")]])), plain, "a channel the submission lacks is ignored");
  const built: PluginSubmission = { type: "answer", answer: { text: "", values: ["a"], images: [] }, thinking: { text: "because", images: [] }, readingThinking: { text: "", images: [] } };
  assert.deepEqual(appendImages(built, new Map([["thinking", image("t")], ["readingThinking", image("r")]])),
    { type: "answer", answer: { text: "", values: ["a"], images: [] }, thinking: { text: "because", images: [image("t")] }, readingThinking: { text: "", images: [image("r")] } });
  const problem: PluginSubmission = { type: "plugin-problem-submission", submission: { code: "x" }, submissionImages: [], thinking: { text: "", images: [] } };
  assert.deepEqual(appendImages(problem, new Map([["submission", image("s")]])), { ...problem, submissionImages: [image("s")] });
  const question: PluginSubmission = { type: "plugin-question-answer", answer: 3, answerImages: [], thinking: { text: "", images: [] }, readingThinking: { text: "", images: [] } };
  assert.deepEqual(appendImages(question, new Map([["answer", image("a")], ["thinking", image("t")]])), { ...question, answerImages: [image("a")], thinking: { text: "", images: [image("t")] } });
});
