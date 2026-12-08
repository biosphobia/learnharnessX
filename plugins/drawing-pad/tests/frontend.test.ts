import assert from "node:assert/strict";
import { it } from "node:test";
import type { BoardFile, BoardStroke, PluginAction, PluginActionContext, PluginFrontendContext, PluginNotification, PluginSessionPanelProps, PluginSettingsSchema,
  PluginSubmission, PluginSubmissionAttachment, PluginSubmissionContext, PluginSubmissionInterceptor, PluginSubmissionTarget, PluginSurfaceTarget } from "learnharness-plugin-api";
import { activate } from "../src/main.ts";

const tick = async () => { for (let index = 0; index < 30; index++) await Promise.resolve(); };
const stroke = (id: string, x = 0, sent = false): BoardStroke => ({ i: id, c: "ink", s: 4, p: [x, 0, 0.5, x + 40, 30, 0.5], ...(sent ? { sent: 1 as const } : {}) });
const surfaceTarget = { page: "session" } as unknown as PluginSurfaceTarget;
const textTarget: PluginSubmissionTarget = { type: "text", sessionId: "s1", sessionKind: "teaching", surfaceTarget, channels: ["content"] };
const quizTarget = { type: "answer", sessionId: "s1", sessionKind: "teaching", surfaceTarget, channels: ["answer", "thinking"],
  question: { mode: "single", occurrence: { messageId: "m", contentIndex: 0, toolCallId: "q", toolName: "quiz" } } } as unknown as PluginSubmissionTarget;
const textInput: PluginSubmission = { type: "text", content: { text: "", images: [] } };

/** A canvas that records nothing and encodes to a fixed PNG payload. */
function installCanvas() {
  const context = new Proxy({}, { get: () => () => {}, set: () => true });
  let made = 0;
  const saved = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    documentElement: { classList: { contains: () => false } }, visibilityState: "visible",
    addEventListener() {}, removeEventListener() {},
    createElement: () => { made++; return { width: 0, height: 0, getContext: () => context, toDataURL: () => "data:image/png;base64,Qk9BUkQ=" }; },
  } });
  return { made: () => made, restore() { if (saved) Object.defineProperty(globalThis, "document", saved); else Reflect.deleteProperty(globalThis, "document"); } };
}

function fixture(boards: Record<string, BoardStroke[] | Error> = {}) {
  const signal = new AbortController(), notifications = new Set<(event: PluginNotification) => void>();
  const actions = new Map<string, PluginAction>(), placements: unknown[] = [], cleanups: (() => void)[] = [];
  let schema: PluginSettingsSchema | undefined, attachment: PluginSubmissionAttachment | undefined, interceptor: PluginSubmissionInterceptor | undefined;
  let refreshes = 0, updated = 0;
  const panels: { target: PluginSurfaceTarget; props: PluginSessionPanelProps; disposed: boolean }[] = [];
  const reads: string[] = [], writes: { sessionId: string; strokes: BoardStroke[]; keepalive: boolean }[] = [];
  const ctx = {
    manifest: { id: "drawing-pad" }, signal: signal.signal, cleanup(fn: () => void) { cleanups.push(fn); },
    registerAction(action: PluginAction) { actions.set(action.id, action); return () => { actions.delete(action.id); }; },
    placeAction(placement: unknown) { placements.push(placement); return () => {}; },
    registerSubmissionInterceptor(value: PluginSubmissionInterceptor) { interceptor = value; return () => { interceptor = undefined; }; },
    registerSubmissionAttachment(value: PluginSubmissionAttachment) { attachment = value; return () => { attachment = undefined; }; },
    refreshActions() {}, refreshSubmissions() { refreshes++; },
    registerSettings(value: PluginSettingsSchema) { schema = value; return { update(next: PluginSettingsSchema) { schema = next; }, dispose() { schema = undefined; } }; },
    async call(name: string) { if (name === "get-settings") return { revision: 0, darkInkColor: "#ffffff", lightInkColor: "#000000", imageScale: 50 }; throw new Error(name); },
    onNotification(fn: (event: PluginNotification) => void) { notifications.add(fn); return () => notifications.delete(fn); },
    onResync() { return () => {}; },
    boards: {
      async read(sessionId: string): Promise<BoardFile | null> {
        reads.push(sessionId);
        const saved = boards[sessionId];
        if (saved instanceof Error) throw saved;
        return saved ? { version: 1, updatedAt: `t${updated}`, strokes: saved } : null;
      },
      async write(sessionId: string, strokes: BoardStroke[], options?: { keepalive?: boolean }): Promise<BoardFile | null> {
        writes.push({ sessionId, strokes, keepalive: options?.keepalive === true });
        boards[sessionId] = strokes;
        return { version: 1, updatedAt: `t${++updated}`, strokes };
      },
    },
    ui: { openSessionPanel(target: PluginSurfaceTarget, props: PluginSessionPanelProps) {
      const panel = { target, props, disposed: false }; panels.push(panel);
      return { update() {}, dispose() { panel.disposed = true; } };
    } },
  } as unknown as PluginFrontendContext;
  const accepted: (() => void | Promise<void>)[] = [];
  const submit = async (target: PluginSubmissionTarget, input: PluginSubmission) => {
    const context = { ...target, messages: [], signal: new AbortController().signal, onAccepted(callback: () => void) { accepted.push(callback); } } as unknown as PluginSubmissionContext;
    return interceptor!.intercept(input, context);
  };
  return { ctx, actions, placements, panels, reads, writes, signal, submit,
    schema: () => schema, attachment: () => attachment!, interceptor: () => interceptor!, refreshes: () => refreshes,
    async accept() { for (const callback of accepted.splice(0)) await callback(); await tick(); },
    refuse() { accepted.length = 0; },
    dispose() { for (const cleanup of cleanups.splice(0)) cleanup(); },
    options(target = textTarget, channel: "content" | "answer" | "thinking" = "content") {
      const state = attachment!.state(target, channel)!;
      return { new: !state.options.find(option => option.id === "new")!.disabled, region: !state.options.find(option => option.id === "region")!.disabled, attached: state.attached };
    },
  };
}
const sessionContext = (sessionId = "s1") => ({ surface: "session", placement: "top-bar", sessionId, kind: "teaching", surfaceTarget }) as unknown as PluginActionContext;
const imagesOf = (value: PluginSubmission | null | void) => value && value.type === "text" ? value.content.images : undefined;

