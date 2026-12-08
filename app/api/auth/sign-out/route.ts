/** POST /api/auth/sign-out (hosted mode): ends this browser's session. */
import { signOutResponse } from "@/src/server";

export const dynamic = "force-dynamic";

export function POST(request: Request): Response {
	return signOutResponse(request);
}
