/**
 * One data folder as sync sees it (docs/sync.md): which records it holds,
 * their content hashes, and guarded reads and writes of their files. Shared
 * by the hub and by a device's sync client. Everything is addressed from
 * `env.dataDir`, never from config.ts, so the scenario tests can run a hub
 * and several devices in one process.
 *
 * Writing rule: a sync write happens in ONE synchronous block that re-reads
 * the target, checks it still has the bytes the decision was made on, and
 * replaces it with an atomic rename. The stores are synchronous too and the
 * server is one process, so a store write can never fall between the check
 * and the rename.
 *
 * Everything sync adds lives under `<data>/sync/`. Nothing there is created
 * until the device links or the hub is first used.
 */

import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { ServerEvents, ServerEventType } from "../../core/events.ts";
import { CURRENT_CHAT_VERSION } from "../../core/contracts/chat.ts";
import { CURRENT_GRAPH_FORMAT_VERSION } from "../../core/contracts/graph.ts";
import { isValidSegmentPath } from "../../core/prompt-segments.ts";
import { isBuiltinThemeId, isThemeId } from "../../core/themes.ts";
import { sanitizeUserSettings } from "../../core/settings.ts";
import { parseFilePaths, isDirectoryReference } from "../../core/file-paths.ts";
import { writeFileAtomicSync } from "../../store/atomic-write.ts";
import {
	canonicalJson, ledgerLines, ledgerText, lineHash, sha256, syncedPathComponents, syncedSettings, withSyncedSettings,
	type Parts,
} from "./merge.ts";

export const SYNC_PROTOCOL = 1;
/** Upload chunk size: well under the request body limit (next.config.ts proxyClientMaxBodySize). */
export const CHUNK_BYTES = 4 * 1024 * 1024;
export const DEFAULT_MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
/** A referenced folder is walked up to this many files (the Android folder import uses the same bound). */
export const MAX_FOLDER_FILES = 2000;

export interface SyncEnv {
	dataDir: string;
	/** The folder holding auth.json; the device token is stored beside it. */
	secretsDir: string;
	/** Where attached files live on this device; synced copies go to its `Synced` subfolder. */
	attachmentsDir: string;
	/** A turn or compaction is writing this session right now. */
	isBusy(chatId: string): boolean;
	emit<K extends ServerEventType>(type: K, payload: ServerEvents[K]): void;
	/** The file's canonical path if the existing file-access rules let the tutor read it, else null. */
	readablePath(file: string): string | null;
	/** Something exists at this absolute path on this device (fs.existsSync; separate so tests can keep several devices apart on one disk). */
	hasLocalFile(file: string): boolean;
	fetch: typeof fetch;
	now(): number;
	/** Suggested name for this device in the link form. */
	deviceName: string;
	maxAttachmentBytes: number;
}

export const LEDGER_DOCS = ["graph/nodes.jsonl", "graph/chains.jsonl", "graph/sessions.jsonl", "graph/coverage.jsonl"] as const;
export const JSON_DOCS = ["graph/sources.json", "graph/source-organization.json", "graph/positions.json", "graph/render-settings.json"] as const;
export const SETTINGS_DOC = "settings";
export const ALL_DOCS: readonly string[] = [...LEDGER_DOCS, ...JSON_DOCS, SETTINGS_DOC];
export const isLedgerDoc = (name: string): boolean => (LEDGER_DOCS as readonly string[]).includes(name);
export const isJsonDoc = (name: string): boolean => (JSON_DOCS as readonly string[]).includes(name);

const SESSION_ID = /^[A-Za-z0-9_-]+$/;
const TEMP_MARKER = ".tmp-";

/** The files of a record, by part name, relative to the data folder. Null for a key sync does not own. */
export function recordFiles(key: string): Record<string, string> | null {
	const slash = key.indexOf("/");
	const kind = key.slice(0, slash);
	const id = key.slice(slash + 1);
	if (kind === "session" && SESSION_ID.test(id)) return { chat: `chats/${id}.json`, board: `boards/${id}.json` };
	if (kind === "theme" && isThemeId(id) && !isBuiltinThemeId(id)) return { file: `themes/${id}.json` };
	if (kind === "prompt" && isValidSegmentPath(id)) return { file: `prompts/${id}` };
	return null;
}