it("activates without browser globals and registers its actions, settings, attach control and interceptor", async () => {
  const f = fixture(), off = await activate(f.ctx);
  try {
    assert.deepEqual([...f.actions.keys()], ["draw", "undo", "redo", "toggle-pen-eraser"]);
    assert.equal(f.actions.get("draw")!.name, "Draw");
    assert.deepEqual(f.actions.get("redo")!.shortcut, { scope: { sessions: ["teaching", "practice"] }, defaultBinding: "mod+shift+z" });
    assert.deepEqual(f.placements, [{ id: "session-draw", actionId: "draw", location: "top-bar", sessions: ["teaching", "practice"] }]);
    assert.deepEqual(f.schema()!.rows.map(row => [row.type, row.label, row.value]), [
      ["text", "Dark mode ink color", "#ffffff"], ["text", "Light mode ink color", "#000000"], ["number", "Image scale", 50],
    ]);
    assert.equal(f.attachment().label, "Attach board"); assert.equal(f.interceptor().id, "drawing");
    assert.deepEqual(f.reads, [], "no board is read until a session needs one");
    // Editing shortcuts are inert with no board pane focused.
    assert.equal((f.actions.get("undo")!.disabled as (context: PluginActionContext) => boolean)(sessionContext()), true);
  } finally { off(); }
});

it("Draw opens the board as a pane beside that session and toggles it closed", async () => {
  const f = fixture(), off = await activate(f.ctx);
  try {
    await f.actions.get("draw")!.run(sessionContext());
    assert.equal(f.panels.length, 1);
    assert.equal(f.panels[0]!.target, surfaceTarget); assert.equal(f.panels[0]!.props.title, "Board");
    assert.equal(typeof f.panels[0]!.props.content, "function");
    assert.deepEqual(f.reads, ["s1"]);
    await f.actions.get("draw")!.run(sessionContext());
    assert.equal(f.panels[0]!.disposed, true); assert.equal(f.panels.length, 1);
    // Another session gets its own board; the earlier pane is closed first.
    await f.actions.get("draw")!.run(sessionContext());
    await f.actions.get("draw")!.run(sessionContext("s2"));
    assert.deepEqual(f.panels.map(panel => panel.disposed), [true, true, false]);
    assert.deepEqual(f.reads, ["s1", "s2"], "one board per session, read once per window");
    // The host's close button reports through onClose.
    await f.panels[2]!.props.onClose!();
    assert.equal(f.panels[2]!.disposed, true);
  } finally { off(); }
});

