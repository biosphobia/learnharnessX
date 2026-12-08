/**
 * Hosted mode: one owner uses the app from a browser over the Internet
 * (docs/hosting.md). Setting LH_HOSTED_PASSWORD_HASH turns it on; the request
 * policy that uses these pieces lives in desktop-access.ts.
 *
 * Three parts, none of which imports the framework:
 *  - the owner password, checked against an scrypt hash from the environment;
 *  - owner sessions: an HMAC-signed cookie whose key and revocations are kept
 *    in a file beside the auth store, so they outlive restarts and redeploys;
 *  - a sign-in throttle, kept in memory.
 *
 * This is single-owner access, not accounts: every signed-in browser is the
 * same user with the same data, keys and spending.
 */
import fs from "node:fs";
import path from "node:path";
import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { AUTH_FILE } from "../../config.ts";
import { writeFileAtomicSync } from "../store/atomic-write.ts";

type Env = Record<string, string | undefined>;

export function hostedMode(env: NodeJS.ProcessEnv = process.env): boolean {
	return hostedModeIn(env);
}

/** hostedMode for callers that pass a plain variable map (the request policy
 * and its tests), which NodeJS.ProcessEnv's required keys do not accept. */
export function hostedModeIn(env: Env): boolean {
	return Boolean(env.LH_HOSTED_PASSWORD_HASH);
}

// ─── Owner password ────────────────────────────────────────────────────────

/** `scrypt$<N>$<r>$<p>$<saltBase64>$<hashBase64>`. scripts/hash-password.mjs
 * writes this format with the same defaults; keep the two in step. */
export const PASSWORD_HASH_DEFAULTS = { N: 32768, r: 8, p: 1, saltBytes: 16, keyBytes: 32 } as const;
/** Longer input is refused before any hashing. */
export const MAX_PASSWORD_LENGTH = 1024;
/** Bounds on the cost a hash may request, so a mistyped value cannot ask for
 * gigabytes: at the limit scrypt needs about 128 MiB. */
const MAX_SCRYPT_BLOCKS = 2 ** 20;

interface ParsedHash { N: number; r: number; p: number; salt: Buffer; hash: Buffer }

function parsePasswordHash(value: string | undefined): ParsedHash | undefined {
	const parts = (value ?? "").trim().split("$");
	if (parts.length !== 6 || parts[0] !== "scrypt") return;
	const [N, r, p] = parts.slice(1, 4).map((part) => (/^[1-9]\d{0,9}$/.test(part) ? Number(part) : NaN));
	if (!Number.isSafeInteger(N) || !Number.isSafeInteger(r) || !Number.isSafeInteger(p)) return;
	if (N! < 2 || (N! & (N! - 1)) !== 0 || N! * r! > MAX_SCRYPT_BLOCKS || p! > 16) return;
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(parts[4]!) || !/^[A-Za-z0-9+/]+={0,2}$/.test(parts[5]!)) return;
	const salt = Buffer.from(parts[4]!, "base64");
	const hash = Buffer.from(parts[5]!, "base64");
	if (salt.length < 8 || hash.length < 16 || hash.length > 128) return;
	return { N: N!, r: r!, p: p!, salt, hash };
}

function derive(password: string, salt: Buffer, keyBytes: number, cost: { N: number; r: number; p: number }): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		scrypt(password.normalize("NFKC"), salt, keyBytes, { ...cost, maxmem: 256 * cost.N * cost.r + 1024 * 1024 }, (error, key) => (error ? reject(error) : resolve(key)));
	});
}

