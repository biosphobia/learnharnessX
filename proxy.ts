import { NextResponse, type NextRequest } from "next/server";
import { proxyDecision } from "./src/server/desktop-access.ts";

/** Protects API methods, including SSE and spending/settings routes. The one
 * streamed document route enforces the identical all-method request policy
 * inside its handler, avoiding Next's silently truncated Proxy body clone.
 * No public callback or worker bypass: legitimate self-HTTP still needs the capability.
 * Pages pass untouched except in hosted mode, where they need the owner's
 * session too (src/server/desktop-access.ts proxyDecision). */
export function proxy(request: NextRequest) {
	const decision = proxyDecision(request);
	if (decision.kind === "refuse") {
		return NextResponse.json(
			{ error: decision.error },
			{ status: decision.status, headers: { "Cache-Control": "no-store" } },
		);
	}
	if (decision.kind === "redirect") {
		// Next requires an absolute URL here and sends a same-origin redirect
		// to the browser as a path, so request.url's internal host never leaks.
		return NextResponse.redirect(new URL(decision.location, request.url), { status: 307, headers: { "Cache-Control": "no-store" } });
	}
	return NextResponse.next();
}

export const config = {
	// Keep /api itself covered; exempt only the exact streamed endpoint, not
	// the documents subtree or other plugin routes. Must remain static literals.
	// The last entry adds pages for hosted mode; build output under
	// /_next/static is never matched.
	matcher: ["/api", "/api/((?!plugins/[^/]+/documents/markdown/?$).*)", "/((?!api(?:/|$)|_next/static).*)"],
};