it("ink on the board is never sent unless the learner attached it", async () => {
  const canvas = installCanvas(), f = fixture({ s1: [stroke("a"), stroke("b", 100)] }), off = await activate(f.ctx);
  try {
    assert.deepEqual(f.options(), { new: false, region: false, attached: undefined }, "nothing is offered before the board is read");
    await tick();
    assert.deepEqual(f.options(), { new: true, region: true, attached: undefined });
    assert.equal(f.interceptor().hasPendingInput!(textTarget), false, "ink alone does not stand in for an answer");
    const typed: PluginSubmission = { type: "text", content: { text: "my answer", images: [] } };
    assert.equal(await f.submit(textTarget, typed), undefined, "the submission goes out exactly as typed");
    assert.equal(canvas.made(), 0, "no image was even rendered");
    // A refused submission changes nothing: the ink is still new.
    f.refuse(); await tick();
    assert.equal(f.options().new, true); assert.equal(f.writes.length, 0);
    // An accepted one marks everything on the board as already sent, attached or not.
    assert.equal(await f.submit(textTarget, typed), undefined);
    await f.accept();
    assert.deepEqual(f.options(), { new: false, region: true, attached: undefined });
    off();
    assert.deepEqual(f.writes.map(write => write.strokes.map(item => [item.i, item.sent])), [[["a", 1], ["b", 1]]], "the sent marks are saved");
    assert.equal(f.writes[0]!.keepalive, true);
  } finally { off(); canvas.restore(); }
});

it("attached ink joins the submission on its own channel and is consumed on acceptance", async () => {
  const canvas = installCanvas(), f = fixture({ s1: [stroke("old", 0, true), stroke("new", 100)] }), off = await activate(f.ctx);
  try {
    f.options(); await tick();
    const before = f.refreshes();
    await f.attachment().select(textTarget, "content", "new");
    assert.ok(f.refreshes() > before, "the host is told to redraw the control");
    const attached = f.options().attached!;
    assert.equal(attached.label, "New ink"); assert.equal(attached.preview, "data:image/png;base64,Qk9BUkQ=");
    assert.equal(f.interceptor().hasPendingInput!(textTarget), true, "an attached image can be the whole answer");
    assert.equal(f.options(quizTarget, "thinking").attached, undefined, "another field has nothing attached");

    const sent = await f.submit(textTarget, textInput);
    assert.deepEqual(imagesOf(sent), [{ type: "image", data: "Qk9BUkQ=", mimeType: "image/png" }]);
    assert.equal(sent && sent.type === "text" ? sent.content.text : "?", "", "the text is untouched");
    // Refused (e.g. the model takes no images): the attachment and the ink are kept.
    f.refuse(); await tick();
    assert.equal(f.options().attached!.label, "New ink");
    assert.equal(f.interceptor().hasPendingInput!(textTarget), true);
    // Accepted: the attachment is consumed and the ink counts as sent.
    assert.equal(imagesOf(await f.submit(textTarget, textInput))!.length, 1);
    await f.accept();
    assert.deepEqual(f.options(), { new: false, region: true, attached: undefined });
    assert.equal(f.interceptor().hasPendingInput!(textTarget), false);
    assert.equal(await f.submit(textTarget, textInput), undefined, "nothing rides along afterwards");
  } finally { off(); canvas.restore(); }
});

it("an attachment on a choice question's thinking never makes the question submittable by itself", async () => {
  const canvas = installCanvas(), f = fixture({ s1: [stroke("a")] }), off = await activate(f.ctx);
  try {
    f.options(); await tick();
    await f.attachment().select(quizTarget, "thinking", "new");
    assert.equal(f.options(quizTarget, "thinking").attached!.label, "New ink");
    assert.equal(f.interceptor().hasPendingInput!(quizTarget), false);
    const input: PluginSubmission = { type: "answer", answer: { values: ["x"], images: [] }, thinking: { text: "", images: [] }, readingThinking: { text: "", images: [] } };
    const sent = await f.submit(quizTarget, input);
    assert.ok(sent && sent.type === "answer");
    assert.equal(sent.thinking.images.length, 1); assert.equal(sent.answer.images.length, 0);
    // Removing it restores a plain submission.
    await f.attachment().remove(quizTarget, "thinking");
    assert.equal(f.options(quizTarget, "thinking").attached, undefined);
    assert.equal(await f.submit(quizTarget, input), undefined);
  } finally { off(); canvas.restore(); }
});

it("a board that cannot be read is left alone: nothing offered, nothing sent, nothing written", async () => {
  const f = fixture({ s1: new Error("Unsupported board format version") }), off = await activate(f.ctx);
  try {
    f.options(); await tick();
    assert.deepEqual(f.options(), { new: false, region: false, attached: undefined });
    await f.attachment().select(textTarget, "content", "new");
    assert.equal(f.options().attached, undefined);
    assert.equal(await f.submit(textTarget, textInput), undefined, "the learner's submission is not blocked");
    await f.accept(); off();
    assert.deepEqual(f.writes, []);
  } finally { off(); }
});
