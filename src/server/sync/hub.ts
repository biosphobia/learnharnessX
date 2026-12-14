/**
 * The sync hub (docs/sync.md): the hosted server's side of sync. The hub's
 * own live data folder is the shared copy; this module adds what sync needs
 * beside it under `<data>/sync/`:
 *
 *   hub.json       linked devices (token hashes only), deletion markers,
 *                  who last wrote each record, the attached-file index
 *   staging/       uploaded content waiting for its commit
 *   recovery/      deleted or overwritten items, kept 30 days
 *   trash/         copies taken by the stores' deletion seam, turned into
 *                  recovery entries the next time a manifest is built
 *
 * Every change a device makes is one `commit` that names the revision it
 * replaces. The check and the write are one synchronous block, so two
 * devices pushing at once cannot overwrite each other: the second is told
 * the record changed and merges again.
 */

import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { SyncLinkedDevice, SyncRecoveryEntry } from "../../core/sync.ts";
import { writeFileAtomicSync } from "../../store/atomic-write.ts";
import { canonicalJson, ledgerLines, ledgerText, lineHash, partsHash, sameParts, sha256, type Parts } from "./merge.ts";
import {
	ALL_DOCS, CHUNK_BYTES, Replica, SETTINGS_DOC, chatTitle, isJsonDoc, isLedgerDoc, primaryPart, recordFiles, recordKeyOfFile,
	type SyncEnv, type TrashEntry,
} from "./replica.ts";

export const RECOVERY_DAYS = 30;
const RECOVERY_MS = RECOVERY_DAYS * 24 * 60 * 60 * 1000;
const STAGING_MS = 24 * 60 * 60 * 1000;
const LINK_WINDOW_MS = 10 * 60 * 1000;
const LINK_MAX_FAILURES = 5;
/** How the hub's own edits are named in conflict copies and recovery. */
export const HUB_NAME = "Web";

interface HubDevice {
	name: string;
	tokenHash: string;
	createdAt: string;
	lastSyncAt: string | null;
	revokedAt?: string;
}

interface Tombstone {
	parts: Parts;
	at: string;
	by: string;
}

interface HubState {
	version: 1;
	hubId: string;
	devices: Record<string, HubDevice>;
	/** Who wrote the revision a record currently has. A record whose revision is not listed was changed on the hub itself. */
	writers: Record<string, { rev: string; by: string }>;
	tombstones: Record<string, Tombstone>;
	/** Deliberately deleted ledger lines, by ledger and line hash. */
	lineTombstones: Record<string, Record<string, string>>;
	/** Attached files by the path written in messages. `file` is where the hub keeps the bytes. */
	attachments: Record<string, { hash: string; size: number; by: string; file: string }>;
	/** Attachment paths per chat file hash, so unchanged sessions are not parsed again. */
	refs: Record<string, string[]>;
}

export interface Manifest {
	hubId: string;
	schema: { protocol: number; chat: number; graph: number };
	digest: string;
	records: Record<string, { parts: Parts; by: string; busy?: true }>;
	tombstones: Record<string, Tombstone>;
	docs: Record<string, string | null>;
	lineTombstones: Record<string, string[]>;
	attachments: Record<string, { hash: string; size: number }>;
	limits: { chunkBytes: number; maxAttachmentBytes: number };
}

export type RecoveryEntry = SyncRecoveryEntry;

export type CommitOp =
	| { op: "put"; key: string; parts: Record<string, string | null>; ifMatch: Parts | null; keepPrevious?: boolean }
	| { op: "delete"; key: string; ifMatch: Parts | null; content?: Record<string, string> }
	| { op: "doc"; name: string; blob: string; ifMatch: string | null; removedLines?: string[]; keepPrevious?: boolean }
	| { op: "attach"; path: string; blob: string };

export type CommitResult =
	| { ok: true; hash?: string }
	| { ok: false; status: number; error: "changed" | "busy" | "missing-blob" | "invalid" | "corrupt"; detail?: string };

const SHA = /^[a-f0-9]{64}$/;

export class Hub {
	readonly replica: Replica;
	private readonly env: SyncEnv;
	private readonly verifyPassword: (password: string) => Promise<boolean>;
	private state: HubState | null = null;
	private linkFailures: number[] = [];

	constructor(env: SyncEnv, verifyPassword: (password: string) => Promise<boolean>) {
		this.env = env;
		this.replica = new Replica(env);
		this.verifyPassword = verifyPassword;
	}

	// ─── state ───────────────────────────────────────────────────────────────

	private get file(): string {
		return this.replica.syncPath("hub.json");
	}

