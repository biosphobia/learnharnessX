/**
 * Hosted mode's building blocks (src/server/hosted-access.ts): the owner
 * password hash, sessions that outlive a restart, and the sign-in throttle.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import {
	clientAddress,
	createSignInThrottle,
	hashOwnerPassword,
	hostedMode,
	issueSession,
	passwordHashMalformed,
	revokeSession,
	safeNextPath,
	SESSION_COOKIE,
	SESSION_MAX_AGE_SECONDS,
	sessionClearCookie,
	sessionFile,
	sessionFromCookieHeader,
	sessionSetCookie,
	sessionValid,
	THROTTLE,
	verifyOwnerPassword,
} from "../src/server/hosted-access.ts";
import { isSensitivePath } from "../src/agent/tools/fs-shared.ts";

const FAST = { N: 1024, r: 8, p: 1 };
const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;

const scratch = mkdtempSync(path.join(os.tmpdir(), "lh-hosted-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let counter = 0;
/** A fresh directory with its own (absent) auth file, as a deployment's volume. */
function store(): Record<string, string> {
	const directory = path.join(scratch, `store-${counter++}`);
	return { LH_HOSTED_PASSWORD_HASH: "set", LH_AUTH_FILE: path.join(directory, "auth.json") };
}

describe("hosted mode switch", () => {
	it("is on exactly when a password hash is configured", () => {
		assert.equal(hostedMode(env({})), false);
		assert.equal(hostedMode(env({ LH_HOSTED_PASSWORD_HASH: "" })), false);
		assert.equal(hostedMode(env({ LH_HOSTED_PASSWORD_HASH: "scrypt$1024$8$1$c2FsdHNhbHQ=$aGFzaGhhc2hoYXNoaGFzaA==" })), true);
	});
});

