/**
 * The hub's device-facing HTTP surface, `/api/sync/**` (docs/sync.md). The
 * hosted server's access gate lets these paths through without the owner's
 * browser session, so every request authenticates itself here: `link` with
 * the owner password, everything else with the device's bearer token.
 *
 *   POST link               { password, name } → { deviceId, token, hubId }
 *   GET  manifest[?digest]  what the hub holds (hashes only)
 *   GET  file?key&part | ?doc | ?attachment   gzip stream of the content
 *   GET  upload/<sha256>    { received, complete } — where to resume
 *   PUT  upload/<sha256>?offset=N[&last=1]    one gzip chunk
 *   POST commit             one CommitOp (hub.ts) → 200 | 409 changed/busy | 404 missing-blob
 *   POST done               records the device's last-sync time
 *   POST unlink             the device revokes its own token
 */

import fs from "node:fs";
import zlib from "node:zlib";
import { Readable } from "node:stream";
import type { CommitOp, Hub } from "./hub.ts";
import { CHUNK_BYTES } from "./replica.ts";

const NO_STORE = { "Cache-Control": "no-store" };

function json(body: unknown, status = 200): Response {
	return Response.json(body, { status, headers: NO_STORE });
}

export async function handleHubRequest(hub: Hub, request: Request, segments: readonly string[]): Promise<Response> {
	const [action, argument] = segments;
	const method = request.method.toUpperCase();
	if (action === "link" && method === "POST") {
		const body = (await request.json().catch(() => null)) as { password?: unknown; name?: unknown } | null;
		const result = await hub.link(body?.password, body?.name);
		return result.ok ? json({ deviceId: result.deviceId, token: result.token, hubId: result.hubId }) : json({ error: result.error }, result.status);
	}
	const device = hub.authenticate(request.headers.get("authorization"));
	if (!device) return json({ error: "This device is not linked, or its access was revoked." }, 401);
	const url = new URL(request.url);

	if (action === "manifest" && method === "GET") {
		const manifest = hub.manifest();
		return json(url.searchParams.has("digest") ? { digest: manifest.digest, hubId: manifest.hubId } : manifest);
	}
	if (action === "file" && method === "GET") {
		const opened = hub.open(url.searchParams);
		if (!opened) return json({ error: "Not found" }, 404);
		const source = "text" in opened ? Readable.from([Buffer.from(opened.text, "utf-8")]) : fs.createReadStream(/* turbopackIgnore: true */ "", { fd: opened.fd, autoClose: true });
		return new Response(Readable.toWeb(source.pipe(zlib.createGzip())) as ReadableStream<Uint8Array>, {
			headers: { ...NO_STORE, "Content-Type": "application/octet-stream", "X-LH-Encoding": "gzip" },
		});
	}
	if (action === "upload" && argument && /^[a-f0-9]{64}$/.test(argument)) {
		if (method === "GET") return json(hub.uploadStatus(argument));
		if (method === "PUT") {
			const offset = Number(url.searchParams.get("offset"));
			if (!Number.isSafeInteger(offset) || offset < 0) return json({ error: "offset" }, 400);
			let chunk: Buffer;
			try {
				// maxOutputLength bounds what one small request can expand to.
				chunk = zlib.gunzipSync(Buffer.from(await request.arrayBuffer()), { maxOutputLength: CHUNK_BYTES });
			} catch { return json({ error: "The chunk could not be read." }, 400); }
			const result = hub.uploadChunk(argument, offset, chunk, url.searchParams.get("last") === "1");
			return "error" in result ? json({ error: result.error }, 422) : json(result);
		}
	}
	if (action === "commit" && method === "POST") {
		const op = (await request.json().catch(() => null)) as CommitOp | null;
		if (!op) return json({ error: "invalid" }, 400);
		const result = hub.commit(device, op);
		return result.ok ? json({ ok: true, hash: result.hash }) : json({ error: result.error, detail: result.detail }, result.status);
	}
	if (action === "done" && method === "POST") {
		hub.markSynced(device.id);
		return json({ ok: true });
	}
	if (action === "unlink" && method === "POST") {
		hub.revoke(device.id);
		return json({ ok: true });
	}
	return json({ error: "Not found" }, 404);
}
