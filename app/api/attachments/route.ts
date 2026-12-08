/** POST /api/attachments?name=… (hosted mode): one file's bytes in, the
 * stored copy's absolute path out (src/server/attachment-uploads.ts). */
import { attachmentUploadResponse } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
	return attachmentUploadResponse(request);
}