/** The part without which the record does not exist. */
export const primaryPart = (key: string): string => (key.startsWith("session/") ? "chat" : "file");

/** The record a data-folder file belongs to, if any. */
export function recordKeyOfFile(rel: string): { key: string; part: string } | null {
	const chat = /^chats\/([A-Za-z0-9_-]+)\.json$/.exec(rel);
	if (chat) return { key: `session/${chat[1]}`, part: "chat" };
	const board = /^boards\/([A-Za-z0-9_-]+)\.json$/.exec(rel);
	if (board) return { key: `session/${board[1]}`, part: "board" };
	const theme = /^themes\/([^/]+)\.json$/.exec(rel);
	if (theme && recordFiles(`theme/${theme[1]}`)) return { key: `theme/${theme[1]}`, part: "file" };
	if (rel.startsWith("prompts/") && recordFiles(`prompt/${rel.slice(8)}`)) return { key: `prompt/${rel.slice(8)}`, part: "file" };
	return null;
}

interface CacheEntry { s: number; m: number; i: number; h: string }

export interface TrashEntry {
	/** Folder under sync/trash holding the copy. */
	dir: string;
	/** Data-folder-relative path of the file that was about to be deleted or rewritten. */
	rel: string;
	at: string;
}

export class Replica {
	readonly env: SyncEnv;
	/** Hashes by file identity (size, mtime, inode); only ever a shortcut for unchanged files. */
	private cache = new Map<string, CacheEntry>();

	constructor(env: SyncEnv) {
		this.env = env;
	}

	abs(rel: string): string {
		return path.join(/* turbopackIgnore: true */ this.env.dataDir, ...rel.split("/"));
	}

	get syncDir(): string {
		return path.join(/* turbopackIgnore: true */ this.env.dataDir, "sync");
	}

	syncPath(...parts: string[]): string {
		return path.join(/* turbopackIgnore: true */ this.syncDir, ...parts);
	}

	// ─── hashing ─────────────────────────────────────────────────────────────

	/** Hash of the file's bytes, reusing the last result while size, mtime and inode are unchanged. Null when absent. */
	hashFile(rel: string): string | null {
		const file = this.abs(rel);
		let stat: fs.Stats;
		try { stat = fs.statSync(/* turbopackIgnore: true */ file); } catch { this.cache.delete(rel); return null; }
		if (!stat.isFile()) return null;
		const cached = this.cache.get(rel);
		if (cached && cached.s === stat.size && cached.m === stat.mtimeMs && cached.i === stat.ino) return cached.h;
		const hash = this.hashFileFresh(rel);
		// Stat again: a write during the read must not pin a stale hash.
		const after = fs.statSync(/* turbopackIgnore: true */ file, { throwIfNoEntry: false });
		if (hash && after && after.size === stat.size && after.mtimeMs === stat.mtimeMs && after.ino === stat.ino) {
			this.cache.set(rel, { s: stat.size, m: stat.mtimeMs, i: stat.ino, h: hash });
		}
		return hash;
	}

	/** Always reads the file. Used for every check that guards a write. */
	hashFileFresh(rel: string): string | null {
		try { return sha256(fs.readFileSync(/* turbopackIgnore: true */ this.abs(rel))); } catch { return null; }
	}

	exportCache(): Record<string, CacheEntry> {
		return Object.fromEntries(this.cache);
	}

	importCache(cache: Record<string, CacheEntry> | undefined): void {
		this.cache = new Map(Object.entries(cache ?? {}));
	}

	// ─── records ─────────────────────────────────────────────────────────────

	private parts(key: string, hash: (rel: string) => string | null): Parts | null {
		const files = recordFiles(key);
		if (!files) return null;
		const out: Parts = {};
		for (const [part, rel] of Object.entries(files)) {
			const value = hash(rel);
			if (value) out[part] = value;
		}
		return out[primaryPart(key)] ? out : null;
	}

