import { androidStudy, studyRequestRefusal } from "@/src/server";
// Check the Android host capability here before reading the upload. The proxy
// would truncate the body of a notebook with many scanned pages.
export function POST(request: Request) {
	const refusal = studyRequestRefusal(request);
	if (refusal) return Response.json({ error: refusal }, { status: 403 });
	if (
		!request.headers.get("content-type")?.startsWith("multipart/form-data") ||
		Number(request.headers.get("content-length") ?? Infinity) > 100010000
	)
		return Response.json({ error: "Select a notebook under 100 MB." }, { status: 413 });
	return androidStudy(request);
}
