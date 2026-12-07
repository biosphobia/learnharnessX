import assert from "node:assert/strict";
import { test } from "node:test";
import { hostBridgeTarget, parseHostDemoResult, runDemoOnHost } from "../src/agent/subagents/headless.ts";

const ENV = { LH_ANDROID_HOST: "1", LH_HOST_BRIDGE_URL: "http://127.0.0.1:45001/", LH_HOST_BRIDGE_SECRET: "s".repeat(64) };

test("the host bridge is used only in Android host mode with a loopback URL and a secret", () => {
	assert.deepEqual(hostBridgeTarget(ENV), { url: "http://127.0.0.1:45001", secret: ENV.LH_HOST_BRIDGE_SECRET });
	assert.equal(hostBridgeTarget({ ...ENV, LH_ANDROID_HOST: undefined }), null);
	assert.equal(hostBridgeTarget({ ...ENV, LH_HOST_BRIDGE_SECRET: undefined }), null);
	assert.equal(hostBridgeTarget({ ...ENV, LH_HOST_BRIDGE_URL: "http://example.com:45001" }), null);
	assert.equal(hostBridgeTarget({ ...ENV, LH_HOST_BRIDGE_URL: "https://127.0.0.1:45001" }), null);
	assert.equal(hostBridgeTarget({ ...ENV, LH_HOST_BRIDGE_URL: "not a url" }), null);
});

test("a host reply is rebuilt from checked fields and `ok` is derived, never trusted", () => {
	assert.deepEqual(parseHostDemoResult({ consoleErrors: [], pageErrors: [], failedRequests: [] }), { consoleErrors: [], pageErrors: [], failedRequests: [], ok: true });
	assert.deepEqual(
		parseHostDemoResult({ consoleErrors: ["boom", 3], pageErrors: "nope", failedRequests: ["https://cdn.example/x.js (net::ERR_FAILED)"], ok: true, probeResult: { n: 2 } }),
		{ consoleErrors: ["boom"], pageErrors: [], failedRequests: ["https://cdn.example/x.js (net::ERR_FAILED)"], probeResult: { n: 2 }, ok: false },
	);
	assert.throws(() => parseHostDemoResult(null), /malformed reply/);
	assert.throws(() => parseHostDemoResult({ error: "could not create a WebView" }), /could not create a WebView/);
});

test("runDemoOnHost posts the demo with the bridge secret and returns the parsed result", async () => {
	const seen: { url: string; headers: Record<string, string>; body: unknown }[] = [];
	const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
		seen.push({ url: String(url), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) });
		return new Response(JSON.stringify({ consoleErrors: [], pageErrors: ["ReferenceError: x is not defined"], failedRequests: [], probeResult: 4 }), { status: 200 });
	}) as typeof fetch;
	const result = await runDemoOnHost({ url: "http://127.0.0.1:45001", secret: "k" }, "<p>hi</p>", { probe: "2+2", settleMs: 10 }, fakeFetch);
	assert.equal(seen[0]!.url, "http://127.0.0.1:45001/demo");
	assert.equal(seen[0]!.headers["x-lh-host-bridge"], "k");
	assert.deepEqual(seen[0]!.body, { html: "<p>hi</p>", settleMs: 10, probe: "2+2" });
	assert.deepEqual(result, { consoleErrors: [], pageErrors: ["ReferenceError: x is not defined"], failedRequests: [], probeResult: 4, ok: false });
});

test("a refused bridge request is an error, not an empty passing result", async () => {
	const forbidden = (async () => new Response("{}", { status: 403 })) as unknown as typeof fetch;
	await assert.rejects(runDemoOnHost({ url: "http://127.0.0.1:45001", secret: "wrong" }, "<p>hi</p>", {}, forbidden), /HTTP 403/);
});