	recordParts(key: string): Parts | null {
		return this.parts(key, (rel) => this.hashFile(rel));
	}

	recordPartsFresh(key: string): Parts | null {
		return this.parts(key, (rel) => this.hashFileFresh(rel));
	}

	/** Every record in the data folder. Reads only. */
	scanRecords(): Map<string, Parts> {
		const out = new Map<string, Parts>();
		const add = (key: string) => {
			const parts = this.recordParts(key);
			if (parts) out.set(key, parts);
		};
		for (const name of listDir(this.abs("chats"))) {
			if (name.endsWith(".json") && SESSION_ID.test(name.slice(0, -5))) add(`session/${name.slice(0, -5)}`);
		}
		for (const name of listDir(this.abs("themes"))) {
			if (name.endsWith(".json")) add(`theme/${name.slice(0, -5)}`);
		}
		const walk = (dir: string, prefix: string) => {
			let entries: fs.Dirent[];
			try { entries = fs.readdirSync(/* turbopackIgnore: true */ dir, { withFileTypes: true }); } catch { return; }
			for (const entry of entries) {
				const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
				if (entry.isDirectory()) walk(path.join(/* turbopackIgnore: true */ dir, entry.name), rel);
				else if (entry.isFile() && entry.name.endsWith(".md")) add(`prompt/${rel}`);
			}
		};
		walk(this.abs("prompts"), "");
		return out;
	}

	sessionTitle(key: string): string | null {
		const files = recordFiles(key);
		if (!files?.chat) return null;
		return chatTitle(this.abs(files.chat));
	}

