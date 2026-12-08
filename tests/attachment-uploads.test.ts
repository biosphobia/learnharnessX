/**
 * Hosted-mode attachments (src/server/attachment-uploads.ts): a browser
 * upload becomes a file in the server's Attachments folder whose absolute
 * path flows through the same path pipeline as a desktop attachment.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { attachmentsDirectory, attachmentUploadResponse, AttachmentTooLargeError, safeAttachmentName, storeAttachment } from "../src/server/attachment-uploads.ts";
import { MAX_ATTACHMENT_BYTES } from "../lib/attachment-upload-limits.ts";
import { MAX_IMPORT_BYTES } from "../lib/notes-import-limits.ts";
import { quoteFilePath } from "../src/core/file-paths.ts";

const scratch = mkdtempSync(path.join(os.tmpdir(), "lh-attachments-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let counter = 0;
const directory = () => path.join(scratch, `Attachments-${counter++}`);
const HOSTED = { LH_HOSTED_PASSWORD_HASH: "scrypt$1024$8$1$c2FsdHNhbHQ=$aGFzaGhhc2hoYXNoaGFzaA==" };

function stream(...chunks: (string | Uint8Array)[]): ReadableStream<Uint8Array> {
	return new ReadableStream({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk);
			controller.close();
		},
	});
}

describe("attachment names", () => {
	it("keeps ordinary names, including spaces and non-Latin text", () => {
		for (const name of ["notes.pdf", "Lecture 3 (final).md", "Übung 4.txt", "講義ノート.pdf", "archive.tar.gz", "no-extension"]) {
			assert.equal(safeAttachmentName(name), name);
		}
	});

	it("reduces any input to one harmless path segment", () => {
		assert.equal(safeAttachmentName("../../etc/passwd"), "_.._etc_passwd");
		assert.equal(safeAttachmentName("..\\..\\windows\\system32"), "_.._windows_system32");
		assert.equal(safeAttachmentName("/absolute/path.txt"), "_absolute_path.txt");
		assert.equal(safeAttachmentName(".env"), "env");
		assert.equal(safeAttachmentName("...hidden"), "hidden");
		assert.equal(safeAttachmentName("a\nb\tc\x00d.txt"), "a_b_c_d.txt");
		assert.equal(safeAttachmentName(`invoice${String.fromCharCode(0x202e)}fdp.exe`), "invoice_fdp.exe", "no direction override");
		for (const empty of ["", "   ", ".", "..", "...", " . "]) assert.equal(safeAttachmentName(empty), "file", JSON.stringify(empty));
		for (const name of ["../../etc/passwd", "a/b", "a\\b", "..", ".hidden", "x\x00y"]) {
			const safe = safeAttachmentName(name);
			assert.equal(path.basename(safe), safe, name);
			assert.equal(/[/\\\x00-\x1f]/.test(safe) || safe.startsWith("."), false, name);
		}
	});

	it("shortens a very long name to fit any filesystem and keeps its extension", () => {
		const long = safeAttachmentName(`${"é".repeat(300)}.pdf`);
		assert.ok(Buffer.byteLength(long) <= 200);
		assert.ok(long.endsWith(".pdf"));
		assert.ok(Buffer.byteLength(safeAttachmentName("x".repeat(5000))) <= 200);
	});
});

describe("storing an upload", () => {
	it("lives in <home>/Attachments, like the Android app's folder", () => {
		assert.equal(attachmentsDirectory("/var/lib/learnharness/home"), path.join("/var/lib/learnharness/home", "Attachments"));
		assert.equal(attachmentsDirectory(), path.join(os.homedir(), "Attachments"));
	});

	it("streams the bytes into a new subfolder and returns an absolute path the message pipeline accepts", async () => {
		const root = directory();
		const stored = await storeAttachment("notes.md", stream("# Title\n", "body"), { directory: root, now: new Date(Date.UTC(2026, 11, 8, 9, 5, 7)) });
		assert.equal(path.isAbsolute(stored.path), true);
		assert.equal(stored.bytes, 12);
		assert.equal(readFileSync(stored.path, "utf8"), "# Title\nbody");
		assert.match(path.relative(root, stored.path), /^20261208-090507-[0-9a-f]{8}[/\\]notes\.md$/);
		assert.doesNotThrow(() => quoteFilePath(stored.path));
		if (process.platform !== "win32") {
			assert.equal(statSync(stored.path).mode & 0o777, 0o600);
			assert.equal(statSync(path.dirname(stored.path)).mode & 0o777, 0o700);
		}
	});

	it("never overwrites: the same name twice gives two files", async () => {
		const root = directory();
		const first = await storeAttachment("notes.md", stream("one"), { directory: root });
		const second = await storeAttachment("notes.md", stream("two"), { directory: root });
		assert.notEqual(first.path, second.path);
		assert.equal(readFileSync(first.path, "utf8"), "one");
		assert.equal(readFileSync(second.path, "utf8"), "two");
	});

	it("cannot be steered outside its folder by the name", async () => {
		const root = directory();
		for (const name of ["../../escape.txt", "/etc/cron.d/job", "..\\..\\escape.txt", ".."]) {
			const stored = await storeAttachment(name, stream("x"), { directory: root });
			assert.equal(path.dirname(path.dirname(stored.path)), root, name);
		}
		assert.equal(existsSync(path.join(scratch, "escape.txt")), false);
	});

	it("stops at the size cap and leaves nothing behind", async () => {
		const root = directory();
		await assert.rejects(storeAttachment("big.bin", stream(new Uint8Array(600), new Uint8Array(600)), { directory: root, maxBytes: 1000 }), AttachmentTooLargeError);
		assert.deepEqual(readdirSync(root), []);
		const exact = await storeAttachment("fits.bin", stream(new Uint8Array(1000)), { directory: root, maxBytes: 1000 });
		assert.equal(exact.bytes, 1000);
	});

	it("leaves nothing behind when the upload breaks off", async () => {
		const root = directory();
		const broken = new ReadableStream<Uint8Array>({
			start(controller) { controller.enqueue(new Uint8Array(10)); },
			pull(controller) { controller.error(new Error("connection lost")); },
		});
		await assert.rejects(storeAttachment("half.bin", broken, { directory: root }), /connection lost/);
		assert.deepEqual(readdirSync(root), []);
	});
});

describe("POST /api/attachments", () => {
	const upload = (query: string, init: RequestInit & { duplex?: string } = {}) => new Request(`https://learn.example.com/api/attachments${query}`, { method: "POST", duplex: "half", ...init });

	it("stores the body and answers 201 with the stored path", async () => {
		const root = directory();
		const response = await attachmentUploadResponse(upload("?name=Lecture%203.pdf", { body: stream("%PDF-1.7") }), HOSTED, root);
		assert.equal(response.status, 201);
		const body = await response.json() as { path: string; name: string; bytes: number };
		assert.equal(body.name, "Lecture 3.pdf");
		assert.equal(body.bytes, 8);
		assert.equal(path.dirname(path.dirname(body.path)), root);
		assert.equal(readFileSync(body.path, "utf8"), "%PDF-1.7");
	});

	it("sanitises the requested name", async () => {
		const root = directory();
		const response = await attachmentUploadResponse(upload(`?name=${encodeURIComponent("../../../etc/passwd")}`, { body: stream("x") }), HOSTED, root);
		const body = await response.json() as { path: string; name: string };
		assert.equal(body.name, "_.._.._etc_passwd");
		assert.equal(path.dirname(path.dirname(body.path)), root);
	});

	it("uses the 25 MiB allowance and refuses more, by declared or actual size", async () => {
		assert.equal(MAX_ATTACHMENT_BYTES, 25 * 1024 * 1024);
		assert.equal(MAX_ATTACHMENT_BYTES, MAX_IMPORT_BYTES);
		const root = directory();
		const declared = await attachmentUploadResponse(upload("?name=big.bin", { body: stream("x"), headers: { "content-length": String(MAX_ATTACHMENT_BYTES + 1) } }), HOSTED, root);
		assert.equal(declared.status, 413);
		const chunk = new Uint8Array(1024 * 1024);
		const actual = await attachmentUploadResponse(upload("?name=big.bin", { body: stream(...Array.from({ length: 26 }, () => chunk)) }), HOSTED, root);
		assert.equal(actual.status, 413);
		assert.deepEqual(await actual.json(), { error: "Too large. Max 25 MB per file." });
		assert.deepEqual(existsSync(root) ? readdirSync(root) : [], []);
	});

	it("needs a name and a body, and does not exist outside hosted mode", async () => {
		const root = directory();
		assert.equal((await attachmentUploadResponse(upload("", { body: stream("x") }), HOSTED, root)).status, 400);
		assert.equal((await attachmentUploadResponse(upload("?name=a.txt"), HOSTED, root)).status, 400);
		assert.equal((await attachmentUploadResponse(upload("?name=a.txt", { body: stream("x") }), {}, root)).status, 404);
		assert.equal(existsSync(root), false);
	});
});
