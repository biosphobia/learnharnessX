/**
 * Hosted mode's request policy (src/server/desktop-access.ts) and Proxy:
 * every page and API route needs the owner's session, except sign-in, a few
 * static files, the health check and the self-authenticating sync routes.
 * The other three modes behave as before.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch as unstable_doesProxyMatch } from "next/experimental/testing/server";
import { config, proxy } from "../proxy.ts";
import { apiRequestDenial, apiRequestRefusal, HOST_SECRET_COOKIE, hostedHostAllowed, hostedPublicPath, hostedRequestDenial, proxyDecision } from "../src/server/desktop-access.ts";
import { issueSession, revokeSession, SESSION_COOKIE, SESSION_MAX_AGE_SECONDS } from "../src/server/hosted-access.ts";
import { createPluginDocumentRoute } from "../src/server/plugin-transport.ts";

const scratch = mkdtempSync(path.join(os.tmpdir(), "lh-hosted-proxy-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const HOSTED: Record<string, string> = {
	LH_HOSTED_PASSWORD_HASH: "scrypt$1024$8$1$c2FsdHNhbHQ=$aGFzaGhhc2hoYXNoaGFzaA==",
	LH_AUTH_FILE: path.join(scratch, "auth.json"),
	LH_ALLOWED_HOSTS: "learn.example.com",
};
const ORIGIN = "https://learn.example.com";
const cookie = `${SESSION_COOKIE}=${issueSession(HOSTED)}`;

function request(pathname: string, init: { method?: string; headers?: Record<string, string>; origin?: string } = {}) {
	const origin = init.origin ?? ORIGIN;
	return new Request(`${origin}${pathname}`, { method: init.method ?? "GET", headers: { host: new URL(origin).host, ...init.headers } });
}

/** Awaits `run` before restoring, so async bodies keep the environment. */
async function withEnv<T>(values: Record<string, string | undefined>, run: () => T | Promise<T>): Promise<T> {
	const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
	for (const [key, value] of Object.entries(values)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	try { return await run(); }
	finally {
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

describe("hosted mode: pages", () => {
	it("sends a page read without a session to sign-in, remembering where it was going", () => {
		assert.deepEqual(proxyDecision(request("/"), HOSTED), { kind: "redirect", location: "/sign-in" });
		assert.deepEqual(proxyDecision(request("/chat/abc?tab=2"), HOSTED), { kind: "redirect", location: "/sign-in?next=%2Fchat%2Fabc%3Ftab%3D2" });
		assert.deepEqual(proxyDecision(request("/settings", { method: "HEAD" }), HOSTED), { kind: "redirect", location: "/sign-in?next=%2Fsettings" });
		assert.deepEqual(proxyDecision(request("/_next/image?url=%2Fapi%2Fchats%2Fa%2Fimages%2Fb&w=64&q=75"), HOSTED).kind, "redirect");
	});

	it("refuses a page write without a session instead of redirecting it", () => {
		assert.deepEqual(proxyDecision(request("/chat/abc", { method: "POST" }), HOSTED), { kind: "refuse", status: 401, error: "Sign in to use LearnHarness." });
	});

	it("serves pages to a signed-in browser", () => {
		assert.deepEqual(proxyDecision(request("/", { headers: { cookie } }), HOSTED), { kind: "next" });
		assert.deepEqual(proxyDecision(request("/chat/abc", { headers: { cookie: `theme=dark; ${cookie}` } }), HOSTED), { kind: "next" });
	});

	it("serves the sign-in page and the files it and the Home Screen need without a session", () => {
		for (const pathname of ["/sign-in", "/sign-in?next=%2Fchat%2Fabc", "/manifest.webmanifest", "/apple-touch-icon.png", "/icons/icon-192.png", "/fonts/cmunbx.ttf", "/_next/static/chunks/a.js", "/favicon.ico"]) {
			assert.deepEqual(proxyDecision(request(pathname), HOSTED), { kind: "next" }, pathname);
		}
		for (const pathname of ["/sign-in/extra", "/sign-in.json", "/iconsX", "/plugin-loader.js", "/worklets/a.js", "/manifest.webmanifest/x"]) {
			assert.equal(hostedPublicPath(pathname), false, pathname);
		}
	});

	it("Proxy turns the decisions into a same-origin redirect, a 401 or a pass", async () => {
		await withEnv({ ...HOSTED, LH_DESKTOP_SERVER: undefined, LH_DESKTOP_API_SECRET: undefined, LH_ANDROID_HOST: undefined }, () => {
			const redirect = proxy(new NextRequest(`${ORIGIN}/chat/abc`, { headers: { host: "learn.example.com" } }));
			assert.equal(redirect.status, 307);
			const location = new URL(redirect.headers.get("location")!);
			assert.equal(location.origin, ORIGIN);
			assert.equal(`${location.pathname}${location.search}`, "/sign-in?next=%2Fchat%2Fabc");
			assert.equal(redirect.headers.get("cache-control"), "no-store");
			const page = proxy(new NextRequest(`${ORIGIN}/chat/abc`, { headers: { host: "learn.example.com", cookie } }));
			assert.equal(page.headers.get("x-middleware-next"), "1");
		});
	});
});

describe("hosted mode: API", () => {
	it("answers 401 JSON without a session, on every method and on the SSE routes", async () => {
		for (const [pathname, method] of [["/api/chats", "GET"], ["/api/chats", "POST"], ["/api/events", "GET"], ["/api/chats/abc/stream", "GET"], ["/api/keys/OPENAI_API_KEY", "PUT"], ["/api/attachments?name=a.txt", "POST"], ["/api", "GET"]] as const) {
			assert.deepEqual(proxyDecision(request(pathname, { method }), HOSTED), { kind: "refuse", status: 401, error: "Sign in to use LearnHarness." }, `${method} ${pathname}`);
		}
		await withEnv({ ...HOSTED, LH_DESKTOP_SERVER: undefined, LH_DESKTOP_API_SECRET: undefined, LH_ANDROID_HOST: undefined }, async () => {
			const response = proxy(new NextRequest(`${ORIGIN}/api/events`, { headers: { host: "learn.example.com" } }));
			assert.equal(response.status, 401);
			assert.match(response.headers.get("content-type") ?? "", /application\/json/);
			assert.deepEqual(await response.json(), { error: "Sign in to use LearnHarness." });
		});
	});

	it("accepts a valid session and rejects a forged, expired or signed-out one", () => {
		assert.deepEqual(proxyDecision(request("/api/chats", { headers: { cookie } }), HOSTED), { kind: "next" });
		assert.deepEqual(proxyDecision(request("/api/events", { headers: { cookie } }), HOSTED), { kind: "next" });
		assert.equal(apiRequestDenial(request("/api/chats", { headers: { cookie: `${cookie}x` } }), HOSTED)?.status, 401);
		assert.equal(apiRequestDenial(request("/api/chats", { headers: { cookie: `${HOST_SECRET_COOKIE}=${"a".repeat(64)}` } }), HOSTED)?.status, 401);
		assert.equal(hostedRequestDenial(request("/api/chats", { headers: { cookie } }), HOSTED, Date.now() + (SESSION_MAX_AGE_SECONDS + 1) * 1000)?.status, 401);
		const other = issueSession(HOSTED);
		revokeSession(other, HOSTED);
		assert.equal(apiRequestDenial(request("/api/chats", { headers: { cookie: `${SESSION_COOKIE}=${other}` } }), HOSTED)?.status, 401);
		assert.deepEqual(proxyDecision(request("/api/chats", { headers: { cookie } }), HOSTED), { kind: "next" }, "signing one browser out leaves the other signed in");
	});

	it("keeps the same-origin write check for a signed-in browser", () => {
		const write = (headers: Record<string, string>, origin?: string) => proxyDecision(request("/api/chats", { method: "POST", headers: { cookie, ...headers }, origin }), HOSTED);
		assert.deepEqual(write({ origin: ORIGIN, "sec-fetch-site": "same-origin" }), { kind: "next" });
		assert.deepEqual(write({}), { kind: "next" }, "header-less clients such as curl");
		for (const headers of [{ origin: "https://evil.example", "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { origin: "null" }, { origin: "https://learn.example.com:8443" }, { origin: "http://learn.example.com" }] as Record<string, string>[]) {
			assert.deepEqual(write(headers), { kind: "refuse", status: 403, error: "Cross-site requests to the LearnHarness API are not allowed." }, JSON.stringify(headers));
		}
		// Behind the platform's TLS proxy the server sees http; the browser's Origin is https.
		assert.deepEqual(write({ origin: ORIGIN, "sec-fetch-site": "same-origin" }, "http://learn.example.com"), { kind: "next" });
		assert.equal(write({ origin: "https://evil.example" }, "http://learn.example.com").kind, "refuse");
	});

	it("lets the sign-in and sign-out API through without a session, still same-origin only", () => {
		for (const pathname of ["/api/auth/sign-in", "/api/auth/sign-out"]) {
			assert.deepEqual(proxyDecision(request(pathname, { method: "POST", headers: { origin: ORIGIN, "sec-fetch-site": "same-origin" } }), HOSTED), { kind: "next" }, pathname);
			assert.deepEqual(proxyDecision(request(pathname, { method: "POST", headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" } }), HOSTED).kind, "refuse", pathname);
		}
		assert.equal(apiRequestDenial(request("/api/auth/session"), HOSTED)?.status, 401);
	});

	it("passes /api/sync/** untouched apart from the Host check: those routes check a device token themselves", () => {
		for (const [pathname, method] of [["/api/sync", "GET"], ["/api/sync/pull", "GET"], ["/api/sync/push", "POST"], ["/api/sync/devices/abc", "DELETE"]] as const) {
			assert.deepEqual(proxyDecision(request(pathname, { method, headers: { authorization: "Bearer device-token" } }), HOSTED), { kind: "next" }, pathname);
		}
		assert.deepEqual(proxyDecision(request("/api/sync/push", { method: "POST", headers: { origin: "https://elsewhere.example", "sec-fetch-site": "cross-site" } }), HOSTED), { kind: "next" });
		assert.equal(proxyDecision(request("/api/sync/pull", { origin: "https://rebind.attacker.example" }), HOSTED).kind, "refuse");
		assert.equal(apiRequestDenial(request("/api/synchronize"), HOSTED)?.status, 401);
		assert.equal(apiRequestDenial(request("/api/sync-other/x"), HOSTED)?.status, 401);
	});

	it("answers the health check without a session or an allowed host, reads only", () => {
		assert.deepEqual(proxyDecision(request("/api/health", { origin: "http://10.0.0.7:10000" }), HOSTED), { kind: "next" });
		assert.deepEqual(proxyDecision(request("/api/health", { origin: "http://internal-name:10000" }), HOSTED), { kind: "next" });
		assert.equal(proxyDecision(request("/api/health", { method: "POST" }), HOSTED).kind, "refuse");
		assert.equal(apiRequestDenial(request("/api/health/extra"), HOSTED)?.status, 401);
	});

	it("the streamed document route, which Proxy skips, applies the same policy itself", async () => {
		await withEnv({ ...HOSTED, LH_DESKTOP_SERVER: undefined, LH_DESKTOP_API_SECRET: undefined, LH_ANDROID_HOST: undefined }, async () => {
			let converted = 0;
			const route = createPluginDocumentRoute({ convertDocument: async () => { converted++; return Response.json({ ok: true }); } });
			const context = { params: Promise.resolve({ id: "document-one" }) };
			const url = `${ORIGIN}/api/plugins/document-one/documents/markdown`;
			const refused = await route.POST(new Request(url, { method: "POST", headers: { host: "learn.example.com" }, body: "x" }), context);
			assert.equal(refused.status, 401);
			assert.equal(converted, 0);
			const allowed = await route.POST(new Request(url, { method: "POST", headers: { host: "learn.example.com", cookie }, body: "x" }), context);
			assert.equal(allowed.status, 200);
			assert.equal(converted, 1);
		});
	});
});

describe("hosted mode: host names", () => {
	it("needs the deployment's name in LH_ALLOWED_HOSTS, or Render's own name", () => {
		assert.equal(proxyDecision(request("/", { origin: "https://other.example.com", headers: { cookie } }), HOSTED).kind, "refuse");
		assert.equal(apiRequestDenial(request("/api/chats", { origin: "https://other.example.com", headers: { cookie } }), HOSTED)?.status, 403);
		assert.equal(proxyDecision(request("/sign-in", { origin: "https://other.example.com" }), HOSTED).kind, "refuse", "the sign-in page too");

		assert.equal(hostedHostAllowed("learnharness-abcd.onrender.com", {}), false);
		const render = { RENDER_EXTERNAL_HOSTNAME: "LearnHarness-abcd.onrender.com" };
		assert.equal(hostedHostAllowed("learnharness-abcd.onrender.com", render), true);
		assert.equal(hostedHostAllowed("learnharness-abcd.onrender.com:443", render), true);
		assert.equal(hostedHostAllowed("evil.onrender.com", render), false);
		assert.equal(hostedHostAllowed("x.learnharness-abcd.onrender.com", render), false);
		assert.equal(hostedHostAllowed(null, render), false);
		assert.equal(hostedHostAllowed("localhost:3000", {}), true);
	});
});

describe("the other modes are unchanged", () => {
	const secret = "a".repeat(64);
	const local = (pathname: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
		new Request(`http://localhost:3000${pathname}`, { method: init.method ?? "GET", headers: { host: "localhost:3000", ...init.headers } });

	it("pages always pass and are never redirected", () => {
		for (const env of [{}, { LH_DESKTOP_SERVER: "1", LH_DESKTOP_API_SECRET: secret }, { LH_ANDROID_HOST: "1", LH_HOST_API_SECRET: secret }]) {
			for (const pathname of ["/", "/chat/abc", "/settings", "/sign-in"]) {
				assert.deepEqual(proxyDecision(local(pathname), env), { kind: "next" }, `${JSON.stringify(env)} ${pathname}`);
				assert.deepEqual(proxyDecision(new Request(`http://rebind.attacker.example${pathname}`), env), { kind: "next" });
			}
		}
	});

	it("browser-only: host and cross-site checks, 403, no session involved", () => {
		assert.deepEqual(proxyDecision(local("/api/chats"), {}), { kind: "next" });
		assert.deepEqual(proxyDecision(local("/api/sync/push", { method: "POST", headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" } }), {}),
			{ kind: "refuse", status: 403, error: "Cross-site requests to the LearnHarness API are not allowed." });
		assert.equal(apiRequestDenial(new Request("http://rebind.attacker.example/api/health"), {})?.status, 403);
		assert.equal(apiRequestRefusal(local("/api/chats", { method: "POST", headers: { origin: "https://localhost:3000" } }), {}), "Cross-site requests to the LearnHarness API are not allowed.", "the https allowance is hosted-only");
		assert.equal(hostedHostAllowed("learnharness-abcd.onrender.com", { RENDER_EXTERNAL_HOSTNAME: "learnharness-abcd.onrender.com" }), true);
		assert.equal(apiRequestDenial(new Request("http://learnharness-abcd.onrender.com/api/chats"), { RENDER_EXTERNAL_HOSTNAME: "learnharness-abcd.onrender.com" })?.status, 403, "Render's name is accepted in hosted mode only");
	});

	it("desktop: the per-launch header, 403 without it", () => {
		const env = { LH_DESKTOP_SERVER: "1", LH_DESKTOP_API_SECRET: secret };
		assert.deepEqual(proxyDecision(local("/api/chats"), env), { kind: "refuse", status: 403, error: "Desktop API access requires the trusted LearnHarness window." });
		assert.deepEqual(proxyDecision(local("/api/health"), env).kind, "refuse");
		assert.deepEqual(proxyDecision(local("/api/chats", { headers: { "x-learnharness-desktop": secret } }), env), { kind: "next" });
		assert.equal(apiRequestDenial(local("/api/chats", { headers: { cookie } }), env)?.status, 403, "an owner session means nothing here");
	});

	it("android: the host cookie, 403 without it", () => {
		const env = { LH_ANDROID_HOST: "1", LH_HOST_API_SECRET: secret };
		assert.deepEqual(proxyDecision(local("/api/chats"), env), { kind: "refuse", status: 403, error: "API access requires the LearnHarness app." });
		assert.deepEqual(proxyDecision(local("/api/chats", { headers: { cookie: `${HOST_SECRET_COOKIE}=${secret}` } }), env), { kind: "next" });
	});
});

describe("Proxy matcher", () => {
	const matches = (pathname: string) => unstable_doesProxyMatch({ config, nextConfig: {}, url: `http://localhost${pathname}` });

	it("covers pages as well as the API, for hosted mode", () => {
		for (const pathname of ["/", "/chat/abc", "/chat/new", "/settings", "/plugins/a/b", "/sign-in", "/manifest.webmanifest", "/icons/icon-192.png", "/_next/image?url=%2Fx&w=64&q=75", "/api", "/api/chats", "/api/auth/sign-in", "/api/sync/push", "/apix"]) {
			assert.equal(matches(pathname), true, pathname);
		}
	});

	it("skips only build output and the one streamed document route", () => {
		for (const pathname of ["/_next/static/chunks/main.js", "/_next/static/media/font.woff2", "/api/plugins/document-one/documents/markdown", "/api/plugins/document-one/documents/markdown/"]) {
			assert.equal(matches(pathname), false, pathname);
		}
	});
});
