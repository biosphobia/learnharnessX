/**
 * Hosted mode's sign-in page and sign-in/sign-out API (docs/hosting.md).
 *
 * The page is one self-contained HTML document: a plain form, no script and
 * no app shell, so nothing on it needs the API it guards. It posts to
 * /api/auth/sign-in, which answers a form post with a redirect and a JSON
 * post with JSON. Proxy has already applied the host-name and same-origin
 * checks to every request that reaches these handlers.
 */
import {
	clientAddress,
	hostedModeIn,
	issueSession,
	MAX_PASSWORD_LENGTH,
	passwordHashMalformed,
	revokeSession,
	safeNextPath,
	sessionClearCookie,
	sessionFromCookieHeader,
	sessionSetCookie,
	sessionValid,
	signInThrottle,
	verifyOwnerPassword,
	type SignInThrottle,
} from "./hosted-access.ts";
import { SIGN_IN_PATH } from "./desktop-access.ts";
import { readThemeBoot } from "./theme-boot.ts";

type Env = Record<string, string | undefined>;

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_SIGN_IN_BODY_BYTES = 8 * 1024;
/** Password checks run one at a time (each costs tens of MiB for a moment);
 * more than this many waiting are turned away. */
const MAX_WAITING_CHECKS = 8;

const notFound = () => Response.json({ error: "Not found" }, { status: 404, headers: NO_STORE });

function redirect(location: string, cookie?: string): Response {
	const headers = new Headers({ ...NO_STORE, Location: location });
	if (cookie) headers.append("Set-Cookie", cookie);
	return new Response(null, { status: 303, headers });
}

const escapeHTML = (text: string) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

const PAGE_ERRORS: Record<string, string> = {
	invalid: "That password is not correct.",
	wait: "Too many attempts. Wait a little and try again.",
	unavailable: "Sign-in is not available. Check the server's password setting.",
};

