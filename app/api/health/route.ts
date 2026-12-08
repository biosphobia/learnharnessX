/** Liveness for a hosting platform's health check. Says only that the server
 * answers; in hosted mode it is the one API route that needs no session. */
export const dynamic = "force-dynamic";

export function GET(): Response {
	return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