	/**
	 * Replace or remove one part of a record, only if the record still has
	 * the parts the caller decided on (`expected`; null = must not exist).
	 * `source` is a finished temp file on the same disk, or null to remove.
	 * Returns false, changing nothing, when the record changed meanwhile or
	 * a turn is writing the session.
	 */
	applyRecord(key: string, expected: Parts | null, next: Record<string, string | null>): boolean {
		const files = recordFiles(key);
		if (!files) return false;
		if (key.startsWith("session/") && this.env.isBusy(key.slice(8))) return false;
		const current = this.recordPartsFresh(key);
		if (expected ? !current || !partsEqual(current, expected) : current !== null) return false;
		// The primary part goes last: a crash in between leaves a record the
		// next sync still sees as unfinished, never a half-new one it trusts.
		const order = Object.keys(next).sort((a, b) => Number(a === primaryPart(key)) - Number(b === primaryPart(key)));
		for (const part of order) {
			const rel = files[part];
			if (!rel) continue;
			const source = next[part];
			const target = this.abs(rel);
			if (source === null) {
				fs.rmSync(/* turbopackIgnore: true */ target, { force: true });
			} else {
				fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(target), { recursive: true });
				fs.renameSync(/* turbopackIgnore: true */ source!, target);
			}
			this.cache.delete(rel);
		}
		return true;
	}

	/** A temp file under sync/tmp, on the same disk as the data so a rename into place is atomic. */
	tempFile(): string {
		const dir = this.syncPath("tmp");
		fs.mkdirSync(/* turbopackIgnore: true */ dir, { recursive: true });
		return path.join(/* turbopackIgnore: true */ dir, randomUUID());
	}

	writeTemp(data: string | Uint8Array): string {
		const file = this.tempFile();
		const fd = fs.openSync(/* turbopackIgnore: true */ file, "wx");
		try {
			fs.writeFileSync(/* turbopackIgnore: true */ fd, data);
			fs.fsyncSync(fd);
		} finally {
			fs.closeSync(fd);
		}
		return file;
	}

	clearTemp(): void {
		fs.rmSync(/* turbopackIgnore: true */ this.syncPath("tmp"), { recursive: true, force: true });
	}

	// ─── documents (merged files) ────────────────────────────────────────────

	/** The document as sync exchanges it. An absent ledger is an empty one and
	 *  absent settings are `{}`; an absent JSON file is null. `corrupt` means the
	 *  file exists but cannot be parsed: sync leaves it alone. */
	readDoc(name: string): { text: string | null; corrupt: boolean } {
		if (name === SETTINGS_DOC) {
			let raw: string;
			try { raw = fs.readFileSync(/* turbopackIgnore: true */ this.abs("settings.json"), "utf-8"); } catch { return { text: "{}", corrupt: false }; }
			try {
				const parsed: unknown = JSON.parse(raw);
				if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { text: null, corrupt: true };
				return { text: canonicalJson(syncedSettings(parsed)), corrupt: false };
			} catch { return { text: null, corrupt: true }; }
		}
		let text: string;
		try { text = fs.readFileSync(/* turbopackIgnore: true */ this.abs(name), "utf-8"); } catch { return { text: isLedgerDoc(name) ? "" : null, corrupt: false }; }
		if (isLedgerDoc(name)) return { text: ledgerText(ledgerLines(text)), corrupt: false };
		try {
			const parsed: unknown = JSON.parse(text);
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { text: null, corrupt: true };
			return { text, corrupt: false };
		} catch { return { text: null, corrupt: true }; }
	}

	/** Hash of a document's meaning: formatting never counts, and the layout
	 *  file's `updatedAt` stamp alone is not a change. */
	docHash(name: string, text: string | null): string | null {
		if (text === null) return null;
		if (isLedgerDoc(name)) return sha256(text);
		try {
			const parsed = JSON.parse(text) as Record<string, unknown>;
			return sha256(canonicalJson(name === "graph/positions.json" ? { positions: parsed.positions ?? {} } : parsed));
		} catch { return null; }
	}

	/** Write a document in its store's own byte format. A file that would get
	 *  the content it already has is left alone. Returns whether it wrote. */
	writeDoc(name: string, text: string): boolean {
		const file = this.abs(name === SETTINGS_DOC ? "settings.json" : name);
		let existing: string | null = null;
		try { existing = fs.readFileSync(/* turbopackIgnore: true */ file, "utf-8"); } catch { /* absent */ }
		let bytes: string;
		if (name === SETTINGS_DOC) {
			let current: unknown = {};
			try { if (existing !== null) current = JSON.parse(existing); } catch { return false; }
			const next = sanitizeUserSettings(withSyncedSettings(current, JSON.parse(text) as Record<string, unknown>));
			if (!next) return false;
			// Compare meanings: a settings file in another layout is left as it is.
			if (existing !== null && canonicalJson(next) === canonicalJson(sanitizeUserSettings(current))) return false;
			if (existing === null && Object.keys(next).every((key) => key === "version")) return false;
			bytes = JSON.stringify(next, null, "\t");
		} else if (isLedgerDoc(name)) {
			if (existing !== null && ledgerText(ledgerLines(existing)) === text) return false;
			if (existing === null && text === "") return false;
			bytes = text;
		} else {
			bytes = JSON.stringify(JSON.parse(text), null, "\t") + (name === "graph/source-organization.json" ? "\n" : "");
		}
		if (existing === bytes) return false;
		fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(file), { recursive: true });
		if (name !== SETTINGS_DOC) this.ensureGraphFormat();
		writeFileAtomicSync(file, bytes, { allowInPlaceFallback: true });
		return true;
	}

	/** Same lazy stamp as the graph stores make on their first write (store/graph-format.ts). */
	private ensureGraphFormat(): void {
		const file = this.abs("graph/format.json");
		if (fs.existsSync(/* turbopackIgnore: true */ file)) return;
		writeFileAtomicSync(file, JSON.stringify({ version: CURRENT_GRAPH_FORMAT_VERSION }, null, "\t") + "\n");
	}

	/** The format versions this data folder is written in. Sync refuses to mix versions. */
	schema(): { protocol: number; chat: number; graph: number } {
		let graph = 1;
		try {
			const stamped = (JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ this.abs("graph/format.json"), "utf-8")) as { version?: unknown }).version;
			if (typeof stamped === "number" && Number.isInteger(stamped)) graph = stamped;
		} catch { /* no stamp reads as version 1 */ }
		return { protocol: SYNC_PROTOCOL, chat: CURRENT_CHAT_VERSION, graph: Math.max(graph, CURRENT_GRAPH_FORMAT_VERSION) };
	}

	// ─── deliberate deletions (the stores' deletion seam) ────────────────────

	/** Keep a copy of a file that a store is about to delete or rewrite. */
	keepBeforeDelete(file: string): void {
		const rel = path.relative(this.env.dataDir, file).split(path.sep).join("/");
		if (rel.startsWith("..") || path.isAbsolute(rel)) return;
		const tracked = recordKeyOfFile(rel);
		if (!tracked && !isLedgerDoc(rel) && rel !== "graph/sources.json") return;
		if (!fs.existsSync(/* turbopackIgnore: true */ file)) return;
		const dir = this.syncPath("trash", `${String(this.env.now()).padStart(15, "0")}-${randomUUID().slice(0, 8)}`);
		fs.mkdirSync(/* turbopackIgnore: true */ dir, { recursive: true });
		fs.copyFileSync(/* turbopackIgnore: true */ file, path.join(/* turbopackIgnore: true */ dir, "file"));
		// A session's board goes with it, whoever deletes the board file later.
		if (tracked?.part === "chat") {
			const board = this.abs(recordFiles(tracked.key)!.board!);
			if (fs.existsSync(/* turbopackIgnore: true */ board)) fs.copyFileSync(/* turbopackIgnore: true */ board, path.join(/* turbopackIgnore: true */ dir, "board"));
		}
		writeFileAtomicSync(path.join(/* turbopackIgnore: true */ dir, "meta.json"), JSON.stringify({ rel, at: new Date(this.env.now()).toISOString() }));
	}

	/** Kept copies, oldest first. A folder without meta.json is an interrupted copy and is ignored. */
	trash(): TrashEntry[] {
		const out: TrashEntry[] = [];
		for (const name of listDir(this.syncPath("trash")).sort()) {
			const dir = this.syncPath("trash", name);
			try {
				const meta = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, "meta.json"), "utf-8")) as { rel?: unknown; at?: unknown };
				if (typeof meta.rel === "string") out.push({ dir, rel: meta.rel, at: typeof meta.at === "string" ? meta.at : "" });
			} catch { /* interrupted copy */ }
		}
		return out;
	}

	dropTrash(entry: TrashEntry): void {
		fs.rmSync(/* turbopackIgnore: true */ entry.dir, { recursive: true, force: true });
	}

	/** Lines a ledger had before a deletion rewrote it and no longer has. */
	removedLedgerLines(entry: TrashEntry): string[] {
		let before: string[];
		try { before = ledgerLines(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ entry.dir, "file"), "utf-8")); } catch { return []; }
		let now: string[] = [];
		try { now = ledgerLines(fs.readFileSync(/* turbopackIgnore: true */ this.abs(entry.rel), "utf-8")); } catch { /* ledger removed entirely */ }
		const present = new Set(now.map(lineHash));
		return before.filter((line) => !present.has(lineHash(line)));
	}

	// ─── attached files ──────────────────────────────────────────────────────

	/** Where a file from another device is kept here; null if the path cannot be mapped. */
	syncedAttachmentPath(original: string): string | null {
		const parts = syncedPathComponents(original);
		return parts ? path.join(/* turbopackIgnore: true */ this.env.attachmentsDir, "Synced", ...parts) : null;
	}

	/** For the file tools: the synced copy of a path that does not exist on this device. */
	aliasFor(original: string): string | null {
		const mapped = this.syncedAttachmentPath(original.replace(/[\\/]+$/, ""));
		return mapped && fs.existsSync(/* turbopackIgnore: true */ mapped) ? mapped : null;
	}

	/** File paths a session's learner messages point at (the attachment chips). */
	sessionReferences(chatRel: string): string[] {
		let record: { messages?: unknown };
		try { record = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ this.abs(chatRel), "utf-8")) as { messages?: unknown }; } catch { return []; }
		const found = new Set<string>();
		const scan = (text: unknown) => {
			if (typeof text !== "string" || !text.includes("`")) return;
			for (const part of parseFilePaths(text)) if (part.kind === "path") found.add(part.path);
		};
		for (const message of Array.isArray(record.messages) ? record.messages as Array<Record<string, unknown>> : []) {
			if (message?.role !== "user" && message?.role !== "custom") continue;
			if (Array.isArray(message.content)) for (const block of message.content as Array<Record<string, unknown>>) scan(block?.text);
			else scan(message.content);
		}
		return [...found];
	}

	/** Imported notes point at their file by absolute path. */
	sourceReferences(): string[] {
		try {
			const map = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ this.abs("graph/sources.json"), "utf-8")) as Record<string, { filePath?: unknown }>;
			return Object.values(map).map((source) => source?.filePath).filter((p): p is string => typeof p === "string");
		} catch { return []; }
	}

	/**
	 * The files a reference stands for on THIS device, as [path as written,
	 * file to read]. A file anywhere counts if the existing file-access rules
	 * let the tutor read it; a folder only inside the attachments folder.
	 */
	referencedFiles(reference: string): { files: Array<{ path: string; file: string }>; skippedFolder: boolean } {
		if (reference.startsWith("~")) return { files: [], skippedFolder: false };
		const readable = this.env.readablePath(reference);
		if (!readable) return { files: [], skippedFolder: false };
		let stat: fs.Stats;
		try { stat = fs.statSync(/* turbopackIgnore: true */ readable); } catch { return { files: [], skippedFolder: false }; }
		if (stat.isFile()) return { files: [{ path: reference, file: readable }], skippedFolder: false };
		if (!stat.isDirectory()) return { files: [], skippedFolder: false };
		const inside = path.relative(fs.existsSync(/* turbopackIgnore: true */ this.env.attachmentsDir) ? fs.realpathSync(/* turbopackIgnore: true */ this.env.attachmentsDir) : this.env.attachmentsDir, readable);
		if (inside.startsWith("..") || path.isAbsolute(inside)) return { files: [], skippedFolder: true };
		const root = reference.replace(/[\\/]+$/, "");
		const files: Array<{ path: string; file: string }> = [];
		const walk = (dir: string, prefix: string) => {
			for (const entry of safeDirents(dir)) {
				if (files.length >= MAX_FOLDER_FILES) return;
				const next = path.join(/* turbopackIgnore: true */ dir, entry.name);
				if (entry.isDirectory()) walk(next, `${prefix}/${entry.name}`);
				else if (entry.isFile() && this.env.readablePath(next)) files.push({ path: `${prefix}/${entry.name}`, file: next });
			}
		};
		walk(readable, root);
		return { files, skippedFolder: false };
	}
}