describe("owner password", () => {
	it("verifies the right password and nothing else", async () => {
		const hash = await hashOwnerPassword("correct horse battery staple", FAST);
		assert.match(hash, /^scrypt\$1024\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
		const configured = env({ LH_HOSTED_PASSWORD_HASH: hash });
		assert.equal(await verifyOwnerPassword("correct horse battery staple", configured), true);
		assert.equal(await verifyOwnerPassword("correct horse battery stapl", configured), false);
		assert.equal(await verifyOwnerPassword("", configured), false);
		assert.equal(await verifyOwnerPassword("x".repeat(5000), configured), false);
	});

	it("salts: the same password hashes differently and both verify", async () => {
		const [first, second] = await Promise.all([hashOwnerPassword("pw", FAST), hashOwnerPassword("pw", FAST)]);
		assert.notEqual(first, second);
		assert.equal(await verifyOwnerPassword("pw", env({ LH_HOSTED_PASSWORD_HASH: second })), true);
	});

	it("a missing or malformed hash verifies nothing", async () => {
		const good = await hashOwnerPassword("pw", FAST);
		const [, N, r, p, salt, key] = good.split("$");
		for (const hash of [
			"", "pw", "plain-password", `bcrypt$${N}$${r}$${p}$${salt}$${key}`, `scrypt$1000$${r}$${p}$${salt}$${key}`,
			`scrypt$${N}$${r}$${p}$${salt}`, `scrypt$${N}$${r}$${p}$${salt}$`, `scrypt$1073741824$8$1$${salt}$${key}`, `scrypt$${N}$${r}$${p}$$${key}`,
		]) {
			assert.equal(await verifyOwnerPassword("pw", env({ LH_HOSTED_PASSWORD_HASH: hash })), false, hash);
			if (hash) assert.equal(passwordHashMalformed({ LH_HOSTED_PASSWORD_HASH: hash }), true, hash);
		}
		assert.equal(await verifyOwnerPassword("pw", env({})), false);
		assert.equal(passwordHashMalformed({ LH_HOSTED_PASSWORD_HASH: good }), false);
		assert.equal(passwordHashMalformed({}), false);
	});

	it("scripts/hash-password.mjs reads the password from stdin and prints a hash that verifies", async () => {
		const output = execFileSync(process.execPath, [path.join(import.meta.dirname, "..", "scripts", "hash-password.mjs")], { input: "pässword from a pipe\n", encoding: "utf8" });
		const hash = output.trim();
		assert.match(hash, /^scrypt\$32768\$8\$1\$/);
		assert.equal(output.includes("pässword"), false);
		assert.equal(await verifyOwnerPassword("pässword from a pipe", env({ LH_HOSTED_PASSWORD_HASH: hash })), true);
		assert.equal(await verifyOwnerPassword("password from a pipe", env({ LH_HOSTED_PASSWORD_HASH: hash })), false);
	});
});

describe("owner sessions", () => {
	it("keeps its signing key beside the auth file, owner-only, and the file tools refuse it", () => {
		const values = store();
		const file = sessionFile(values);
		assert.equal(file, path.join(path.dirname(values.LH_AUTH_FILE!), "hosted-session.json"));
		issueSession(values);
		if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
		assert.equal(typeof JSON.parse(readFileSync(file, "utf8")).secret, "string");
		assert.equal(isSensitivePath(file, os.homedir(), values.LH_AUTH_FILE), true);
		assert.equal(isSensitivePath(`${file}.tmp-123e4567-e89b-42d3-a456-426614174000`, os.homedir(), values.LH_AUTH_FILE), true);
	});

	it("accepts a session it issued, for 30 days, and nothing forged", () => {
		const values = store();
		const now = Date.UTC(2026, 0, 1);
		const session = issueSession(values, now);
		assert.equal(SESSION_MAX_AGE_SECONDS, 30 * 24 * 60 * 60);
		assert.equal(sessionValid(session, values, now), true);
		assert.equal(sessionValid(session, values, now + (SESSION_MAX_AGE_SECONDS - 1) * 1000), true);
		assert.equal(sessionValid(session, values, now + SESSION_MAX_AGE_SECONDS * 1000), false);

		const [version, id, expires, signature] = session.split(".");
		const later = `${version}.${id}.${Number(expires) + 86400}.${signature}`;
		assert.equal(sessionValid(later, values, now), false, "an extended expiry breaks the signature");
		assert.equal(sessionValid(`${version}.${id}.${expires}.${"A".repeat(43)}`, values, now), false);
		assert.equal(sessionValid(`${version}.${id}.${expires}`, values, now), false);
		assert.equal(sessionValid("", values, now), false);
		assert.equal(sessionValid(undefined, values, now), false);
	});

	it("a session from one deployment is worthless on another", () => {
		const first = store(), second = store();
		const session = issueSession(first);
		issueSession(second);
		assert.equal(sessionValid(session, second), false);
	});

	it("never validates, and never creates a key, before anyone has signed in", () => {
		const values = store();
		assert.equal(sessionValid(`v1.${"a".repeat(22)}.9999999999.${"A".repeat(43)}`, values), false);
		assert.throws(() => statSync(sessionFile(values)), { code: "ENOENT" });
	});

	it("survives a restart: the key is read back from disk, not kept in memory", () => {
		const values = store();
		const session = issueSession(values);
		// A second process: verify with a child that shares nothing but the file.
		const script = `import { sessionValid } from ${JSON.stringify(path.join(import.meta.dirname, "..", "src", "server", "hosted-access.ts"))}; process.stdout.write(String(sessionValid(process.argv[1], process.env)));`;
		const result = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script, session], { env: { ...process.env, ...values }, encoding: "utf8" });
		assert.equal(result, "true");
	});

	it("sign-out refuses that session from then on and leaves other sessions alone", () => {
		const values = store();
		const now = Date.UTC(2026, 0, 1);
		const ipad = issueSession(values, now), mac = issueSession(values, now);
		revokeSession(ipad, values, now);
		assert.equal(sessionValid(ipad, values, now), false);
		assert.equal(sessionValid(mac, values, now), true);
		// Signing in again gives a new session; the old cookie stays dead.
		const again = issueSession(values, now);
		assert.equal(sessionValid(again, values, now), true);
		assert.equal(sessionValid(ipad, values, now), false);
	});

	it("sign-out ignores values it did not sign and forgets revocations once expired", () => {
		const values = store();
		const now = Date.UTC(2026, 0, 1);
		const old = issueSession(values, now);
		revokeSession(`v1.${"z".repeat(22)}.9999999999.${"A".repeat(43)}`, values, now);
		assert.deepEqual(JSON.parse(readFileSync(sessionFile(values), "utf8")).revoked, {});
		revokeSession(old, values, now);
		assert.equal(Object.keys(JSON.parse(readFileSync(sessionFile(values), "utf8")).revoked).length, 1);
		const muchLater = now + (SESSION_MAX_AGE_SECONDS + 60) * 1000;
		const next = issueSession(values, muchLater);
		revokeSession(next, values, muchLater);
		assert.deepEqual(Object.keys(JSON.parse(readFileSync(sessionFile(values), "utf8")).revoked), [next.split(".")[1]]);
	});

	it("replaces an unreadable record with a fresh key instead of locking everyone out", () => {
		const values = store();
		const session = issueSession(values);
		writeFileSync(sessionFile(values), "{ not json");
		assert.equal(sessionValid(session, values), false);
		const fresh = issueSession(values);
		assert.equal(sessionValid(fresh, values), true);
		assert.equal(sessionValid(session, values), false);
	});

	it("writes an HttpOnly, Secure, SameSite=Lax cookie for 30 days and clears it the same way", () => {
		const set = sessionSetCookie("value");
		assert.equal(set, `${SESSION_COOKIE}=value; Max-Age=2592000; Path=/; HttpOnly; Secure; SameSite=Lax`);
		assert.equal(sessionClearCookie(), `${SESSION_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`);
		assert.equal(sessionFromCookieHeader(`theme=dark; ${SESSION_COOKIE}=abc.def; other=1`), "abc.def");
		assert.equal(sessionFromCookieHeader("theme=dark"), undefined);
		assert.equal(sessionFromCookieHeader(null), undefined);
	});
});

