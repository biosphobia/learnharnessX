/** Plugin attach controls and session boards as a plugin window sees them. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PluginFrontendManager, type PluginHost } from "../components/plugin-manager.ts";
import { plainSendRefusal } from "../components/send-refusal.ts";
import { preparePluginSubmissionAttachment, preparePluginSubmissionAttachmentState } from "../src/core/plugin-submissions.ts";
import type { PluginFrontendContext, PluginInfo, PluginSubmissionTarget, PluginSurfaceTarget } from "../src/core/index.ts";

const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const info = (id: string): PluginInfo => ({ id, origin: "core", enabled: true, status: "active", revision: "r1",
	manifest: { apiVersion: 1, id, name: id, version: "1.0.0", minAppVersion: "0.4.1", main: "main.js" } });
const target: PluginSubmissionTarget = { type: "text", sessionId: "chat_a", sessionKind: "teaching", channels: ["content"], surfaceTarget: {} as PluginSurfaceTarget };

async function activated(fetcher: PluginHost["fetch"] = async () => Response.json({})) {
	let context!: PluginFrontendContext;
	const reports: unknown[] = [];
	const manager = new PluginFrontendManager({
		fetch: fetcher, pathname: () => "/", navigate() {},
		importModule: async () => ({ activate(ctx: PluginFrontendContext) { context = ctx; } }),
	});
	const error = console.error;
	console.error = (...values: unknown[]) => { reports.push(values); };
	manager.reconcile([info("fixture")]); await tick();
	assert.ok(context, "the fixture plugin activated");
	return { manager, context, reports, restore() { manager.dispose(); console.error = error; } };
}

test("attachment definitions and states are validated at the boundary", () => {
	const callbacks = { state: () => undefined, select() {}, remove() {} };
	assert.throws(() => preparePluginSubmissionAttachment({ id: "Bad Id", label: "Attach", ...callbacks }), /Invalid submission attachment id/);
	assert.throws(() => preparePluginSubmissionAttachment({ id: "board", label: " ", ...callbacks }), /needs a label/);
	assert.throws(() => preparePluginSubmissionAttachment({ id: "board", label: "Attach", state: callbacks.state } as never), /callbacks/);
	const owned = preparePluginSubmissionAttachment({ id: "board", label: "Attach", ...callbacks });
	assert.ok(Object.isFrozen(owned));

	assert.equal(preparePluginSubmissionAttachmentState(undefined), undefined);
	assert.throws(() => preparePluginSubmissionAttachmentState({ options: "new" }), /must be an array/);
	assert.throws(() => preparePluginSubmissionAttachmentState({ options: [{ id: "a", label: "A" }, { id: "a", label: "B" }] }), /unique ids/);
	assert.throws(() => preparePluginSubmissionAttachmentState({ options: [], attached: { label: "x", preview: "https://example.test/x.png" } }));
	assert.deepEqual(preparePluginSubmissionAttachmentState({ options: [{ id: "a", label: "A", disabled: true, extra: 1 }], attached: { label: "Ink", preview: "data:image/png;base64,AAAA" } }),
		{ options: [{ id: "a", label: "A", disabled: true }], attached: { label: "Ink", preview: "data:image/png;base64,AAAA" } });
});

test("a registered attach control is offered per field and routes the learner's choices to its plugin", async () => {
	const f = await activated();
	try {
		const calls: string[] = [];
		let attached = false;
		const unregister = f.context.registerSubmissionAttachment({
			id: "board", label: "Attach board",
			state(seen, channel) {
				assert.ok(Object.isFrozen(seen)); assert.equal(seen.sessionId, "chat_a");
				return channel === "content" ? { options: [{ id: "new", label: "New ink" }, { id: "area", label: "Area" }], ...(attached ? { attached: { label: "New ink" } } : {}) } : undefined;
			},
			select(_target, channel, option) { calls.push(`select:${channel}:${option}`); attached = true; f.context.refreshSubmissions(); },
			remove(_target, channel) { calls.push(`remove:${channel}`); attached = false; },
		});
		assert.throws(() => f.context.registerSubmissionAttachment({ id: "board", label: "Again", state: () => undefined, select() {}, remove() {} }), /Duplicate submission attachment/);

		// Registering sends nothing and offers nothing outside the target's channels.
		assert.deepEqual(f.manager.submissionAttachments(target, "thinking"), []);
		const [control] = f.manager.submissionAttachments(target, "content");
		assert.ok(control);
		assert.equal(control.label, "Attach board"); assert.equal(control.state.attached, undefined);
		assert.deepEqual(control.state.options.map(option => option.id), ["new", "area"]);
		control.select("new"); await tick();
		assert.equal(f.manager.submissionAttachments(target, "content")[0]!.state.attached?.label, "New ink");
		f.manager.submissionAttachments(target, "content")[0]!.remove(); await tick();
		assert.deepEqual(calls, ["select:content:new", "remove:content"]);

		unregister();
		assert.deepEqual(f.manager.submissionAttachments(target, "content"), []);
	} finally { f.restore(); }
});

test("a faulty attach control hides itself without blocking the field", async () => {
	const f = await activated();
	try {
		f.context.registerSubmissionAttachment({ id: "broken", label: "Broken", state() { throw new Error("state failed"); }, select() {}, remove() {} });
		f.context.registerSubmissionAttachment({ id: "malformed", label: "Malformed", state: () => ({ options: [{ id: "", label: "" }] }), select() {}, remove() {} });
		f.context.registerSubmissionAttachment({ id: "fine", label: "Fine", state: () => ({ options: [{ id: "one", label: "One" }] }), select() { throw new Error("select failed"); }, remove() {} });
		const controls = f.manager.submissionAttachments(target, "content");
		assert.deepEqual(controls.map(control => control.label), ["Fine"]);
		assert.doesNotThrow(() => controls[0]!.select("one"));
		await tick();
	} finally { f.restore(); }
});

test("ctx.boards reads and writes one session's board through the board route", async () => {
	const requests: { url: string; method: string; body?: unknown; keepalive?: boolean }[] = [];
	const stroke = { i: "s1", c: "ink", s: 4, p: [0, 0, 0.5, 10, 10, 0.5] };
	const saved = { version: 1, updatedAt: "2026-01-02T03:04:05.000Z", strokes: [stroke] };
	const f = await activated(async (url, init) => {
		const request = { url: String(url), method: init?.method ?? "GET", ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}), ...(init?.keepalive ? { keepalive: true } : {}) };
		requests.push(request);
		if (request.url.includes("missing")) return Response.json({ error: "Session not found" }, { status: 404 });
		if (request.url.includes("empty")) return Response.json({ board: null });
		if (request.url.includes("future")) return Response.json({ board: { ...saved, version: 2 } });
		return Response.json({ board: saved });
	});
	try {
		requests.length = 0;
		assert.deepEqual(await f.context.boards.read("chat a"), saved);
		assert.equal(await f.context.boards.read("empty"), null);
		await assert.rejects(f.context.boards.read("missing"), /Session not found/);
		await assert.rejects(f.context.boards.read("future"), /Unsupported board format version/);
		assert.deepEqual(await f.context.boards.write("chat_a", [stroke as never], { keepalive: true }), saved);
		assert.deepEqual(requests.map(request => `${request.method} ${request.url}`), [
			"GET /api/chats/chat%20a/board", "GET /api/chats/empty/board", "GET /api/chats/missing/board", "GET /api/chats/future/board", "PUT /api/chats/chat_a/board",
		]);
		assert.deepEqual(requests.at(-1)!.body, { strokes: [stroke] });
		assert.equal(requests.at(-1)!.keepalive, true);
	} finally { f.restore(); }
});

test("an input refusal is shown as the server's guidance, other failures as they are", () => {
	assert.equal(plainSendRefusal('{"error":"The selected model does not support images. Your input has been kept."}'), "The selected model does not support images. Your input has been kept.");
	assert.equal(plainSendRefusal('{"error":"No key","code":"missing-key"}'), undefined, "structured refusals keep their envelope for the refusal flow");
	assert.equal(plainSendRefusal("The send failed (500)."), undefined);
	assert.equal(plainSendRefusal('{"error":""}'), undefined);
	assert.equal(plainSendRefusal("{not json"), undefined);
});
