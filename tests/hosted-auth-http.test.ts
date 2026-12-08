/**
 * Hosted mode's sign-in page and sign-in/sign-out API
 * (src/server/hosted-auth-http.ts), driven as plain Request → Response.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { signInPageResponse, signInResponse, signOutResponse } from "../src/server/hosted-auth-http.ts";
import { createSignInThrottle, hashOwnerPassword, SESSION_COOKIE, sessionValid, THROTTLE } from "../src/server/hosted-access.ts";
import { apiRequestDenial } from "../src/server/desktop-access.ts";

const scratch = mkdtempSync(path.join(os.tmpdir(), "lh-hosted-http-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const PASSWORD = "a long owner password";
const ORIGIN = "https://learn.example.com";
let env: Record<string, string>;
before(async () => {
	env = {
		LH_HOSTED_PASSWORD_HASH: await hashOwnerPassword(PASSWORD, { N: 1024, r: 8, p: 1 }),
		LH_AUTH_FILE: path.join(scratch, "auth.json"),
		LH_ALLOWED_HOSTS: "learn.example.com",
	};
});

const form = (fields: Record<string, string>, headers: Record<string, string> = {}) => new Request(`${ORIGIN}/api/auth/sign-in`, {
	method: "POST",
	headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
	body: new URLSearchParams(fields).toString(),
});
const json = (body: unknown, headers: Record<string, string> = {}) => new Request(`${ORIGIN}/api/auth/sign-in`, {
	method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
});
/** The session value a response set, or "" when it cleared the cookie. */
function sessionOf(response: Response): string | undefined {
	const header = response.headers.get("set-cookie");
	return header?.startsWith(`${SESSION_COOKIE}=`) ? header.slice(SESSION_COOKIE.length + 1).split(";")[0] : undefined;
}

describe("sign-in page", () => {
	it("is one script-free form with the password field and the return path", async () => {
		const response = signInPageResponse(new Request(`${ORIGIN}/sign-in?next=%2Fchat%2Fabc`), env);
		assert.equal(response.status, 200);
		assert.match(response.headers.get("content-type") ?? "", /text\/html/);
		assert.equal(response.headers.get("cache-control"), "no-store");
		assert.match(response.headers.get("content-security-policy") ?? "", /default-src 'none'.*form-action 'self'.*frame-ancestors 'none'/);
		assert.equal(response.headers.get("referrer-policy"), "same-origin", "no-referrer would make the browser post the form with Origin: null");
		const html = await response.text();
		assert.match(html, /<form method="post" action="\/api\/auth\/sign-in">/);
		assert.match(html, /<input id="password" type="password" name="password" autocomplete="current-password"/);
		assert.match(html, /<input type="hidden" name="next" value="\/chat\/abc">/);
		assert.match(html, /name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/);
		assert.equal((html.match(/type="password"/g) ?? []).length, 1);
		assert.equal(/<script/i.test(html), false);
		assert.equal(/role="alert"/.test(html), false);
	});

	it("shows why the last attempt failed and never reflects the query into the page", async () => {
		assert.match(await signInPageResponse(new Request(`${ORIGIN}/sign-in?error=invalid`), env).text(), /role="alert">That password is not correct\./);
		assert.match(await signInPageResponse(new Request(`${ORIGIN}/sign-in?error=wait`), env).text(), /role="alert">Too many attempts/);
		const hostile = await signInPageResponse(new Request(`${ORIGIN}/sign-in?error=%3Cscript%3E&next=%22%3E%3Cscript%3Ealert(1)%3C/script%3E`), env).text();
		assert.equal(/<script/i.test(hostile), false);
		assert.match(hostile, /name="next" value="\/">/);
		const offsite = await signInPageResponse(new Request(`${ORIGIN}/sign-in?next=//evil.example`), env).text();
		assert.match(offsite, /name="next" value="\/">/);
	});

	it("says so when the configured hash can never match", async () => {
		const html = await signInPageResponse(new Request(`${ORIGIN}/sign-in`), { ...env, LH_HOSTED_PASSWORD_HASH: "not-a-hash" }).text();
		assert.match(html, /role="alert">Sign-in is not available/);
	});

	it("sends an already signed-in browser on, and does not exist outside hosted mode", async () => {
		const signedIn = await signInResponse(json({ password: PASSWORD }), env, createSignInThrottle());
		const response = signInPageResponse(new Request(`${ORIGIN}/sign-in?next=%2Fsettings`, { headers: { cookie: `${SESSION_COOKIE}=${sessionOf(signedIn)}` } }), env);
		assert.equal(response.status, 303);
		assert.equal(response.headers.get("location"), "/settings");
		assert.equal(signInPageResponse(new Request(`${ORIGIN}/sign-in`), {}).status, 404);
		assert.equal((await signInResponse(json({ password: PASSWORD }), {}, createSignInThrottle())).status, 404);
		assert.equal(signOutResponse(new Request(`${ORIGIN}/api/auth/sign-out`, { method: "POST" }), {}).status, 404);
	});
});