/** For tests and tools. The deployment's hash comes from scripts/hash-password.mjs. */
export async function hashOwnerPassword(password: string, cost: { N: number; r: number; p: number } = PASSWORD_HASH_DEFAULTS): Promise<string> {
	const salt = randomBytes(PASSWORD_HASH_DEFAULTS.saltBytes);
	const key = await derive(password, salt, PASSWORD_HASH_DEFAULTS.keyBytes, cost);
	return `scrypt$${cost.N}$${cost.r}$${cost.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

/** Constant-time against the stored hash. A missing or malformed hash
 * verifies nothing. */
export async function verifyOwnerPassword(password: string, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
	const parsed = parsePasswordHash(env.LH_HOSTED_PASSWORD_HASH);
	if (!parsed || typeof password !== "string" || password.length === 0 || password.length > MAX_PASSWORD_LENGTH) return false;
	try {
		const key = await derive(password, parsed.salt, parsed.hash.length, parsed);
		return key.length === parsed.hash.length && timingSafeEqual(key, parsed.hash);
	} catch {
		return false;
	}
}

/** True when the configured value can never verify a password, so the
 * sign-in page can say so instead of refusing every attempt. */
export function passwordHashMalformed(env: Env = process.env): boolean {
	return Boolean(env.LH_HOSTED_PASSWORD_HASH) && !parsePasswordHash(env.LH_HOSTED_PASSWORD_HASH);
}

// ─── Owner sessions ────────────────────────────────────────────────────────

export const SESSION_COOKIE = "lh_session";
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
/** Beside the auth store. The agent's file tools refuse this name
 * (src/agent/tools/fs-shared.ts). */
export const SESSION_FILE_NAME = "hosted-session.json";

interface SessionState {
	/** HMAC key, base64. Generated on first use. */
	secret: string;
	/** Signed-out session id → its expiry (Unix seconds), dropped once past. */
	revoked: Record<string, number>;
}

export function sessionFile(env: Env = process.env): string {
	const auth = env.LH_AUTH_FILE ? path.resolve(/* turbopackIgnore: true */ env.LH_AUTH_FILE) : AUTH_FILE;
	return path.join(/* turbopackIgnore: true */ path.dirname(auth), SESSION_FILE_NAME);
}

function parseState(text: string): SessionState | undefined {
	let raw: unknown;
	try { raw = JSON.parse(text); } catch { return; }
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
	const { secret, revoked } = raw as { secret?: unknown; revoked?: unknown };
	if (typeof secret !== "string" || Buffer.from(secret, "base64").length < 32) return;
	const kept: Record<string, number> = {};
	if (revoked && typeof revoked === "object" && !Array.isArray(revoked)) {
		for (const [id, expires] of Object.entries(revoked)) if (typeof expires === "number" && Number.isFinite(expires)) kept[id] = expires;
	}
	return { secret, revoked: kept };
}

function writeState(file: string, state: SessionState): void {
	fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(file), { recursive: true });
	writeFileAtomicSync(file, `${JSON.stringify({ version: 1, ...state }, null, "\t")}\n`, { mode: 0o600 });
}

/** The proxy and the route handlers may be separate module instances, so the
 * file is the shared truth: one stat per check, a re-read only when it changed. */
const cached = new Map<string, { stamp: string; state: SessionState }>();

function readState(file: string): SessionState | undefined {
	let stat: fs.Stats;
	try { stat = fs.statSync(/* turbopackIgnore: true */ file); } catch { cached.delete(file); return; }
	const stamp = `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
	const hit = cached.get(file);
	if (hit?.stamp === stamp) return hit.state;
	let state: SessionState | undefined;
	try { state = parseState(fs.readFileSync(/* turbopackIgnore: true */ file, "utf8")); } catch { state = undefined; }
	if (state) cached.set(file, { stamp, state }); else cached.delete(file);
	return state;
}

/** A missing or unreadable record is replaced with a fresh key: that only
 * signs every browser out, and leaves no state in which nobody can sign in. */
function ensureState(file: string): SessionState {
	const existing = readState(file);
	if (existing) return existing;
	const state: SessionState = { secret: randomBytes(48).toString("base64"), revoked: {} };
	writeState(file, state);
	return readState(file) ?? state;
}

function signature(secret: string, payload: string): Buffer {
	return createHmac("sha256", Buffer.from(secret, "base64")).update(payload).digest();
}

/** A new session cookie value: `v1.<id>.<expires>.<signature>`. */
export function issueSession(env: Env = process.env, now: number = Date.now()): string {
	const state = ensureState(sessionFile(env));
	const payload = `v1.${randomBytes(16).toString("base64url")}.${Math.floor(now / 1000) + SESSION_MAX_AGE_SECONDS}`;
	return `${payload}.${signature(state.secret, payload).toString("base64url")}`;
}

function parseSession(value: string): { id: string; expires: number; payload: string; signature: Buffer } | undefined {
	const match = /^(v1\.([A-Za-z0-9_-]{16,64})\.(\d{1,12}))\.([A-Za-z0-9_-]{43})$/.exec(value);
	if (!match) return;
	return { payload: match[1]!, id: match[2]!, expires: Number(match[3]), signature: Buffer.from(match[4]!, "base64url") };
}

/** Fails closed: no record, a bad signature, an expired or a signed-out
 * session are all simply not valid. Never creates the record. */
export function sessionValid(value: string | undefined, env: Env = process.env, now: number = Date.now()): boolean {
	const session = value ? parseSession(value) : undefined;
	if (!session || session.expires * 1000 <= now) return false;
	const state = readState(sessionFile(env));
	if (!state) return false;
	const wanted = signature(state.secret, session.payload);
	if (session.signature.length !== wanted.length || !timingSafeEqual(session.signature, wanted)) return false;
	return !Object.hasOwn(state.revoked, session.id);
}

/** Sign-out: the session stays refused until it would have expired anyway.
 * Other browsers' sessions are untouched. Unsigned values are ignored, so
 * nobody can fill the record with made-up ids. */
