import assert from "node:assert/strict";
import { test } from "node:test";
import { HOST_SECRET_COOKIE, apiRequestRefusal, hostCookieAuthorized } from "../src/server/desktop-access.ts";

const SECRET = "a".repeat(64);
const ENV = { LH_ANDROID_HOST: "1", LH_HOST_API_SECRET: SECRET };
const request = (init: { method?: string; headers?: Record<string, string> } = {}) =>
	new Request("http://127.0.0.1:4100/api/chats", { method: init.method ?? "GET", headers: { host: "127.0.0.1:4100", ...init.headers } });

test("android host: API requests without the host cookie are refused", () => {
	assert.equal(apiRequestRefusal(request(), ENV), "API access requires the LearnHarness app.");
	assert.equal(apiRequestRefusal(request({ headers: { cookie: `${HOST_SECRET_COOKIE}=${"b".repeat(64)}` } }), ENV), "API access requires the LearnHarness app.");
	assert.equal(apiRequestRefusal(request({ headers: { cookie: `other=${SECRET}` } }), ENV), "API access requires the LearnHarness app.");
});

test("android host: the host cookie authorizes reads and same-origin writes", () => {
	const cookie = `theme=dark; ${HOST_SECRET_COOKIE}=${SECRET}`;
	assert.equal(apiRequestRefusal(request({ headers: { cookie } }), ENV), undefined);
	assert.equal(apiRequestRefusal(request({ method: "POST", headers: { cookie, origin: "http://127.0.0.1:4100", "sec-fetch-site": "same-origin" } }), ENV), undefined);
});

test("android host: the cookie does not lift the cross-site write refusal", () => {
	const cookie = `${HOST_SECRET_COOKIE}=${SECRET}`;
	assert.equal(
		apiRequestRefusal(request({ method: "POST", headers: { cookie, origin: "https://example.com", "sec-fetch-site": "cross-site" } }), ENV),
		"Cross-site requests to the LearnHarness API are not allowed.",
	);
});

test("android host: a missing or short secret authorizes nothing", () => {
	const headers = new Headers({ cookie: `${HOST_SECRET_COOKIE}=short` });
	assert.equal(hostCookieAuthorized(headers, { LH_ANDROID_HOST: "1", LH_HOST_API_SECRET: "short" }), false);
	assert.equal(hostCookieAuthorized(new Headers({ cookie: `${HOST_SECRET_COOKIE}=` }), { LH_ANDROID_HOST: "1" }), false);
	assert.equal(apiRequestRefusal(request({ headers: { cookie: `${HOST_SECRET_COOKIE}=short` } }), { LH_ANDROID_HOST: "1", LH_HOST_API_SECRET: "short" }), "API access requires the LearnHarness app.");
});

test("android host mode is off unless the shell sets it", () => {
	assert.equal(apiRequestRefusal(request(), {}), undefined);
});