function themeAttributes(): { mode: string; style: string; background: string } {
	try {
		const { theme, vars } = readThemeBoot();
		const style = Object.entries(vars).filter(([name, value]) => /^--[a-z-]+$/.test(name) && /^[#(),.%\w\s-]+$/.test(value)).map(([name, value]) => `${name}:${value}`).join(";");
		return { mode: theme.mode === "light" ? "light" : "dark", style, background: /^#[0-9a-fA-F]{3,8}$/.test(vars["--background"] ?? "") ? vars["--background"]! : "#141414" };
	} catch {
		return { mode: "dark", style: "", background: "#141414" };
	}
}

const PAGE_STYLE = `
:root{--background:#141414;--foreground:#e6e6e6;--card:#1c1c1c;--border:#2e2e2e;--muted-foreground:#949494;--primary:#e6e6e6;--primary-foreground:#141414;--ring:#949494;--lh-error:#e5534b}
@font-face{font-family:"lh-cmu";src:url("/fonts/cmunbx.ttf") format("truetype");font-weight:700;font-display:swap}
*{box-sizing:border-box}
html,body{height:100%;margin:0}
body{background:var(--background);color:var(--foreground);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;-webkit-text-size-adjust:100%;
padding:max(1.5rem,env(safe-area-inset-top)) max(1.5rem,env(safe-area-inset-right)) max(1.5rem,env(safe-area-inset-bottom)) max(1.5rem,env(safe-area-inset-left));
display:flex;align-items:center;justify-content:center;min-height:100dvh}
form{width:100%;max-width:22rem;display:flex;flex-direction:column;gap:.75rem;padding:1.5rem;background:var(--card);border:1px solid var(--border);border-radius:.75rem}
img{width:3rem;height:3rem;border-radius:.7rem;align-self:center}
h1{font-family:"lh-cmu",serif;font-size:1.5rem;font-weight:700;margin:.25rem 0 .5rem;text-align:center}
label{font-size:.75rem;color:var(--muted-foreground);text-transform:uppercase;letter-spacing:.1em}
input[type=password]{width:100%;font:inherit;font-size:1rem;color:inherit;background:var(--background);border:1px solid var(--border);border-radius:.375rem;padding:.625rem .75rem}
input[type=password]:focus-visible,button:focus-visible{outline:2px solid var(--ring);outline-offset:1px}
button{font:inherit;font-size:.875rem;cursor:pointer;margin-top:.25rem;padding:.625rem .75rem;border:0;border-radius:.375rem;background:var(--primary);color:var(--primary-foreground)}
p{margin:0;font-size:.75rem;line-height:1.5;color:var(--lh-error)}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
`.replace(/\n/g, "");

const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/** GET /sign-in. Outside hosted mode there is nothing to sign in to. */
export function signInPageResponse(request: Request, env: Env = process.env): Response {
	if (!hostedModeIn(env)) return notFound();
	const url = new URL(request.url);
	const next = safeNextPath(url.searchParams.get("next"));
	if (sessionValid(sessionFromCookieHeader(request.headers.get("cookie")), env)) return redirect(next);
	const error = passwordHashMalformed(env) ? PAGE_ERRORS.unavailable : PAGE_ERRORS[url.searchParams.get("error") ?? ""];
	const { mode, style, background } = themeAttributes();
	const html = `<!doctype html>
<html lang="en" class="${mode}" style="${escapeHTML(style)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="theme-color" content="${background}">
<title>Sign in · LearnHarness</title>
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<style>${PAGE_STYLE}</style>
</head>
<body>
<form method="post" action="/api/auth/sign-in">
<img src="/icons/icon-192.png" alt="">
<h1>LearnHarness</h1>
<input class="sr" type="text" name="username" value="owner" autocomplete="username" readonly tabindex="-1" aria-hidden="true">
<label for="password">Password</label>
<input id="password" type="password" name="password" autocomplete="current-password" maxlength="${MAX_PASSWORD_LENGTH}" required autofocus${error ? ' aria-describedby="error"' : ""}>
<input type="hidden" name="next" value="${escapeHTML(next)}">
${error ? `<p id="error" role="alert">${escapeHTML(error)}</p>\n` : ""}<button type="submit">Sign in</button>
</form>
</body>
</html>
`;
	return new Response(html, {
		headers: {
			...NO_STORE,
			"Content-Type": "text/html; charset=utf-8",
			"Content-Security-Policy": PAGE_CSP,
			// Not "no-referrer": browsers then send the form post with
			// `Origin: null`, which the same-origin write check refuses.
			"Referrer-Policy": "same-origin",
			"X-Content-Type-Options": "nosniff",
			"X-Frame-Options": "DENY",
		},
	});
}

interface Credentials { form: boolean; password: string; next: string }

/** A small bounded read: the body is a password, not an upload. */
async function readCredentials(request: Request): Promise<Credentials | undefined> {
	const type = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
	const form = type !== "application/json";
	if (Number(request.headers.get("content-length")) > MAX_SIGN_IN_BODY_BYTES) return;
	const reader = request.body?.getReader();
	if (!reader) return;
	const chunks: Uint8Array[] = [];
	let bytes = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		bytes += value.byteLength;
		if (bytes > MAX_SIGN_IN_BODY_BYTES) { void reader.cancel().catch(() => undefined); return; }
		chunks.push(value);
	}
	const text = Buffer.concat(chunks).toString("utf8");
	try {
		if (form) {
			if (type !== "application/x-www-form-urlencoded") return;
			const fields = new URLSearchParams(text);
			return { form, password: fields.get("password") ?? "", next: safeNextPath(fields.get("next")) };
		}
		const body = JSON.parse(text) as { password?: unknown; next?: unknown } | null;
		if (!body || typeof body !== "object") return;
		return { form, password: typeof body.password === "string" ? body.password : "", next: safeNextPath(typeof body.next === "string" ? body.next : null) };
	} catch { return; }
}

let checks: Promise<unknown> = Promise.resolve();
let waiting = 0;

/** POST /api/auth/sign-in. Form posts are answered with a redirect (back to
 * the page with a reason on failure); JSON posts with JSON. */
export async function signInResponse(request: Request, env: Env = process.env, throttle: SignInThrottle = signInThrottle): Promise<Response> {
	if (!hostedModeIn(env)) return notFound();
	const credentials = await readCredentials(request);
	if (!credentials) return Response.json({ error: "Send the password as a form or JSON field named password." }, { status: 400, headers: NO_STORE });
	const { form, next } = credentials;
	const back = (reason: string) => redirect(`${SIGN_IN_PATH}?error=${reason}${next === "/" ? "" : `&next=${encodeURIComponent(next)}`}`);
	const throttled = (seconds: number) => form ? back("wait")
		: Response.json({ error: "Too many attempts. Try again later.", retryAfter: seconds }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(seconds) } });

	const address = clientAddress(request.headers);
	if (throttle.retryAfter(address) > 0) return throttled(throttle.retryAfter(address));
	if (waiting >= MAX_WAITING_CHECKS) return throttled(1);
	waiting++;
	const turn = checks.then(async () => {
		// Requests that queued behind a wrong attempt meet the backoff it started.
		const seconds = throttle.retryAfter(address);
		if (seconds > 0) return { seconds };
		const ok = await verifyOwnerPassword(credentials.password, env as NodeJS.ProcessEnv);
		if (ok) throttle.succeeded(address); else throttle.failed(address);
		return { ok };
	}).finally(() => { waiting--; });
	checks = turn.catch(() => undefined);
	const outcome = await turn;
	if ("seconds" in outcome) return throttled(outcome.seconds!);
	if (!outcome.ok) return form ? back("invalid") : Response.json({ error: "That password is not correct." }, { status: 401, headers: NO_STORE });

	const cookie = sessionSetCookie(issueSession(env));
	if (form) return redirect(next, cookie);
	return Response.json({ ok: true, next }, { headers: { ...NO_STORE, "Set-Cookie": cookie } });
}

/** POST /api/auth/sign-out. Ends this browser's session on the server and
 * clears its cookie; other signed-in browsers stay signed in. */
export function signOutResponse(request: Request, env: Env = process.env): Response {
	if (!hostedModeIn(env)) return notFound();
	revokeSession(sessionFromCookieHeader(request.headers.get("cookie")), env);
	const cookie = sessionClearCookie();
	const type = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
	if (type === "application/x-www-form-urlencoded") return redirect(SIGN_IN_PATH, cookie);
	return Response.json({ ok: true }, { headers: { ...NO_STORE, "Set-Cookie": cookie } });
}