	private load(): HubState {
		if (this.state) return this.state;
		try {
			this.state = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ this.file, "utf-8")) as HubState;
		} catch (error) {
			// A hub.json that exists but cannot be read must not be replaced by an
			// empty one: that would forget every device and every deletion marker.
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("The sync hub's state file cannot be read. Repair or remove data/sync/hub.json.");
			this.state = { version: 1, hubId: randomUUID(), devices: {}, writers: {}, tombstones: {}, lineTombstones: {}, attachments: {}, refs: {} };
		}
		return this.state;
	}

	private save(): void {
		if (!this.state) return;
		fs.mkdirSync(/* turbopackIgnore: true */ this.replica.syncDir, { recursive: true });
		writeFileAtomicSync(this.file, JSON.stringify(this.state, null, "\t"));
	}

	/** True once the hub has ever been linked: only then does it keep its own state files. */
	get active(): boolean {
		return this.state !== null || fs.existsSync(/* turbopackIgnore: true */ this.file);
	}

	private iso(): string {
		return new Date(this.env.now()).toISOString();
	}

	// ─── devices ─────────────────────────────────────────────────────────────

	/** Create a device after checking the owner password. Failed attempts are throttled for everyone together: there is one owner. */
	async link(password: unknown, name: unknown): Promise<{ ok: true; deviceId: string; token: string; hubId: string } | { ok: false; status: number; error: string }> {
		const now = this.env.now();
		this.linkFailures = this.linkFailures.filter((at) => now - at < LINK_WINDOW_MS);
		if (this.linkFailures.length >= LINK_MAX_FAILURES) {
			return { ok: false, status: 429, error: "Too many failed attempts. Try again in a few minutes." };
		}
		if (typeof password !== "string" || !password || !(await this.verifyPassword(password))) {
			this.linkFailures.push(now);
			return { ok: false, status: 401, error: "The password is not correct." };
		}
		const state = this.load();
		const deviceId = randomUUID();
		const secret = randomBytes(32).toString("base64url");
		const label = typeof name === "string" && name.trim() ? name.trim().slice(0, 60) : "Device";
		state.devices[deviceId] = { name: label, tokenHash: sha256(secret), createdAt: this.iso(), lastSyncAt: null };
		this.save();
		return { ok: true, deviceId, token: `${deviceId}.${secret}`, hubId: state.hubId };
	}

	/** The device a bearer token belongs to, or null (unknown, malformed, or revoked). */
	authenticate(authorization: string | null): { id: string; name: string } | null {
		if (!this.active) return null;
		const match = /^Bearer ([0-9a-f-]{36})\.([A-Za-z0-9_-]{20,})$/.exec(authorization ?? "");
		if (!match) return null;
		const device = this.load().devices[match[1]!];
		if (!device || device.revokedAt) return null;
		const supplied = Buffer.from(sha256(match[2]!));
		const expected = Buffer.from(device.tokenHash);
		return supplied.length === expected.length && timingSafeEqual(supplied, expected) ? { id: match[1]!, name: device.name } : null;
	}

	devices(): SyncLinkedDevice[] {
		if (!this.active) return [];
		return Object.entries(this.load().devices).filter(([, device]) => !device.revokedAt)
			.map(([id, device]) => ({ id, name: device.name, createdAt: device.createdAt, lastSyncAt: device.lastSyncAt }));
	}

	/** Revoking keeps the entry (names in recovery stay meaningful) and drops the token hash. */
	revoke(deviceId: string): boolean {
		if (!this.active) return false;
		const device = this.load().devices[deviceId];
		if (!device || device.revokedAt) return false;
		device.revokedAt = this.iso();
		device.tokenHash = "";
		this.save();
		return true;
	}

	markSynced(deviceId: string): void {
		const device = this.load().devices[deviceId];
		if (!device) return;
		device.lastSyncAt = this.iso();
		this.save();
	}

	// ─── manifest ────────────────────────────────────────────────────────────

	manifest(): Manifest {
		const state = this.load();
		this.absorbTrash();
		this.purgeExpired();
		this.registerOwnAttachments();
		const records: Manifest["records"] = {};
		for (const [key, parts] of this.replica.scanRecords()) {
			const writer = state.writers[key];
			records[key] = {
				parts,
				by: writer && writer.rev === partsHash(parts) ? writer.by : HUB_NAME,
				...(key.startsWith("session/") && this.env.isBusy(key.slice(8)) ? { busy: true as const } : {}),
			};
		}
		const tombstones: Manifest["tombstones"] = {};
		for (const [key, tombstone] of Object.entries(state.tombstones)) if (!records[key]) tombstones[key] = tombstone;
		const docs: Manifest["docs"] = {};
		for (const name of ALL_DOCS) {
			const doc = this.replica.readDoc(name);
			docs[name] = doc.corrupt ? "corrupt" : this.replica.docHash(name, doc.text);
		}
		const lineTombstones = Object.fromEntries(Object.entries(state.lineTombstones).map(([name, lines]) => [name, Object.keys(lines).sort()]));
		const attachments = Object.fromEntries(Object.entries(state.attachments).map(([p, entry]) => [p, { hash: entry.hash, size: entry.size }]));
		const body = { records, tombstones, docs, lineTombstones, attachments };
		this.save();
		return {
			hubId: state.hubId,
			schema: this.replica.schema(),
			digest: sha256(canonicalJson(body)),
			...body,
			limits: { chunkBytes: CHUNK_BYTES, maxAttachmentBytes: this.env.maxAttachmentBytes },
		};
	}

	/** Turn the deletion seam's copies into deletion markers and recovery entries. */
	private absorbTrash(): void {
		const state = this.load();
		for (const entry of this.replica.trash()) {
			const tracked = recordKeyOfFile(entry.rel);
			if (tracked) {
				// The seam copies before the store deletes; if the file is still
				// there the deletion did not happen.
				if (tracked.part === primaryPart(tracked.key) && !fs.existsSync(/* turbopackIgnore: true */ this.replica.abs(entry.rel))) {
					const files = trashFiles(entry, tracked.key);
					const parts = Object.fromEntries(Object.entries(files).map(([part, file]) => [part, sha256(fs.readFileSync(/* turbopackIgnore: true */ file))]));
					this.recover(kindOfKey(tracked.key), tracked.key, titleOf(tracked.key, files), "deleted", HUB_NAME, files);
					state.tombstones[tracked.key] = { parts, at: entry.at || this.iso(), by: HUB_NAME };
					delete state.writers[tracked.key];
				}
			} else if (isLedgerDoc(entry.rel)) {
				this.removeLines(entry.rel, this.replica.removedLedgerLines(entry), HUB_NAME);
			} else if (entry.rel === "graph/sources.json") {
				this.recoverRemovedSources(readJsonFile(path.join(/* turbopackIgnore: true */ entry.dir, "file")), readJsonFile(this.replica.abs(entry.rel)), HUB_NAME);
			}
			this.replica.dropTrash(entry);
		}
	}

	private removeLines(doc: string, lines: string[], by: string): void {
		if (!lines.length) return;
		const state = this.load();
		const marks = (state.lineTombstones[doc] ??= {});
		for (const line of lines) marks[lineHash(line)] = this.iso();
		this.recover("graph-lines", doc, `${lines.length} knowledge map ${lines.length === 1 ? "entry" : "entries"} (${path.basename(doc, ".jsonl")})`, "deleted", by, {}, { lines: ledgerText(lines) });
	}

	private recoverRemovedSources(before: Record<string, unknown> | null, after: Record<string, unknown> | null, by: string): void {
		for (const [id, record] of Object.entries(before ?? {})) {
			if (after && Object.hasOwn(after, id)) continue;
			const filePath = (record as { filePath?: unknown } | null)?.filePath;
			this.recover("source", id, typeof filePath === "string" ? path.basename(filePath) : id, "deleted", by, {}, { record: JSON.stringify(record) });
		}
	}

	/** The hub's own attached files (browser uploads) join the index so devices can fetch them. */
	private registerOwnAttachments(): void {
		const state = this.load();
		const references = new Set(this.replica.sourceReferences());
		const live = new Set<string>();
		for (const key of this.replica.scanRecords().keys()) {
			if (!key.startsWith("session/")) continue;
			const rel = recordFiles(key)!.chat!;
			const hash = this.replica.hashFile(rel);
			if (!hash) continue;
			live.add(hash);
			for (const reference of (state.refs[hash] ??= this.replica.sessionReferences(rel))) references.add(reference);
		}
		for (const hash of Object.keys(state.refs)) if (!live.has(hash)) delete state.refs[hash];
		for (const reference of references) {
			for (const { path: original, file } of this.replica.referencedFiles(reference).files) {
				const stat = fs.statSync(/* turbopackIgnore: true */ file, { throwIfNoEntry: false });
				if (!stat || stat.size > this.env.maxAttachmentBytes) continue;
				const seen = this.attachmentHashes.get(file);
				const hash = seen && seen.s === stat.size && seen.m === stat.mtimeMs ? seen.h : sha256(fs.readFileSync(/* turbopackIgnore: true */ file));
				this.attachmentHashes.set(file, { s: stat.size, m: stat.mtimeMs, h: hash });
				if (state.attachments[original]?.hash === hash && fs.existsSync(/* turbopackIgnore: true */ state.attachments[original]!.file)) continue;
				state.attachments[original] = { hash, size: stat.size, by: HUB_NAME, file };
			}
		}
	}

	/** In memory only: hashes of the hub's own attached files while size and mtime are unchanged. */
	private attachmentHashes = new Map<string, { s: number; m: number; h: string }>();

	// ─── reading content ─────────────────────────────────────────────────────

	/** A file to send to a device, opened so a concurrent rename cannot change what is read. */
	open(query: URLSearchParams): { fd: number; size: number } | { text: string } | null {
		const doc = query.get("doc");
		if (doc !== null) {
			if (!ALL_DOCS.includes(doc)) return null;
			const text = this.replica.readDoc(doc).text;
			return text === null ? null : { text };
		}
		let file: string | null = null;
		const attachment = query.get("attachment");
		const key = query.get("key");
		if (attachment !== null) file = this.load().attachments[attachment]?.file ?? null;
		else if (key !== null) {
			const rel = recordFiles(key)?.[query.get("part") ?? ""];
			file = rel ? this.replica.abs(rel) : null;
		}
		if (!file) return null;
		try {
			const fd = fs.openSync(/* turbopackIgnore: true */ file, "r");
			return { fd, size: fs.fstatSync(fd).size };
		} catch { return null; }
	}

	// ─── staging uploads ─────────────────────────────────────────────────────

	private staged(hash: string): string {
		return this.replica.syncPath("staging", hash);
	}

	uploadStatus(hash: string): { received: number; complete: boolean } {
		if (fs.existsSync(/* turbopackIgnore: true */ this.staged(hash))) return { received: fs.statSync(/* turbopackIgnore: true */ this.staged(hash)).size, complete: true };
		return { received: fs.statSync(/* turbopackIgnore: true */ `${this.staged(hash)}.part`, { throwIfNoEntry: false })?.size ?? 0, complete: false };
	}

	/** Append one chunk. A chunk at the wrong offset changes nothing and reports where to resume. */
	uploadChunk(hash: string, offset: number, chunk: Uint8Array, last: boolean): { received: number; complete: boolean } | { error: string } {
		if (!SHA.test(hash)) return { error: "invalid" };
		const status = this.uploadStatus(hash);
		if (status.complete) return status;
		if (offset !== status.received) return status;
		const part = `${this.staged(hash)}.part`;
		fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(part), { recursive: true });
		fs.appendFileSync(/* turbopackIgnore: true */ part, chunk);
		if (!last) return { received: offset + chunk.length, complete: false };
		const digest = createHash("sha256");
		const fd = fs.openSync(/* turbopackIgnore: true */ part, "r");
		try {
			const buffer = Buffer.allocUnsafe(1024 * 1024);
			for (let read = fs.readSync(fd, buffer); read > 0; read = fs.readSync(fd, buffer)) digest.update(buffer.subarray(0, read));
			fs.fsyncSync(fd);
		} finally { fs.closeSync(fd); }
		if (digest.digest("hex") !== hash) {
			fs.rmSync(/* turbopackIgnore: true */ part, { force: true });
			return { error: "The uploaded content does not match its hash." };
		}
		fs.renameSync(/* turbopackIgnore: true */ part, this.staged(hash));
		return { received: offset + chunk.length, complete: true };
	}

	// ─── commits ─────────────────────────────────────────────────────────────

	/** Apply one change from a device. Synchronous from the revision check to the last write. */
	commit(device: { name: string }, op: CommitOp): CommitResult {
		const invalid = (detail: string): CommitResult => ({ ok: false, status: 400, error: "invalid", detail });
		if (!op || typeof op !== "object") return invalid("body");
		if (op.op === "put") return this.commitPut(device, op);
		if (op.op === "delete") return this.commitDelete(device, op);
		if (op.op === "doc") return this.commitDoc(device, op);
		if (op.op === "attach") return this.commitAttach(device, op);
		return invalid("op");
	}

	/** Uploaded content is dropped once its commit is applied; a repeated commit is recognised by what the hub already holds. */
	private unstage(hashes: string[]): void {
		for (const hash of hashes) if (SHA.test(hash)) fs.rmSync(/* turbopackIgnore: true */ this.staged(hash), { force: true });
	}

	private missingBlobs(hashes: Array<string | null | undefined>): CommitResult | null {
		const missing = hashes.filter((hash): hash is string => typeof hash === "string" && !(SHA.test(hash) && fs.existsSync(/* turbopackIgnore: true */ this.staged(hash))));
		return missing.length ? { ok: false, status: 404, error: "missing-blob", detail: missing.join(",") } : null;
	}

	private commitPut(device: { name: string }, op: Extract<CommitOp, { op: "put" }>): CommitResult {
		const files = recordFiles(op.key);
		if (!files || !op.parts || typeof op.parts !== "object" || Object.keys(op.parts).some((part) => !files[part])) {
			return { ok: false, status: 400, error: "invalid", detail: "key or parts" };
		}
		const state = this.load();
		const current = this.replica.recordPartsFresh(op.key);
		const next: Parts = { ...(current ?? {}) };
		for (const [part, hash] of Object.entries(op.parts)) {
			if (hash === null) delete next[part];
			else next[part] = hash;
		}
		if (!next[primaryPart(op.key)]) return { ok: false, status: 400, error: "invalid", detail: "primary part" };
		if (current && sameParts(current, next)) {
			// Already applied (a repeated request).
			if (state.writers[op.key]?.rev !== partsHash(next)) state.writers[op.key] = { rev: partsHash(next), by: device.name };
			delete state.tombstones[op.key];
			this.save();
			return { ok: true };
		}
		if (!sameParts(current, op.ifMatch)) return { ok: false, status: 409, error: "changed" };
		if (op.key.startsWith("session/") && this.env.isBusy(op.key.slice(8))) return { ok: false, status: 409, error: "busy" };
		const changed = Object.entries(op.parts).filter(([part, hash]) => hash !== null && hash !== current?.[part]) as Array<[string, string]>;
		const missing = this.missingBlobs(changed.map(([, hash]) => hash));
		if (missing) return missing;
		const removed = Object.entries(op.parts).filter(([part, hash]) => hash === null && current?.[part]);
		if (current && (op.keepPrevious || removed.length)) {
			const kept = Object.fromEntries(Object.entries(files).filter(([part]) => current[part] && (op.keepPrevious || op.parts[part] === null)).map(([part, rel]) => [part, this.replica.abs(rel)]));
			this.recover(kindOfKey(op.key), op.key, titleOf(op.key, kept), "overwritten", state.writers[op.key]?.rev === partsHash(current) ? state.writers[op.key]!.by : HUB_NAME, kept);
		}
		const sources: Record<string, string | null> = {};
		for (const [part, hash] of changed) {
			// Copied, not moved: the same staged content may serve two parts or a retry.
			const temp = this.replica.tempFile();
			fs.copyFileSync(/* turbopackIgnore: true */ this.staged(hash), temp);
			sources[part] = temp;
		}
		for (const [part] of removed) sources[part] = null;
		if (!this.replica.applyRecord(op.key, current, sources)) return { ok: false, status: 409, error: "changed" };
		state.writers[op.key] = { rev: partsHash(next), by: device.name };
		delete state.tombstones[op.key];
		this.save();
		this.unstage(changed.map(([, hash]) => hash));
		this.announce(op.key);
		return { ok: true };
	}

	private commitDelete(device: { name: string }, op: Extract<CommitOp, { op: "delete" }>): CommitResult {
		const files = recordFiles(op.key);
		if (!files) return { ok: false, status: 400, error: "invalid", detail: "key" };
		const state = this.load();
		const content = op.content && typeof op.content === "object" ? op.content : undefined;
		const missing = this.missingBlobs(Object.values(content ?? {}));
		if (missing) return missing;
		const current = this.replica.recordPartsFresh(op.key);
		const contentFiles = Object.fromEntries(Object.entries(content ?? {}).filter(([part]) => files[part]).map(([part, hash]) => [part, this.staged(hash)]));
		const keepContent = () => {
			if (Object.keys(contentFiles).length) this.recover(kindOfKey(op.key), op.key, titleOf(op.key, contentFiles), "deleted", device.name, contentFiles);
		};
		if (!current) {
			if (!state.tombstones[op.key]) {
				keepContent();
				state.tombstones[op.key] = { parts: content ?? {}, at: this.iso(), by: device.name };
				this.save();
			}
			this.unstage(Object.values(content ?? {}));
			return { ok: true };
		}
		if (!sameParts(current, op.ifMatch)) {
			// Changed on another device after this deletion: the changed version stays.
			// What the deleting device had is still kept in recovery.
			if (!sameParts(current, content ?? null)) keepContent();
			this.unstage(Object.values(content ?? {}));
			return { ok: false, status: 409, error: "changed" };
		}
		if (op.key.startsWith("session/") && this.env.isBusy(op.key.slice(8))) return { ok: false, status: 409, error: "busy" };
		const live = Object.fromEntries(Object.entries(files).filter(([part]) => current[part]).map(([part, rel]) => [part, this.replica.abs(rel)]));
		// The deleting device's last version when it sent one, else the hub's copy.
		const kept = Object.keys(contentFiles).length ? contentFiles : live;
		this.recover(kindOfKey(op.key), op.key, titleOf(op.key, kept), "deleted", device.name, kept);
		if (!this.replica.applyRecord(op.key, current, Object.fromEntries(Object.keys(current).map((part) => [part, null])))) {
			return { ok: false, status: 409, error: "changed" };
		}
		state.tombstones[op.key] = { parts: current, at: this.iso(), by: device.name };
		delete state.writers[op.key];
		this.save();
		this.unstage(Object.values(content ?? {}));
		this.announce(op.key);
		return { ok: true };
	}

	private commitDoc(device: { name: string }, op: Extract<CommitOp, { op: "doc" }>): CommitResult {
		if (!ALL_DOCS.includes(op.name)) return { ok: false, status: 400, error: "invalid", detail: "name" };
		const missing = this.missingBlobs([op.blob]);
		if (missing) return missing;
		const incoming = fs.readFileSync(/* turbopackIgnore: true */ this.staged(op.blob), "utf-8");
		const incomingHash = this.replica.docHash(op.name, incoming);
		if (!incomingHash) return { ok: false, status: 400, error: "invalid", detail: "content" };
		const doc = this.replica.readDoc(op.name);
		if (doc.corrupt) return { ok: false, status: 409, error: "corrupt" };
		const currentText = doc.text;
		const currentHash = this.replica.docHash(op.name, currentText);
		const removedLines = isLedgerDoc(op.name) && Array.isArray(op.removedLines) ? op.removedLines.filter((line) => typeof line === "string" && line.trim()).map((line) => line.trim()) : [];
		if (currentHash !== incomingHash) {
			if (currentHash !== op.ifMatch) return { ok: false, status: 409, error: "changed" };
			if (op.keepPrevious && currentText !== null) {
				this.recover("doc", op.name, docTitle(op.name), "overwritten", this.load().writers[op.name]?.rev === currentHash ? this.load().writers[op.name]!.by : HUB_NAME, {}, { content: currentText });
			}
			if (op.name === "graph/sources.json") this.recoverRemovedSources(parseObject(currentText), parseObject(incoming), device.name);
			this.replica.writeDoc(op.name, incoming);
			this.load().writers[op.name] = { rev: incomingHash, by: device.name };
		}
		this.removeLines(op.name, removedLines.filter((line) => !this.load().lineTombstones[op.name]?.[lineHash(line)]), device.name);
		this.save();
		this.unstage([op.blob]);
		if (op.name.startsWith("graph/")) {
			this.env.emit("activity-changed", {});
			this.env.emit("sources-changed", {});
		}
		this.env.emit("sync-changed", { applied: op.name === SETTINGS_DOC ? "settings" : "graph" });
		// What the hub holds now: a build that does not know a preference key drops it on write.
		return { ok: true, hash: this.replica.docHash(op.name, this.replica.readDoc(op.name).text) ?? undefined };
	}

	private commitAttach(device: { name: string }, op: Extract<CommitOp, { op: "attach" }>): CommitResult {
		const target = typeof op.path === "string" ? this.replica.syncedAttachmentPath(op.path) : null;
		if (!target) return { ok: false, status: 400, error: "invalid", detail: "path" };
		const missing = this.missingBlobs([op.blob]);
		if (missing) return missing;
		const state = this.load();
		const size = fs.statSync(/* turbopackIgnore: true */ this.staged(op.blob)).size;
		if (size > this.env.maxAttachmentBytes) return { ok: false, status: 400, error: "invalid", detail: "too large" };
		if (state.attachments[op.path]?.hash !== op.blob || !fs.existsSync(/* turbopackIgnore: true */ state.attachments[op.path]!.file)) {
			fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(target), { recursive: true });
			const temp = `${target}.tmp-${randomUUID()}`;
			fs.copyFileSync(/* turbopackIgnore: true */ this.staged(op.blob), temp);
			fs.renameSync(/* turbopackIgnore: true */ temp, target);
			state.attachments[op.path] = { hash: op.blob, size, by: device.name, file: target };
			this.save();
		}
		this.unstage([op.blob]);
		return { ok: true };
	}

	private announce(key: string): void {
		if (key.startsWith("session/")) {
			this.env.emit("chats-changed", {});
			this.env.emit("record-changed", { chatId: key.slice(8) });
		}
		this.env.emit("sync-changed", { applied: key.split("/")[0]! });
	}

	// ─── recovery ────────────────────────────────────────────────────────────

	private recoveryDir(id: string): string {
		return this.replica.syncPath("recovery", id);
	}

	/** Keep copies (`files`: name → path to copy) and small texts for 30 days. */
	private recover(kind: RecoveryEntry["kind"], key: string, title: string, reason: RecoveryEntry["reason"], by: string, files: Record<string, string>, texts: Record<string, string> = {}): string {
		const now = this.env.now();
		const id = `${String(now).padStart(15, "0")}-${randomUUID().slice(0, 8)}`;
		const dir = this.recoveryDir(id);
		fs.mkdirSync(/* turbopackIgnore: true */ dir, { recursive: true });
		for (const [name, file] of Object.entries(files)) fs.copyFileSync(/* turbopackIgnore: true */ file, path.join(/* turbopackIgnore: true */ dir, name));
		for (const [name, text] of Object.entries(texts)) fs.writeFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, name), text);
		const entry: RecoveryEntry = { id, kind, key, title, reason, by, at: new Date(now).toISOString(), expiresAt: new Date(now + RECOVERY_MS).toISOString() };
		// meta.json last: an entry without it is an interrupted copy and is never listed.
		writeFileAtomicSync(path.join(/* turbopackIgnore: true */ dir, "meta.json"), JSON.stringify(entry, null, "\t"));
		return id;
	}

	recovery(): RecoveryEntry[] {
		const out: RecoveryEntry[] = [];
		let names: string[];
		try { names = fs.readdirSync(/* turbopackIgnore: true */ this.replica.syncPath("recovery")); } catch { return out; }
		for (const name of names.sort().reverse()) {
			try { out.push(JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ this.recoveryDir(name), "meta.json"), "utf-8")) as RecoveryEntry); } catch { /* interrupted copy */ }
		}
		return out;
	}

	private purgeExpired(): void {
		const now = this.env.now();
		for (const entry of this.recovery()) {
			if (Date.parse(entry.expiresAt) <= now) fs.rmSync(/* turbopackIgnore: true */ this.recoveryDir(entry.id), { recursive: true, force: true });
		}
		for (const name of safeList(this.replica.syncPath("staging"))) {
			const file = this.replica.syncPath("staging", name);
			if (now - (fs.statSync(/* turbopackIgnore: true */ file, { throwIfNoEntry: false })?.mtimeMs ?? now) > STAGING_MS) fs.rmSync(/* turbopackIgnore: true */ file, { force: true });
		}
	}

	/** Put a recovered item back into the live data. Devices receive it at their next sync. */
	restore(id: string): { ok: true } | { ok: false; error: string } {
		const entry = this.recovery().find((candidate) => candidate.id === id);
		if (!entry) return { ok: false, error: "That item is no longer in recovery." };
		const state = this.load();
		const dir = this.recoveryDir(id);
		const copyOf = (name: string): string | null => {
			const file = path.join(/* turbopackIgnore: true */ dir, name);
			if (!fs.existsSync(/* turbopackIgnore: true */ file)) return null;
			const temp = this.replica.tempFile();
			fs.copyFileSync(/* turbopackIgnore: true */ file, temp);
			return temp;
		};
		if (entry.kind === "session" || entry.kind === "theme" || entry.kind === "prompt") {
			const files = recordFiles(entry.key);
			if (!files) return { ok: false, error: "This item cannot be restored." };
			let key = entry.key;
			const current = this.replica.recordPartsFresh(key);
			if (current && entry.kind === "session") {
				// The session exists again (a changed version was kept): restore beside it.
				const restoredId = `${key.slice(8)}-r${sha256(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, "chat"))).slice(0, 8)}`;
				key = `session/${restoredId}`;
				if (!this.replica.recordPartsFresh(key)) {
					const record = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, "chat"), "utf-8")) as Record<string, unknown>;
					const chat = this.replica.writeTemp(JSON.stringify({ ...record, id: restoredId, title: `${String(record.title ?? "Untitled session")} (restored)` }, null, "\t"));
					const board = retargetBoard(path.join(/* turbopackIgnore: true */ dir, "board"), entry.key.slice(8), restoredId, this.replica);
					if (!this.replica.applyRecord(key, null, { ...(board ? { board } : {}), chat })) return { ok: false, error: "The session is in use. Try again in a moment." };
				}
			} else {
				if (current) this.recover(entry.kind, key, entry.title, "overwritten", HUB_NAME, Object.fromEntries(Object.entries(files).filter(([part]) => current[part]).map(([part, rel]) => [part, this.replica.abs(rel)])));
				const sources: Record<string, string | null> = {};
				for (const part of Object.keys(files)) {
					const temp = copyOf(part);
					if (temp) sources[part] = temp;
					else if (current?.[part]) sources[part] = null;
				}
				if (!this.replica.applyRecord(key, current, sources)) return { ok: false, error: "The item is in use. Try again in a moment." };
			}
			delete state.tombstones[entry.key];
			delete state.writers[key];
			this.announce(key);
		} else if (entry.kind === "graph-lines") {
			const lines = ledgerLines(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, "lines"), "utf-8"));
			const current = ledgerLines(this.replica.readDoc(entry.key).text ?? "");
			const present = new Set(current.map(lineHash));
			this.replica.writeDoc(entry.key, ledgerText([...current, ...lines.filter((line) => !present.has(lineHash(line)))]));
			for (const line of lines) delete state.lineTombstones[entry.key]?.[lineHash(line)];
			this.env.emit("activity-changed", {});
		} else if (entry.kind === "source") {
			const doc = this.replica.readDoc("graph/sources.json");
			if (doc.corrupt) return { ok: false, error: "The sources file cannot be read." };
			const map = parseObject(doc.text) ?? {};
			if (!Object.hasOwn(map, entry.key)) {
				map[entry.key] = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, "record"), "utf-8"));
				this.replica.writeDoc("graph/sources.json", JSON.stringify(map));
			}
			this.env.emit("sources-changed", {});
		} else {
			const doc = this.replica.readDoc(entry.key);
			if (doc.corrupt) return { ok: false, error: "The current file cannot be read." };
			if (doc.text !== null) this.recover("doc", entry.key, entry.title, "overwritten", HUB_NAME, {}, { content: doc.text });
			this.replica.writeDoc(entry.key, fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, "content"), "utf-8"));
			delete state.writers[entry.key];
			if (entry.key.startsWith("graph/")) this.env.emit("activity-changed", {});
		}
		this.save();
		fs.rmSync(/* turbopackIgnore: true */ dir, { recursive: true, force: true });
		this.env.emit("sync-changed", { applied: "restore" });
		return { ok: true };
	}
}

