/** POST /api/auth/sign-in (hosted mode): the owner password in, the session
 * cookie out. The response plumbing lives in src/server/hosted-auth-http.ts. */
import { signInResponse } from "@/src/server";

export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
	return signInResponse(request);
}