describe("sign-in API", () => {
	it("form post: the right password sets the session cookie and returns to where the owner was going", async () => {
		const response = await signInResponse(form({ password: PASSWORD, next: "/chat/abc" }), env, createSignInThrottle());
		assert.equal(response.status, 303);
		assert.equal(response.headers.get("location"), "/chat/abc");
		const cookie = response.headers.get("set-cookie") ?? "";
		assert.match(cookie, /^lh_session=v1\.[\w-]+\.\d+\.[\w-]+; Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
		assert.equal(sessionValid(sessionOf(response), env), true);
		assert.equal(apiRequestDenial(new Request(`${ORIGIN}/api/chats`, { headers: { host: "learn.example.com", cookie: `${SESSION_COOKIE}=${sessionOf(response)}` } }), env), undefined);
	});

	it("form post: a wrong password goes back to the page with no cookie", async () => {
		const response = await signInResponse(form({ password: "wrong", next: "/chat/abc" }), env, createSignInThrottle());
		assert.equal(response.status, 303);
		assert.equal(response.headers.get("location"), "/sign-in?error=invalid&next=%2Fchat%2Fabc");
		assert.equal(response.headers.get("set-cookie"), null);
	});

	it("never redirects off the site", async () => {
		for (const next of ["//evil.example", "https://evil.example", "/\\evil.example", "/api/chats"]) {
			const response = await signInResponse(form({ password: PASSWORD, next }), env, createSignInThrottle());
			assert.equal(response.headers.get("location"), "/", next);
		}
	});

	it("JSON post: 200 with the cookie, or 401 without one", async () => {
		const ok = await signInResponse(json({ password: PASSWORD }), env, createSignInThrottle());
		assert.equal(ok.status, 200);
		assert.deepEqual(await ok.json(), { ok: true, next: "/" });
		assert.equal(sessionValid(sessionOf(ok), env), true);
		const wrong = await signInResponse(json({ password: "wrong" }), env, createSignInThrottle());
		assert.equal(wrong.status, 401);
		assert.equal(wrong.headers.get("set-cookie"), null);
		assert.deepEqual(await wrong.json(), { error: "That password is not correct." });
	});

	it("refuses bodies that are not a small password form or JSON object", async () => {
		const throttle = createSignInThrottle();
		assert.equal((await signInResponse(new Request(`${ORIGIN}/api/auth/sign-in`, { method: "POST", headers: { "content-type": "application/json" }, body: "{" }), env, throttle)).status, 400);
		assert.equal((await signInResponse(new Request(`${ORIGIN}/api/auth/sign-in`, { method: "POST", headers: { "content-type": "text/plain" }, body: `password=${PASSWORD}` }), env, throttle)).status, 400);
		assert.equal((await signInResponse(form({ password: "x".repeat(20_000) }), env, throttle)).status, 400);
		assert.equal((await signInResponse(new Request(`${ORIGIN}/api/auth/sign-in`, { method: "POST" }), env, throttle)).status, 400);
	});

	it("throttles wrong attempts per address without checking the password, then lets the owner in again", async () => {
		let time = 5_000_000;
		const throttle = createSignInThrottle(() => time);
		const from = { "x-forwarded-for": "198.51.100.9" };
		for (let i = 0; i < THROTTLE.addressFree; i++) assert.equal((await signInResponse(json({ password: "wrong" }, from), env, throttle)).status, 401);
		const blocked = await signInResponse(json({ password: PASSWORD }, from), env, throttle);
		assert.equal(blocked.status, 429, "even the right password waits");
		assert.equal(blocked.headers.get("retry-after"), "1");
		assert.equal(blocked.headers.get("set-cookie"), null);
		const blockedForm = await signInResponse(form({ password: PASSWORD }, from), env, throttle);
		assert.equal(blockedForm.headers.get("location"), "/sign-in?error=wait");
		assert.equal((await signInResponse(json({ password: PASSWORD }, { "x-forwarded-for": "203.0.113.5" }), env, throttle)).status, 200, "another address is not blocked");
		assert.equal((await signInResponse(json({ password: PASSWORD }, { "x-forwarded-for": "198.51.100.9, 203.0.113.6" }), env, throttle)).status, 200, "only the proxy's own entry counts");
		assert.equal((await signInResponse(json({ password: PASSWORD }, { "x-forwarded-for": "203.0.113.6, 198.51.100.9" }), env, throttle)).status, 429, "a made-up first entry does not escape the block");
		time += 1000;
		assert.equal((await signInResponse(json({ password: PASSWORD }, from), env, throttle)).status, 200);
	});

	it("simultaneous wrong guesses are checked one at a time and meet the backoff", async () => {
		const throttle = createSignInThrottle();
		const from = { "x-forwarded-for": "198.51.100.77" };
		const responses = await Promise.all(Array.from({ length: THROTTLE.addressFree + 3 }, () => signInResponse(json({ password: "wrong" }, from), env, throttle)));
		const statuses = responses.map((response) => response.status).sort();
		assert.deepEqual(statuses, [...Array(THROTTLE.addressFree).fill(401), 429, 429, 429]);
	});
});

describe("sign-out", () => {
	it("ends that session on the server, clears the cookie, and leaves other browsers signed in", async () => {
		const ipad = sessionOf(await signInResponse(json({ password: PASSWORD }), env, createSignInThrottle()))!;
		const mac = sessionOf(await signInResponse(json({ password: PASSWORD }), env, createSignInThrottle()))!;
		const response = signOutResponse(new Request(`${ORIGIN}/api/auth/sign-out`, { method: "POST", headers: { cookie: `${SESSION_COOKIE}=${ipad}` } }), env);
		assert.equal(response.status, 200);
		assert.deepEqual(await response.json(), { ok: true });
		assert.equal(response.headers.get("set-cookie"), "lh_session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax");
		assert.equal(sessionValid(ipad, env), false, "replaying the old cookie no longer works");
		assert.equal(apiRequestDenial(new Request(`${ORIGIN}/api/chats`, { headers: { host: "learn.example.com", cookie: `${SESSION_COOKIE}=${ipad}` } }), env)?.status, 401);
		assert.equal(sessionValid(mac, env), true);
	});

	it("answers a form post with a redirect to sign-in, and works with no session at all", () => {
		const response = signOutResponse(new Request(`${ORIGIN}/api/auth/sign-out`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "" }), env);
		assert.equal(response.status, 303);
		assert.equal(response.headers.get("location"), "/sign-in");
		assert.match(response.headers.get("set-cookie") ?? "", /Max-Age=0/);
	});
});
