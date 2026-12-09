/** The empty-reply recorder and the diagnostics text built from it. */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-empty-replies-"));
process.env.LH_DATA_DIR = path.join(scratch, "data");
process.env.LH_AUTH_FILE = path.join(scratch, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");

const { EmptyReplyCapture, emptyRepliesFile, readEmptyReplies, summarizeRequest } = await import("../src/agent/empty-replies.ts");
const { diagnosticsText } = await import("../src/server/diagnostics.ts");

after(() => fs.rmSync(scratch, { recursive: true, force: true }));

const info = { chatId: "chat_x", agent: "teacher", provider: "chatgpt", model: "m", attempt: 1, stopReason: "stop", content: ["thinking"] };

test("a request is summarised: every item's shape, only the newest in full", () => {
	const input = Array.from({ length: 10 }, (_, i) => ({ type: "message", role: i % 2 ? "assistant" : "user", content: `text ${i}` }));
	const summary = summarizeRequest({ model: "m", instructions: "x".repeat(5000), input, tools: [{ type: "function", name: "quiz" }] }) as Record<string, any>;
	assert.equal(summary.model, "m");
	assert.deepEqual(summary.instructions, { chars: 5002 });
	assert.equal(summary.input.count, 10);
	assert.equal(summary.input.shape.length, 10);
	assert.deepEqual(summary.input.shape[0].slice(0, 2), ["message", "user"]);
	assert.deepEqual(summary.input.tail.map((item: { content: string }) => item.content), ["text 6", "text 7", "text 8", "text 9"]);
	assert.deepEqual(summary.tools, ["quiz"]);
});

test("kept records hold the raw events, and only the newest 20 survive", () => {
	for (let i = 0; i < 23; i++) {
		const capture = new EmptyReplyCapture();
		capture.request({ input: [{ type: "message", role: "user", content: `q${i}` }] });
		capture.event({ type: "response.created", n: i });
		capture.event({ type: "response.completed", response: { status: "completed", output: [] } });
		capture.keep({ ...info, attempt: i });
	}
	const lines = readEmptyReplies().trim().split("\n").map((line) => JSON.parse(line));
	assert.equal(lines.length, 20);
	assert.equal(lines[0].info.attempt, 3);
	assert.equal(lines.at(-1).info.attempt, 22);
	assert.deepEqual(lines.at(-1).events.map((event: { type: string }) => event.type), ["response.created", "response.completed"]);
	assert.equal(lines.at(-1).request.input.tail[0].content, "q22");
});

test("a runaway stream is bounded and a broken event never throws", () => {
	const capture = new EmptyReplyCapture();
	const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
	capture.event(cyclic);
	for (let i = 0; i < 40; i++) capture.event({ type: "delta", text: "x".repeat(20_000) });
	capture.keep(info);
	const last = JSON.parse(readEmptyReplies().trim().split("\n").at(-1)!);
	assert.ok(last.droppedEvents > 0);
	assert.ok(fs.statSync(emptyRepliesFile.current).size < 20 * 700 * 1024);
});

test("the diagnostics text carries the records and, on Android, the server log", () => {
	fs.mkdirSync(path.join(scratch, "logs"));
	fs.writeFileSync(path.join(scratch, "logs", "server.log"), "line one\nserver said hello\n");
	const android = diagnosticsText({ LH_ANDROID_HOST: "1" } as unknown as NodeJS.ProcessEnv);
	assert.match(android, /^LearnHarness \d+\.\d+\.\d+ · android · /);
	assert.match(android, /"chatId":"chat_x"/);
	assert.match(android, /server said hello/);
	const browser = diagnosticsText({} as unknown as NodeJS.ProcessEnv);
	assert.match(browser, / · browser · /);
	assert.match(browser, /\(not available on this host\)/);
});
