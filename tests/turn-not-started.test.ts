/**
 * A learner-facing subscription model call that fails before it is sent
 * (lease or token refresh failure, catalog change) used to end the turn with
 * no reply and no error. It must surface as a visible, retryable error.
 * Background calls denied before dispatch stay silent, as before.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

assert.equal(process.env.NODE_ENV, "test", "Run with NODE_ENV=test; these tests must not invoke real providers.");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-not-started-"));
process.env.LH_DATA_DIR = path.join(scratch, "data");
process.env.LH_AUTH_FILE = path.join(scratch, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");

const { piModels, piEngineForSpec } = await import("../src/agent/models.ts");
const { refreshChatGPTModels, chatGPTScopeCurrent } = await import("../src/agent/chatgpt-bridge.ts");
const { ChatGPTRequestCycle } = await import("../src/agent/chatgpt-request-cycle.ts");
const { createTeacherAgent } = await import("../src/agent/teacher-agent.ts");
const { runPiTurn, REQUEST_NOT_STARTED } = await import("../src/server/pi/ui-stream.ts");
const { newUserMessage } = await import("../src/core/native-messages.ts");

import type { Model } from "@earendil-works/pi-ai";
const model = piModels().getModel("openai", "gpt-5") as Model<"openai-responses">;
const originalSend = Object.getOwnPropertyDescriptor(process, "send");
const originalConnected = Object.getOwnPropertyDescriptor(process, "connected");
const desktopMarker = process.env.LH_DESKTOP_SERVER, desktopSecret = process.env.LH_DESKTOP_API_SECRET;
const realFetch = globalThis.fetch;
let revision = 1, authority = 1, rejectLease = false, fetches = 0;
const status = () => ({ available: true, pending: false, allowBackgroundUse: true, activeId: "scratch", accounts: [{ id: "scratch", registration: "x", email: "dummy@example.invalid", connected: true, planEnabled: true, background: false, canSignInAgain: false }], error: null });
const ipc = (message: unknown) => (process.emit as (name: string, message: unknown) => boolean)("message", message);

before(() => {
	process.env.LH_DESKTOP_SERVER = "1";
	process.env.LH_DESKTOP_API_SECRET = "d".repeat(64);
	Object.defineProperty(process, "connected", { configurable: true, value: true });
	Object.defineProperty(process, "send", { configurable: true, value: (m: { id: string; op: string }, done?: () => void) => {
		if (m.op === "lease" && rejectLease) {
			queueMicrotask(() => ipc({ channel: "lh:chatgpt", id: m.id, op: m.op, ok: false, error: "network" }));
		} else {
			const value = { epoch: 1, authorityRevision: authority, revision, ...(m.op === "lease" ? { accountId: "scratch", accessToken: "dummy-oauth" } : { status: status(), accountId: "scratch", models: [{ id: model.id, name: "Scratch" }] }) };
			queueMicrotask(() => ipc({ channel: "lh:chatgpt", id: m.id, op: m.op, ok: true, value }));
		}
		done?.();
		return true;
	} });
	globalThis.fetch = (async () => { fetches++; throw new TypeError("must not be reached"); }) as typeof fetch;
});
after(() => {
	globalThis.fetch = realFetch;
	if (originalSend) Object.defineProperty(process, "send", originalSend); else delete (process as { send?: unknown }).send;
	if (originalConnected) Object.defineProperty(process, "connected", originalConnected); else delete (process as { connected?: unknown }).connected;
	if (desktopMarker === undefined) delete process.env.LH_DESKTOP_SERVER; else process.env.LH_DESKTOP_SERVER = desktopMarker;
	if (desktopSecret === undefined) delete process.env.LH_DESKTOP_API_SECRET; else process.env.LH_DESKTOP_API_SECRET = desktopSecret;
	fs.rmSync(scratch, { recursive: true, force: true });
});

async function deniedTurn(background: boolean) {
	authority++; revision++; rejectLease = false; fetches = 0;
	await refreshChatGPTModels([model]);
	rejectLease = true;
	const messages = [newUserMessage("An answer")];
	const purpose = { background };
	const cycle = new ChatGPTRequestCycle({ initialMessages: messages, foregroundOwed: !background, purpose, scopeCurrent: chatGPTScopeCurrent, restoreAutomatic: () => {} });
	const engine = piEngineForSpec({ provider: "chatgpt", id: model.id, thinkingLevel: "medium" }, () => purpose.background, cycle);
	const agent = createTeacherAgent(undefined, { engine, messages, chatId: "scratch", tools: {}, callPurpose: purpose, requestCycle: cycle });
	let persisted: unknown[] = [];
	const finished = new Promise<void>((resolve) => {
		const handle = runPiTurn({ agent, requestCycle: cycle, onFinish: (final) => { persisted = final; resolve(); } });
		void new Response(handle.subscribe()).text().then((wire) => { wires.push(wire); });
	});
	const wires: string[] = [];
	await finished;
	await new Promise((resolve) => setTimeout(resolve, 20));
	const events = (wires[0] ?? "").split("\n\n").filter((line) => line.startsWith("data: {")).map((line) => JSON.parse(line.slice(6)) as { type: string; errorText?: string });
	return { events, persisted, messages };
}

test("a learner-facing call that fails before it is sent shows a retryable error", async () => {
	const { events, persisted, messages } = await deniedTurn(false);
	assert.equal(fetches, 0);
	assert.deepEqual(events.filter((event) => event.type === "error").map((event) => event.errorText), [REQUEST_NOT_STARTED]);
	assert.equal(events.at(-1)?.type, "agent_end");
	assert.equal(persisted.length, messages.length, "nothing is added to the lesson's history");
});

test("a background call denied before dispatch stays silent", async () => {
	const { events } = await deniedTurn(true);
	assert.equal(fetches, 0);
	assert.deepEqual(events.filter((event) => event.type === "error"), []);
});
