/** Settings → General → "Copy diagnostics" (src/server/diagnostics.ts). */
import { diagnosticsResponse } from "@/src/server";

export const dynamic = "force-dynamic";

export function GET(): Response {
	return diagnosticsResponse();
}
