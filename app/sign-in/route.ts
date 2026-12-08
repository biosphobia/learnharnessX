/** Hosted mode's sign-in page: one self-contained HTML document with no app
 * shell (src/server/hosted-auth-http.ts). 404 outside hosted mode. */
import { signInPageResponse } from "@/src/server";

export const dynamic = "force-dynamic";

export function GET(request: Request): Response {
	return signInPageResponse(request);
}
