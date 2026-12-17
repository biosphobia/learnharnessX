import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { rootCertificates } from "node:tls";
import { normalizeContext } from "@earendil-works/pi-ai";
import { streamSimple } from "@earendil-works/pi-ai/api/openai-responses";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { androidResponses } from "../src/agent/android-responses.ts";

const endpoint = "https://api.openai.com/v1/responses";
const init = { method: "POST", body: "{}", headers: { Authorization: "Bearer fixture" } };

// Inspect TLS options before routing the real Node request/response streams
// exclusively to a disposable local server. No external DNS or credentials.
async function fixture(t: TestContext, handle: http.RequestListener) {
	const server = http.createServer(handle);
	await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
	t.after(() => { server.closeAllConnections(); server.close(); });
	const calls: http.ClientRequest[] = [];
	t.mock.method(https, "request", (url: string, options: https.RequestOptions, receive: (res: http.IncomingMessage) => void) => {
		assert.equal(url, endpoint);
		assert.equal(options.method, "POST");
		assert.equal(options.agent, false);
		assert.equal(options.rejectUnauthorized, true);
		assert.deepEqual(options.ca, rootCertificates);
		assert.ok(options.timeout);
		const req = http.request({
			...options, hostname: "127.0.0.1", port: (server.address() as AddressInfo).port,
		}, receive);
		calls.push(req);
		return req;
	});
	return calls;
}

test("six notebook images arrive in order with UTF-8 byte length and the response streams before EOF", async t => {
	const body = JSON.stringify({ input: ["説明", ...Array.from({ length: 6 }, (_, i) => ({
		type: "input_image", image_url: "data:image/jpeg;base64," + String(i).repeat(900_000),
	}))] });
	let received = "";
	let upstream!: http.ServerResponse;
	const calls = await fixture(t, (req, res) => {
		assert.equal(req.headers.authorization, "Bearer fixture");
		assert.equal(req.headers["accept-encoding"], "identity");
		assert.equal(req.headers["content-length"], String(Buffer.byteLength(body)));
		req.setEncoding("utf8");
		req.on("data", chunk => { received += chunk; });
		req.on("end", () => {
			upstream = res;
			res.writeHead(200, { "content-type": "text/event-stream" });
			res.write("data: first\n\n");
		});
	});
	const response = await androidResponses(endpoint, { ...init, body });
	assert.equal(response.headers.get("content-type"), "text/event-stream");
	assert.equal(received, body);
	const reader = response.body!.getReader();
	assert.equal(new TextDecoder().decode((await reader.read()).value), "data: first\n\n");
	upstream.end("data: last\n\n");
	assert.equal(new TextDecoder().decode((await reader.read()).value), "data: last\n\n");
	assert.equal((await reader.read()).done, true);
	assert.equal(calls.length, 1);
});

test("the pinned Responses SDK can stream a six-photo Astra reply through Android HTTPS", async t => {
	t.mock.method(globalThis, "fetch", async () => { throw Error("unexpected global fetch"); });
	const images = Array.from({ length: 6 }, (_, i) => ({
		type: "image" as const, mimeType: "image/jpeg", data: Buffer.from("page" + i).toString("base64"),
	}));
	const calls = await fixture(t, (req, res) => {
		assert.equal(req.headers.authorization, "Bearer fixture");
		let body = "";
		req.setEncoding("utf8");
		req.on("data", chunk => { body += chunk; });
		req.on("end", () => {
			const payload = JSON.parse(body);
			assert.equal(payload.model, "gpt-6.3-astra");
			assert.equal(payload.reasoning.effort, "high");
			assert.deepEqual(payload.input.at(-1).content.map((p: {image_url: string}) => p.image_url),
				images.map(i => "data:image/jpeg;base64," + i.data));
			const item = { id: "msg_fixture", type: "message", content: [{ type: "output_text", text: "確認しました" }] };
			res.writeHead(200, { "content-type": "text/event-stream" });
			res.write("data: " + JSON.stringify({ type: "response.output_item.done", output_index: 0, item }) + "\n\n");
			res.end("data: " + JSON.stringify({ type: "response.completed", response: { status: "completed", output: [item] } }) + "\n\n");
		});
	});
	const astra = getBuiltinModels("openai").find(m => m.id === "gpt-6.2-astra")!;
	const message = await streamSimple({ ...astra, api: "openai-responses", id: "gpt-6.3-astra" },
		normalizeContext({ messages: [{ role: "user", content: images, timestamp: 1 }] }),
		{ fetch: androidResponses, apiKey: "fixture", reasoning: "high", maxRetries: 0 }).result();
	assert.equal(calls.length, 1);
	assert.equal(message.stopReason, "stop");
	assert.equal(message.content.find(c => c.type === "text")?.text, "確認しました");
});

test("only the pinned POST is sent, even on a redirect", async t => {
	const calls = await fixture(t, (_, res) => res.writeHead(307, { location: "https://invalid.test/" }).end());
	for (const url of ["https://invalid.test/", endpoint + "?q=1", endpoint + "/more", "https://user@api.openai.com/v1/responses"]) {
		await assert.rejects(androidResponses(url, init), /Invalid/);
	}
	await assert.rejects(androidResponses(endpoint, { ...init, method: "GET" }), /Invalid/);
	await assert.rejects(androidResponses(endpoint, { ...init, signal: AbortSignal.abort() }), { name: "AbortError" });
	assert.equal(calls.length, 0);
	await assert.rejects(androidResponses(endpoint, init), /redirect/);
	assert.equal(calls.length, 1);
});

test("an HTTP refusal reaches the SDK intact without a retry", async t => {
	const calls = await fixture(t, (_, res) => res.writeHead(429, { "retry-after": "50" }).end('{"error":"quota"}'));
	const response = await androidResponses(endpoint, init);
	assert.equal(response.status, 429);
	assert.equal(response.headers.get("retry-after"), "50");
	assert.deepEqual(await response.json(), { error: "quota" });
	assert.equal(calls.length, 1);
});

test("socket timeout before headers destroys the request", async t => {
	const calls = await fixture(t, () => {});
	const pending = androidResponses(endpoint, init);
	calls[0]!.emit("timeout");
	await assert.rejects(pending, { code: "ETIMEDOUT" });
	assert.equal(calls[0]!.destroyed, true);
});

for (const cause of ["abort", "timeout", "disconnect"]) {
	test(`a mid-stream ${cause} interrupts the reader`, async t => {
		let upstream!: http.ServerResponse;
		const calls = await fixture(t, (_, res) => { upstream = res; res.write("data: partial\n\n"); });
		const controller = new AbortController();
		const response = await androidResponses(endpoint, { ...init, signal: controller.signal });
		const reader = response.body!.getReader();
		assert.equal((await reader.read()).done, false);
		if (cause === "abort") controller.abort();
		else if (cause === "timeout") calls[0]!.emit("timeout");
		else upstream.destroy();
		if (cause === "timeout") await assert.rejects(reader.read(), { code: "ETIMEDOUT" });
		else await assert.rejects(reader.read());
		assert.equal(calls.length, 1);
	});
}