function kindOfKey(key: string): "session" | "theme" | "prompt" {
	return key.startsWith("session/") ? "session" : key.startsWith("theme/") ? "theme" : "prompt";
}

function titleOf(key: string, files: Record<string, string>): string {
	if (key.startsWith("session/")) return (files.chat ? chatTitle(files.chat) : null) ?? key.slice(8);
	if (key.startsWith("theme/")) {
		try { return String((JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ files.file!, "utf-8")) as { name?: unknown }).name ?? key.slice(6)); } catch { return key.slice(6); }
	}
	return key.slice(7);
}

function docTitle(name: string): string {
	return name === SETTINGS_DOC ? "Preferences" : name === "graph/positions.json" ? "Knowledge map layout" : name === "graph/render-settings.json" ? "Knowledge map display settings"
		: name === "graph/sources.json" ? "Imported notes list" : name === "graph/source-organization.json" ? "Source folders and names" : name;
}

function trashFiles(entry: TrashEntry, key: string): Record<string, string> {
	const files: Record<string, string> = { [primaryPart(key)]: path.join(/* turbopackIgnore: true */ entry.dir, "file") };
	if (fs.existsSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ entry.dir, "board"))) files.board = path.join(/* turbopackIgnore: true */ entry.dir, "board");
	return files;
}

function readJsonFile(file: string): Record<string, unknown> | null {
	try { return parseObject(fs.readFileSync(/* turbopackIgnore: true */ file, "utf-8")); } catch { return null; }
}

function parseObject(text: string | null): Record<string, unknown> | null {
	if (text === null) return null;
	try {
		const parsed: unknown = JSON.parse(text);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
	} catch { return null; }
}

function safeList(dir: string): string[] {
	try { return fs.readdirSync(/* turbopackIgnore: true */ dir); } catch { return []; }
}

/** A board copy for a session stored under a new id. The file is copied as is; a top-level field holding the old session id follows the new one. */
export function retargetBoard(source: string, fromId: string, toId: string, replica: Replica): string | null {
	let text: string;
	try { text = fs.readFileSync(/* turbopackIgnore: true */ source, "utf-8"); } catch { return null; }
	try {
		const board = JSON.parse(text) as Record<string, unknown>;
		let touched = false;
		for (const field of ["chatId", "sessionId", "id"]) {
			if (board[field] === fromId) { board[field] = toId; touched = true; }
		}
		if (touched) text = JSON.stringify(board, null, "\t");
	} catch { /* not JSON: copy the bytes unchanged */ }
	return replica.writeTemp(text);
}
