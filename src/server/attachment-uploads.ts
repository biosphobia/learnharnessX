/**
 * Attachments in hosted mode (docs/hosting.md). The desktop app never
 * uploads a file: the message carries its path and the agent reads it from
 * disk. A browser has no path to give, so the file is uploaded once, stored
 * in the server's Attachments folder, and that copy's absolute path goes into
 * the message, as on Android (android/.../Attachments.kt).
 *
 * The folder is `<home>/Attachments`: the home directory is where the agent's
 * read-only file tools start, so "ls" finds the folder without configuration.
 * The deployment puts the home directory on its persistent disk.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { ATTACHMENT_TOO_LARGE_MESSAGE, MAX_ATTACHMENT_BYTES } from "../../lib/attachment-upload-limits.ts";
import { hostedModeIn } from "./hosted-access.ts";

export function attachmentsDirectory(home: string = os.homedir()): string {
	return path.join(/* turbopackIgnore: true */ home, "Attachments");
}

const MAX_NAME_BYTES = 200;

function truncateToBytes(text: string, bytes: number): string {
	let out = "";
	let used = 0;
	for (const character of text) {
		used += Buffer.byteLength(character);
		if (used > bytes) break;
		out += character;
	}
	return out;
}

/** A single path segment: no separators, no traversal, no control or
 * direction-override characters, and short enough for any filesystem. The
 * extension survives truncation so the agent still sees the file type. */
export function safeAttachmentName(raw: string): string {
	const cleaned = raw.normalize("NFC")
		.replace(/[/\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "_")
		.trim().replace(/^\.+/, "").trim();
	if (!cleaned) return "file";
	if (Buffer.byteLength(cleaned) <= MAX_NAME_BYTES) return cleaned;
	const dot = cleaned.lastIndexOf(".");
	const extension = dot > 0 && Buffer.byteLength(cleaned.slice(dot)) <= 20 ? cleaned.slice(dot) : "";
	return `${truncateToBytes(cleaned.slice(0, cleaned.length - extension.length), MAX_NAME_BYTES - Buffer.byteLength(extension)).trimEnd() || "file"}${extension}`;
}

export class AttachmentTooLargeError extends Error {}

/** Each upload gets its own new folder, so a name never replaces an earlier
 * file and the stored name is the one the learner picked. */
function uploadFolder(directory: string, now: Date): string {
	const stamp = now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
	const folder = path.join(/* turbopackIgnore: true */ directory, `${stamp}-${randomBytes(4).toString("hex")}`);
	fs.mkdirSync(/* turbopackIgnore: true */ directory, { recursive: true, mode: 0o700 });
	fs.mkdirSync(/* turbopackIgnore: true */ folder, { mode: 0o700 });
	return folder;
}

/** Streams the body to disk and returns the stored file's absolute path.
 * Nothing is left behind when the body is too large or the stream fails. */
export async function storeAttachment(
	name: string,
	body: ReadableStream<Uint8Array>,
	options: { directory?: string; maxBytes?: number; now?: Date } = {},
): Promise<{ path: string; bytes: number }> {
	const maxBytes = options.maxBytes ?? MAX_ATTACHMENT_BYTES;
	const folder = uploadFolder(options.directory ?? attachmentsDirectory(), options.now ?? new Date());
	const target = path.join(/* turbopackIgnore: true */ folder, safeAttachmentName(name));
	const reader = body.getReader();
	let bytes = 0;
	let handle: fs.promises.FileHandle | undefined;
	try {
		handle = await fs.promises.open(/* turbopackIgnore: true */ target, "wx", 0o600);
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			bytes += value.byteLength;
			if (bytes > maxBytes) throw new AttachmentTooLargeError();
			await handle.writeFile(value);
		}
		await handle.close();
		handle = undefined;
		return { path: target, bytes };
	} catch (error) {
		void reader.cancel().catch(() => undefined);
		await handle?.close().catch(() => undefined);
		await fs.promises.rm(/* turbopackIgnore: true */ folder, { recursive: true, force: true }).catch(() => undefined);
		throw error;
	}
}

const NO_STORE = { "Cache-Control": "no-store" };
const refuse = (status: number, error: string) => Response.json({ error }, { status, headers: NO_STORE });

/** POST /api/attachments?name=<file name>, the file's bytes as the body.
 * Hosted mode only; Proxy has already required the owner's session. */
export async function attachmentUploadResponse(request: Request, env: Record<string, string | undefined> = process.env, directory?: string): Promise<Response> {
	if (!hostedModeIn(env)) return refuse(404, "Not found");
	const name = new URL(request.url).searchParams.get("name");
	if (!name || name.length > 1024) return refuse(400, "Name the file with the name query parameter.");
	if (Number(request.headers.get("content-length")) > MAX_ATTACHMENT_BYTES) {
		void request.body?.cancel().catch(() => undefined);
		return refuse(413, ATTACHMENT_TOO_LARGE_MESSAGE);
	}
	if (!request.body) return refuse(400, "The request has no file.");
	try {
		const stored = await storeAttachment(name, request.body, { directory });
		return Response.json({ path: stored.path, name: path.basename(stored.path), bytes: stored.bytes }, { status: 201, headers: NO_STORE });
	} catch (error) {
		if (error instanceof AttachmentTooLargeError) return refuse(413, ATTACHMENT_TOO_LARGE_MESSAGE);
		console.error("[attachments] upload failed:", error);
		return refuse(500, "The file could not be saved.");
	}
}