export function revokeSession(value: string | undefined, env: Env = process.env, now: number = Date.now()): void {
	if (!value || !sessionValid(value, env, now)) return;
	const file = sessionFile(env);
	const state = readState(file);
	const session = parseSession(value);
	if (!state || !session) return;
	const revoked: Record<string, number> = { [session.id]: session.expires };
	for (const [id, expires] of Object.entries(state.revoked)) if (expires * 1000 > now) revoked[id] = expires;
	writeState(file, { secret: state.secret, revoked });
}

export function sessionFromCookieHeader(header: string | null): string | undefined {
	for (const part of (header ?? "").split(";")) {
		const separator = part.indexOf("=");
		if (separator > 0 && part.slice(0, separator).trim() === SESSION_COOKIE) return part.slice(separator + 1).trim();
	}
}

const COOKIE_ATTRIBUTES = "Path=/; HttpOnly; Secure; SameSite=Lax";

export function sessionSetCookie(value: string): string {
	return `${SESSION_COOKIE}=${value}; Max-Age=${SESSION_MAX_AGE_SECONDS}; ${COOKIE_ATTRIBUTES}`;
}

export function sessionClearCookie(): string {
	return `${SESSION_COOKIE}=; Max-Age=0; ${COOKIE_ATTRIBUTES}`;
}

// ─── Sign-in throttle ──────────────────────────────────────────────────────

export interface SignInThrottle {
	/** Seconds until this address may try again; 0 = it may try now. */
	retryAfter(address: string): number;
	failed(address: string): void;
	succeeded(address: string): void;
}

export const THROTTLE = {
	/** Wrong attempts one address gets before it has to wait. */
	addressFree: 5,
	addressMaxDelayMs: 15 * 60_000,
	/** Wrong attempts from all addresses together before everyone waits. */
	globalFree: 20,
	/** Kept short: a stranger guessing must not lock the owner out for long. */
	globalMaxDelayMs: 60_000,
	/** A counter with no wrong attempt for this long starts again. */
	forgetAfterMs: 60 * 60_000,
	maxAddresses: 10_000,
} as const;

interface Counter { failures: number; last: number }

function delayMs(counter: Counter | undefined, free: number, max: number): number {
	if (!counter || counter.failures < free) return 0;
	return Math.min(max, 1000 * 2 ** Math.min(counter.failures - free, 20));
}

/** Backoff per address and for all addresses together. The delay doubles
 * with every wrong attempt past the free ones, up to the caps above. */
export function createSignInThrottle(now: () => number = Date.now): SignInThrottle {
	const addresses = new Map<string, Counter>();
	let everyone: Counter | undefined;
	const live = (counter: Counter | undefined) => (counter && now() - counter.last < THROTTLE.forgetAfterMs ? counter : undefined);
	const wait = (counter: Counter | undefined, free: number, max: number) => {
		const current = live(counter);
		return current ? Math.max(0, current.last + delayMs(current, free, max) - now()) : 0;
	};
	return {
		retryAfter(address) {
			const ms = Math.max(wait(addresses.get(address), THROTTLE.addressFree, THROTTLE.addressMaxDelayMs), wait(everyone, THROTTLE.globalFree, THROTTLE.globalMaxDelayMs));
			return Math.ceil(ms / 1000);
		},
		failed(address) {
			const time = now();
			everyone = { failures: (live(everyone)?.failures ?? 0) + 1, last: time };
			if (!addresses.has(address) && addresses.size >= THROTTLE.maxAddresses) {
				for (const [key, counter] of addresses) if (!live(counter)) addresses.delete(key);
				// Still full: drop the oldest entry. The global counter keeps counting.
				if (addresses.size >= THROTTLE.maxAddresses) addresses.delete(addresses.keys().next().value!);
			}
			addresses.set(address, { failures: (live(addresses.get(address))?.failures ?? 0) + 1, last: time });
		},
		succeeded(address) {
			addresses.delete(address);
		},
	};
}

/** The process-wide throttle the sign-in route uses. */
export const signInThrottle: SignInThrottle = createSignInThrottle();

/** The address the one trusted proxy hop saw: the LAST X-Forwarded-For
 * entry, which that hop appended itself. Earlier entries are whatever the
 * client sent and are ignored. Without the header every request shares one
 * key, which only makes the throttle stricter. */
export function clientAddress(headers: Headers): string {
	const last = (headers.get("x-forwarded-for") ?? "").split(",").at(-1)?.trim().toLowerCase() ?? "";
	return last && last.length <= 64 && /^[0-9a-f:.]+$/.test(last) ? last : "unknown";
}

// ─── Small request helpers shared by the sign-in page and API ──────────────

/** Where to go after signing in: a path on this site, or the home page. */
export function safeNextPath(value: string | null | undefined): string {
	if (!value || value.length > 2048 || !value.startsWith("/") || value.startsWith("//") || /[\\\x00-\x1f\x7f]/.test(value)) return "/";
	if (value === "/sign-in" || value.startsWith("/sign-in?") || value.startsWith("/sign-in/") || value.startsWith("/api/")) return "/";
	return value;
}