describe("sign-in throttle", () => {
	function clocked() {
		let time = 1_000_000;
		return { throttle: createSignInThrottle(() => time), advance: (ms: number) => { time += ms; } };
	}

	it("lets an address make a few mistakes, then doubles its wait each time", () => {
		const { throttle, advance } = clocked();
		for (let i = 0; i < THROTTLE.addressFree - 1; i++) throttle.failed("1.1.1.1");
		assert.equal(throttle.retryAfter("1.1.1.1"), 0);
		throttle.failed("1.1.1.1");
		assert.equal(throttle.retryAfter("1.1.1.1"), 1);
		advance(1000);
		assert.equal(throttle.retryAfter("1.1.1.1"), 0);
		throttle.failed("1.1.1.1");
		assert.equal(throttle.retryAfter("1.1.1.1"), 2);
		advance(2000);
		throttle.failed("1.1.1.1");
		assert.equal(throttle.retryAfter("1.1.1.1"), 4);
		assert.equal(throttle.retryAfter("2.2.2.2"), 0, "another address is not held back by this one");
	});

	it("caps one address's wait and forgets it after a quiet hour", () => {
		const { throttle, advance } = clocked();
		for (let i = 0; i < 40; i++) throttle.failed("1.1.1.1");
		assert.equal(throttle.retryAfter("1.1.1.1"), THROTTLE.addressMaxDelayMs / 1000);
		advance(THROTTLE.forgetAfterMs);
		assert.equal(throttle.retryAfter("1.1.1.1"), 0);
		throttle.failed("1.1.1.1");
		assert.equal(throttle.retryAfter("1.1.1.1"), 0, "the count started again");
	});

	it("a correct password clears that address", () => {
		const { throttle } = clocked();
		for (let i = 0; i < THROTTLE.addressFree + 2; i++) throttle.failed("1.1.1.1");
		assert.ok(throttle.retryAfter("1.1.1.1") > 0);
		throttle.succeeded("1.1.1.1");
		assert.equal(throttle.retryAfter("1.1.1.1"), 0);
	});

	it("slows everyone when many addresses guess, with a short cap", () => {
		const { throttle, advance } = clocked();
		for (let i = 0; i < THROTTLE.globalFree - 1; i++) throttle.failed(`10.0.0.${i}`);
		assert.equal(throttle.retryAfter("9.9.9.9"), 0);
		throttle.failed("10.0.1.1");
		assert.equal(throttle.retryAfter("9.9.9.9"), 1, "an address that never failed waits too");
		for (let i = 0; i < 30; i++) { advance(THROTTLE.globalMaxDelayMs); throttle.failed(`10.0.2.${i}`); }
		assert.equal(throttle.retryAfter("9.9.9.9"), THROTTLE.globalMaxDelayMs / 1000);
		advance(THROTTLE.globalMaxDelayMs);
		assert.equal(throttle.retryAfter("9.9.9.9"), 0);
	});

	it("keys on the last X-Forwarded-For entry, the one the platform's proxy added", () => {
		assert.equal(clientAddress(new Headers({ "x-forwarded-for": "203.0.113.7" })), "203.0.113.7");
		assert.equal(clientAddress(new Headers({ "x-forwarded-for": "1.2.3.4, 198.51.100.9" })), "198.51.100.9", "a client-supplied first entry is ignored");
		assert.equal(clientAddress(new Headers({ "x-forwarded-for": "spoofed, 2001:DB8::1" })), "2001:db8::1");
		assert.equal(clientAddress(new Headers({ "x-forwarded-for": "1.2.3.4, not an address" })), "unknown");
		assert.equal(clientAddress(new Headers()), "unknown");
	});
});

describe("return path after sign-in", () => {
	it("keeps paths on this site and sends everything else home", () => {
		assert.equal(safeNextPath("/chat/abc?x=1"), "/chat/abc?x=1");
		assert.equal(safeNextPath("/settings"), "/settings");
		for (const value of [null, undefined, "", "chat/abc", "//evil.example", "/\\evil.example", "https://evil.example/", "/sign-in", "/sign-in?next=/", "/api/chats", "/a\nb"]) {
			assert.equal(safeNextPath(value), "/", String(value));
		}
	});
});