export { isDirectoryReference };

function partsEqual(a: Parts, b: Parts): boolean {
	const keys = Object.keys(a);
	return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

function listDir(dir: string): string[] {
	try { return fs.readdirSync(/* turbopackIgnore: true */ dir).filter((name) => !name.includes(TEMP_MARKER)); } catch { return []; }
}

function safeDirents(dir: string): fs.Dirent[] {
	try { return fs.readdirSync(/* turbopackIgnore: true */ dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return []; }
}

export function chatTitle(file: string): string | null {
	try {
		const title = (JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ file, "utf-8")) as { title?: unknown }).title;
		return typeof title === "string" ? title : null;
	} catch { return null; }
}

/** SHA-256 of a file read as a stream, for files too large to hold in memory comfortably. */
export async function hashFileStream(file: string): Promise<string> {
	const hash = createHash("sha256");
	for await (const chunk of fs.createReadStream(/* turbopackIgnore: true */ file)) hash.update(chunk as Buffer);
	return hash.digest("hex");
}

/** Bytes under a folder, skipping the given top-level names. */
export function folderBytes(dir: string, skip: ReadonlySet<string> = new Set()): number {
	let total = 0;
	for (const entry of safeDirents(dir)) {
		if (skip.has(entry.name)) continue;
		const next = path.join(/* turbopackIgnore: true */ dir, entry.name);
		if (entry.isDirectory()) total += folderBytes(next);
		else if (entry.isFile()) total += fs.statSync(/* turbopackIgnore: true */ next, { throwIfNoEntry: false })?.size ?? 0;
	}
	return total;
}
