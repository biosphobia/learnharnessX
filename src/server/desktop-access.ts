import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { hostedModeIn, sessionFromCookieHeader, sessionValid } from "./hosted-access.ts";

/** Browser-only mode: `next dev` / `next start` without the desktop shell's
 * per-launch secret. */
export function browserOnlyMode(env: Record<string, string | undefined> = process.env): boolean {
	return env.LH_DESKTOP_SERVER !== "1" && !env.LH_DESKTOP_API_SECRET;
}

/** Per-launch desktop HTTP capability. This is not an OS-user malware
 * boundary and is not an OAuth credential. Browser-only mode is checked by
 * browserAPIRefusal instead. */
export function desktopAPIAuthorized(
	headers: Headers,
	env: Record<string, string | undefined> = process.env,
): boolean {
	const expected = env.LH_DESKTOP_API_SECRET;
	if (browserOnlyMode(env)) return true;
	if (!expected || expected.length < 64) return false;
	const supplied = headers.get("x-learnharness-desktop");
	if (!supplied) return false;
	const actual = Buffer.from(supplied);
	const wanted = Buffer.from(expected);
	return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}

/** Same-origin browser controls, not user authentication. Web/dev deliberately
 * retains the existing shared-server/API-key trust model. Never trust forwarded
 * origins or add CORS grants here. A public deployment uses hosted mode (below). */
export function subscriptionRequestOrigin(request: Request): string | undefined {
	try {
		const url = new URL(request.url);
		const host = request.headers.get("host") ?? url.host;
		const addressed = new URL(`${url.protocol}//${host}`);
		if (!["http:", "https:"].includes(addressed.protocol) || addressed.username || addressed.password || addressed.pathname !== "/" || addressed.search || addressed.hash) return;
		return addressed.origin;
	} catch { return; }
}

/** DNS rebinding needs an attacker-owned DNS name, so localhost names and IP
 * literals are always safe. Any other name must be listed in LH_ALLOWED_HOSTS
 * (comma-separated, case-insensitive, port ignored). */
export function browserHostAllowed(host: string | null, env: Record<string, string | undefined> = process.env): boolean {
	if (!host) return false;
	let hostname: string;
	try {
		hostname = new URL(`http://${host}`).hostname.toLowerCase();
	} catch {
		return false;
	}
	if (hostname === "localhost" || hostname.endsWith(".localhost")) return true;
	if (isIP(hostname.replace(/^\[|\]$/g, "")) !== 0) return true;
	const allowed = (env.LH_ALLOWED_HOSTS ?? "").split(",").map((name) => name.trim().toLowerCase()).filter(Boolean);
	return allowed.includes(hostname);
}

/** Android host mode: the app shell runs this server on loopback, where any
 * other app on the device can reach the port. A WebView cannot add a header
 * to page requests the way Electron does, so the shell stores a per-launch
 * secret as a cookie for the app origin and every API request must carry it. */
export const HOST_SECRET_COOKIE = "lh_host";

export function androidHostMode(env: Record<string, string | undefined> = process.env): boolean {
	return env.LH_ANDROID_HOST === "1";
}

/** Fails closed: a missing or short secret authorizes nothing. */
export function hostCookieAuthorized(headers: Headers, env: Record<string, string | undefined> = process.env): boolean {
	const expected = env.LH_HOST_API_SECRET;
	if (!expected || expected.length < 64) return false;
	const wanted = Buffer.from(expected);
	for (const part of (headers.get("cookie") ?? "").split(";")) {
		const separator = part.indexOf("=");
		if (separator < 0 || part.slice(0, separator).trim() !== HOST_SECRET_COOKIE) continue;
		const actual = Buffer.from(part.slice(separator + 1).trim());
		if (actual.length === wanted.length && timingSafeEqual(actual, wanted)) return true;
	}
	return false;
}

export interface RequestDenial { status: 401 | 403; error: string }

/** Shared by Proxy and the streamed document route that deliberately bypasses
 * Proxy's truncated body clone. Check before any route-specific work.
 * Hosted mode is checked first: once a password hash is configured, nothing
 * is served on the strength of another mode's rules. */
export function apiRequestDenial(request: Request, env: Record<string, string | undefined> = process.env): RequestDenial | undefined {
	if (hostedModeIn(env)) return hostedRequestDenial(request, env);
	const error = otherModeRefusal(request, env);
	return error ? { status: 403, error } : undefined;
}

/** The refusal text alone, for callers that always answer 403. */
export function apiRequestRefusal(request: Request, env: Record<string, string | undefined> = process.env): string | undefined {
	return apiRequestDenial(request, env)?.error;
}

function otherModeRefusal(request: Request, env: Record<string, string | undefined>): string | undefined {
	if (androidHostMode(env)) {
		if (!hostCookieAuthorized(request.headers, env)) return "API access requires the LearnHarness app.";
		return browserAPIRefusal(request, env);
	}
	if (browserOnlyMode(env)) return browserAPIRefusal(request, env);
	if (!desktopAPIAuthorized(request.headers, env)) return "Desktop API access requires the trusted LearnHarness window.";
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Browser-only API gate: a Host check against DNS rebinding and a
 * cross-site check on writes. Writes without Origin or Sec-Fetch-Site come
 * from non-browser clients and are allowed. Returns the refusal, if any. */
export function browserAPIRefusal(request: Request, env: Record<string, string | undefined> = process.env): string | undefined {
	if (!browserHostAllowed(request.headers.get("host") ?? new URL(request.url).host, env)) {
		return "This host name is not allowed. Use localhost or an IP address, or add the name to LH_ALLOWED_HOSTS.";
	}
	return crossSiteWriteRefusal(request, [subscriptionRequestOrigin(request)]);
}

function crossSiteWriteRefusal(request: Request, origins: readonly (string | undefined)[]): string | undefined {
	if (READ_METHODS.has(request.method.toUpperCase())) return;
	const site = request.headers.get("sec-fetch-site");
	const origin = request.headers.get("origin");
	if ((site !== null && site !== "same-origin") || (origin !== null && !origins.includes(origin))) {
		return "Cross-site requests to the LearnHarness API are not allowed.";
	}
}

// ─── Hosted mode ───────────────────────────────────────────────────────────
// One owner, signed in with a password (src/server/hosted-access.ts,
// docs/hosting.md). Unlike the modes above this covers pages as well as the
// API: nothing but the sign-in page and a few static files is public.

export const SIGN_IN_PATH = "/sign-in";
export const HEALTH_PATH = "/api/health";
export const SIGN_IN_REQUIRED = "Sign in to use LearnHarness.";

/** Hosted deployments usually run behind a named host. LH_ALLOWED_HOSTS lists
 * it as in browser-only mode; the name Render assigns the service
 * (RENDER_EXTERNAL_HOSTNAME) is accepted without listing. */
export function hostedHostAllowed(host: string | null, env: Record<string, string | undefined> = process.env): boolean {
	if (browserHostAllowed(host, env)) return true;
	const render = env.RENDER_EXTERNAL_HOSTNAME?.trim().toLowerCase();
	if (!host || !render) return false;
	try { return new URL(`http://${host}`).hostname.toLowerCase() === render; } catch { return false; }
}

const HOSTED_PUBLIC_FILES = new Set(["/manifest.webmanifest", "/apple-touch-icon.png", "/apple-touch-icon-precomposed.png", "/favicon.ico"]);

/** Served without a session: the sign-in page and API, and the static files
 * a browser fetches before or without one (the sign-in page's fonts, the
 * Home Screen manifest and icons). None of them carries learner data. */
export function hostedPublicPath(pathname: string): boolean {
	return pathname === SIGN_IN_PATH || pathname === "/api/auth/sign-in" || pathname === "/api/auth/sign-out"
		|| HOSTED_PUBLIC_FILES.has(pathname) || pathname.startsWith("/icons/") || pathname.startsWith("/fonts/") || pathname.startsWith("/_next/static/");
}

/** /api/sync/** authenticates each request itself with a device token, so
 * the owner session is not required. The Host check still applies. */
function syncPath(pathname: string): boolean {
	return pathname === "/api/sync" || pathname.startsWith("/api/sync/");
}

/** The hosted policy for any request, page or API. 401 = no valid owner
 * session; 403 = a host name or cross-site write that signing in cannot fix. */
export function hostedRequestDenial(request: Request, env: Record<string, string | undefined> = process.env, now: number = Date.now()): RequestDenial | undefined {
	const url = new URL(request.url);
	// The platform's health probe addresses the container directly and has no session.
	if (url.pathname === HEALTH_PATH && READ_METHODS.has(request.method.toUpperCase())) return;
	const host = request.headers.get("host") ?? url.host;
	if (!hostedHostAllowed(host, env)) {
		return { status: 403, error: "This host name is not allowed. Add it to LH_ALLOWED_HOSTS." };
	}
	if (syncPath(url.pathname)) return;
	if (!hostedPublicPath(url.pathname) && !sessionValid(sessionFromCookieHeader(request.headers.get("cookie")), env, now)) {
		return { status: 401, error: SIGN_IN_REQUIRED };
	}
	// TLS ends at the platform's proxy, so the server may see its own URL as
	// http while the browser's Origin is https. Same host over https is the
	// same site; forwarded headers are still not consulted.
	const error = crossSiteWriteRefusal(request, [subscriptionRequestOrigin(request), hostedSecureOrigin(host)]);
	return error ? { status: 403, error } : undefined;
}

function hostedSecureOrigin(host: string): string | undefined {
	try {
		const addressed = new URL(`https://${host}`);
		return addressed.username || addressed.password || addressed.pathname !== "/" || addressed.search || addressed.hash ? undefined : addressed.origin;
	} catch { return; }
}

export type ProxyDecision =
	| { kind: "next" }
	| { kind: "refuse"; status: 401 | 403; error: string }
	| { kind: "redirect"; location: string };

function apiPath(pathname: string): boolean {
	return pathname === "/api" || pathname.startsWith("/api/");
}

/** What Proxy does with a request. Outside hosted mode only the API is
 * guarded and pages pass, exactly as before hosted mode existed. In hosted
 * mode a page read without a session goes to the sign-in page (and returns
 * afterwards); everything else without one is refused. */
export function proxyDecision(request: Request, env: Record<string, string | undefined> = process.env): ProxyDecision {
	const url = new URL(request.url);
	const api = apiPath(url.pathname);
	if (!hostedModeIn(env) && !api) return { kind: "next" };
	const denial = api ? apiRequestDenial(request, env) : hostedRequestDenial(request, env);
	if (!denial) return { kind: "next" };
	if (!api && denial.status === 401 && READ_METHODS.has(request.method.toUpperCase())) {
		const back = `${url.pathname}${url.search}`;
		return { kind: "redirect", location: back === "/" ? SIGN_IN_PATH : `${SIGN_IN_PATH}?next=${encodeURIComponent(back)}` };
	}
	return { kind: "refuse", ...denial };
}
