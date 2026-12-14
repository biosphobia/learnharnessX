/**
 * A device's sync client (docs/sync.md). It runs inside the device's own
 * server, beside the stores, and talks to the hub over `/api/sync/**`.
 *
 * One sync run:
 *   1. fetch the hub's manifest (hashes of everything it holds);
 *   2. for each session, prompt and theme, compare three hashes: this
 *      device's, the hub's, and the BASE both held at the last sync
 *      (merge.ts decideRecord), then pull, push, keep both, or delete;
 *   3. merge the graph files and preferences entry by entry or key by key;
 *   4. exchange attached files.
 *
 * Safety rules the code keeps:
 *   - The base of a record is written only after the change is in place on
 *     both sides. A run interrupted anywhere is simply repeated: every step
 *     compares content first, so a repeat neither loses nor duplicates.
 *   - A local file is replaced or removed only inside Replica.applyRecord /
 *     writeDoc, which re-read it first.
 *   - A session with a turn in progress is skipped in both directions and
 *     picked up by the next run.
 *   - Nothing is written anywhere until the device is linked.
 *
 * Files: `<data>/sync/state.json` (bases, caches), `<data>/sync/base/` (last
 * synced copies of the small JSON documents, for three-way merges),
 * `<data>/sync/snapshots/`, and beside auth.json the device token
 * `sync-device.json` (mode 0600; never inside the synced data).
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { writeFileAtomicSync } from "../../store/atomic-write.ts";
import type { SyncDeviceStatus, SyncNote, SyncPhase } from "../../core/sync.ts";
import type { CommitOp, Manifest } from "./hub.ts";
import { retargetBoard } from "./hub.ts";
import {
	conflictCopyId, conflictCopyTitle, decideRecord, ledgerLines, ledgerText, lineHash, mergeJson, mergeLedger, partsHash, remoteUnchanged,
	sameParts, sha256, type Parts,
} from "./merge.ts";
import {
	JSON_DOCS, LEDGER_DOCS, Replica, SETTINGS_DOC, hashFileStream, isLedgerDoc, primaryPart, recordFiles, recordKeyOfFile,
	type SyncEnv, type TrashEntry,
} from "./replica.ts";
import { createSnapshot, deleteSnapshot, listSnapshots, restoreSnapshot, type SnapshotInfo } from "./snapshot.ts";

const TOKEN_FILE = "sync-device.json";
const MAX_ROUNDS = 4;

interface LinkInfo {
	hubUrl: string;
	hubId: string;
	deviceId: string;
	deviceName: string;
	token: string;
	linkedAt: string;
}

const EVENT_NOTE_MS = 7 * 24 * 60 * 60 * 1000;

interface DeviceState {
	version: 1;
	hubId: string;
	/** Record key → the parts both sides held at the last sync. */
	base: Record<string, Parts>;
	/** Document name → hash at the last sync. */
	docs: Record<string, string>;
	cache: Record<string, { s: number; m: number; i: number; h: string }>;
	/** Chat file hash → attachment paths it references. */
	refs: Record<string, string[]>;
	/** Attached files known to be on both sides: path → hash. */
	attachments: Record<string, string>;
	/** Hashes of local attached files while size and mtime are unchanged. */
	files: Record<string, { s: number; m: number; h: string }>;
	notes: SyncNote[];
	lastSyncAt: string | null;
	lastDigest: string | null;
}

export type DeviceStatus = SyncDeviceStatus;

class OfflineError extends Error {}
class RevokedError extends Error {}
/** The hub or the local file changed under this step; the next round decides again. */
class RetryError extends Error {}

/** https everywhere; plain http only for a server on this machine. */
export function normalizeHubUrl(input: string): { ok: true; url: string } | { ok: false; error: string } {
	let url: URL;
	try { url = new URL(/^[a-z]+:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`); } catch { return { ok: false, error: "Enter the server address, for example https://learn.example.com." }; }
	const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
	if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
		return { ok: false, error: "The server address must start with https://." };
	}
	if (url.username || url.password) return { ok: false, error: "The server address must not contain a user name or password." };
	return { ok: true, url: `${url.origin}${url.pathname.replace(/\/+$/, "")}` };
}

export class Device {
	readonly replica: Replica;
	private readonly env: SyncEnv;
	private readonly freeBytes: (dir: string) => number;
	private link_: LinkInfo | null | undefined;
	private state: DeviceState | null = null;
	/** state.json as last written or read, so an unchanged state is not written again. */
	private savedState: string | null = null;
	private running: Promise<{ ok: boolean }> | null = null;
	private again = false;
	private phase: SyncPhase = "unlinked";
	private error: string | null = null;
	private applied = new Set<string>();
	private retry = false;
	/** This round sent a change to the hub, so the manifest it started from no longer describes the hub. */
	private pushed = false;
	/** Sessions skipped because a turn was running. */
	deferred = 0;

	constructor(env: SyncEnv, freeBytes: (dir: string) => number) {
		this.env = env;
		this.replica = new Replica(env);
		this.freeBytes = freeBytes;
	}

	// ─── link state ──────────────────────────────────────────────────────────

	private get tokenFile(): string {
		return path.join(/* turbopackIgnore: true */ this.env.secretsDir, TOKEN_FILE);
	}

	private get link(): LinkInfo | null {
		if (this.link_ !== undefined) return this.link_;
		try {
			const info = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ this.tokenFile, "utf-8")) as LinkInfo;
			this.link_ = typeof info.token === "string" && typeof info.hubUrl === "string" ? info : null;
		} catch { this.link_ = null; }
		if (this.link_ && this.phase === "unlinked") this.phase = "synced";
		return this.link_;
	}

	get linked(): boolean {
		return this.link !== null;
	}

	private get stateFile(): string {
		return this.replica.syncPath("state.json");
	}

	private loadState(): DeviceState {
		if (this.state) return this.state;
		const fresh = (): DeviceState => ({ version: 1, hubId: this.link?.hubId ?? "", base: {}, docs: {}, cache: {}, refs: {}, attachments: {}, files: {}, notes: [], lastSyncAt: null, lastDigest: null });
		try {
			const text = fs.readFileSync(/* turbopackIgnore: true */ this.stateFile, "utf-8");
			const loaded = JSON.parse(text) as DeviceState;
			if (loaded.hubId === this.link?.hubId) this.savedState = text;
			// State from another link is not a base for this one: start as a first link.
			this.state = loaded.hubId === this.link?.hubId ? { ...fresh(), ...loaded } : fresh();
		} catch { this.state = fresh(); }
		this.replica.importCache(this.state.cache);
		return this.state;
	}

	private saveState(): void {
		if (!this.state || !this.linked) return;
		this.state.cache = this.replica.exportCache();
		const text = JSON.stringify(this.state);
		if (this.savedState === text) return;
		fs.mkdirSync(/* turbopackIgnore: true */ this.replica.syncDir, { recursive: true });
		writeFileAtomicSync(this.stateFile, text);
		this.savedState = text;
	}

	status(): DeviceStatus {
		const link = this.link;
		const state = link ? this.loadState() : null;
		return {
			linked: link !== null,
			hubUrl: link?.hubUrl ?? null,
			deviceName: link?.deviceName ?? null,
			suggestedName: this.env.deviceName,
			phase: link ? this.phase : "unlinked",
			lastSyncAt: state?.lastSyncAt ?? null,
			error: link ? this.error : null,
			notes: state?.notes ?? [],
			snapshots: listSnapshots(this.replica),
		};
	}

	private setPhase(phase: SyncPhase, error: string | null = null): void {
		if (this.phase === phase && this.error === error) return;
		this.phase = phase;
		this.error = error;
		this.env.emit("sync-changed", {});
	}

	/** The deletion seam: keep a copy while linked. Unlinked, nothing is written. */
	keepBeforeDelete(file: string): void {
		if (this.linked) this.replica.keepBeforeDelete(file);
	}

	/**
	 * Link this device. Order matters for safety: the snapshot is taken
	 * before anything is sent or received, and a device that cannot be
	 * snapshotted (no space) is not linked at all.
	 */
	async linkTo(address: string, password: string, name: string): Promise<{ ok: true } | { ok: false; error: string }> {
		if (this.linked) return { ok: false, error: "This device is already linked. Unlink it first." };
		const normalized = normalizeHubUrl(address);
		if (!normalized.ok) return normalized;
		const deviceName = name.trim().slice(0, 60) || this.env.deviceName;
		let snapshot: SnapshotInfo;
		try { snapshot = createSnapshot(this.replica, "before-first-sync", this.freeBytes); }
		catch (error) { return { ok: false, error: error instanceof Error ? error.message : "Could not make a safety copy of your data." }; }
		const fail = (error: string) => {
			deleteSnapshot(this.replica, snapshot.id);
			return { ok: false as const, error };
		};
		let response: Response;
		try {
			response = await this.env.fetch(`${normalized.url}/api/sync/link`, {
				method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password, name: deviceName }),
			});
		} catch { return fail("Could not reach the server. Check the address and your connection."); }
		const body = (await response.json().catch(() => null)) as { deviceId?: string; token?: string; hubId?: string; error?: string } | null;
		if (!response.ok || !body?.token || !body.deviceId || !body.hubId) {
			return fail(body?.error ?? (response.status === 404 ? "That server does not offer sync." : `The server refused the link (${response.status}).`));
		}
		const info: LinkInfo = { hubUrl: normalized.url, hubId: body.hubId, deviceId: body.deviceId, deviceName, token: body.token, linkedAt: new Date(this.env.now()).toISOString() };
		fs.mkdirSync(/* turbopackIgnore: true */ this.env.secretsDir, { recursive: true });
		writeFileAtomicSync(this.tokenFile, JSON.stringify(info, null, "\t"), { mode: 0o600 });
		this.link_ = info;
		this.state = null;
		this.savedState = null;
		this.loadState();
		this.saveState();
		this.setPhase("synced");
		return { ok: true };
	}

	/** Forget the link. Data and snapshots stay; the hub is asked to revoke the token. */
	async unlink(): Promise<void> {
		const link = this.link;
		if (!link) return;
		await this.running?.catch(() => undefined);
		try { await this.env.fetch(`${link.hubUrl}/api/sync/unlink`, { method: "POST", headers: { Authorization: `Bearer ${link.token}` } }); }
		catch { /* offline: the owner can still revoke the device on the hub */ }
		this.forgetLink();
	}

	private forgetLink(): void {
		fs.rmSync(/* turbopackIgnore: true */ this.tokenFile, { force: true });
		for (const name of ["state.json", "base", "trash", "tmp"]) fs.rmSync(/* turbopackIgnore: true */ this.replica.syncPath(name), { recursive: true, force: true });
		this.link_ = null;
		this.state = null;
		this.savedState = null;
		this.replica.importCache({});
		this.setPhase("unlinked");
	}

	// ─── snapshots ───────────────────────────────────────────────────────────

	deleteSnapshot(id: string): boolean {
		const ok = deleteSnapshot(this.replica, id);
		if (ok) this.env.emit("sync-changed", {});
		return ok;
	}

	/**
	 * Put the data folder back to a snapshot. The current data is snapshotted
	 * first, and the device is unlinked: restored data is older than the hub's,
	 * and linking again merges the two like a first link instead of pushing
	 * old versions over newer ones.
	 */
	async restoreSnapshot(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
		if (!listSnapshots(this.replica).some((snapshot) => snapshot.id === id)) return { ok: false, error: "That safety copy no longer exists." };
		for (const key of this.replica.scanRecords().keys()) {
			if (key.startsWith("session/") && this.env.isBusy(key.slice(8))) return { ok: false, error: "A session is in the middle of a turn. Try again when it has finished." };
		}
		await this.running?.catch(() => undefined);
		try { createSnapshot(this.replica, "before-restore", this.freeBytes); }
		catch (error) { return { ok: false, error: error instanceof Error ? error.message : "Could not make a safety copy of the current data." }; }
		await this.unlink();
		restoreSnapshot(this.replica, id);
		this.env.emit("chats-changed", {});
		this.env.emit("sources-changed", {});
		this.env.emit("activity-changed", {});
		this.env.emit("sync-changed", { applied: "restore" });
		return { ok: true };
	}

	// ─── transport ───────────────────────────────────────────────────────────

	private async request(route: string, init: RequestInit = {}): Promise<Response> {
		const link = this.link;
		if (!link) throw new RevokedError("not linked");
		let response: Response;
		try {
			response = await this.env.fetch(`${link.hubUrl}/api/sync/${route}`, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${link.token}` } });
		} catch (error) { throw new OfflineError(error instanceof Error ? error.message : "offline"); }
		if (response.status === 401) throw new RevokedError("revoked");
		if (response.status >= 500) throw new OfflineError(`server error ${response.status}`);
		return response;
	}

	/** Download content into a temp file; `expected` (when given) is the SHA-256 it must have. */
	private async download(query: string, expected: string | null): Promise<string> {
		const response = await this.request(`file?${query}`);
		if (response.status === 404) throw new RetryError("gone");
		if (!response.ok || !response.body) throw new Error(`download failed (${response.status})`);
		const temp = this.replica.tempFile();
		const hash = createHash("sha256");
		try {
			await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream<Uint8Array>), zlib.createGunzip(), async function* (source) {
				for await (const chunk of source) { hash.update(chunk as Buffer); yield chunk; }
			}, fs.createWriteStream(/* turbopackIgnore: true */ temp));
		} catch (error) {
			fs.rmSync(/* turbopackIgnore: true */ temp, { force: true });
			throw new OfflineError(error instanceof Error ? error.message : "download interrupted");
		}
		if (expected && hash.digest("hex") !== expected) {
			fs.rmSync(/* turbopackIgnore: true */ temp, { force: true });
			throw new RetryError("the hub's copy changed during the download");
		}
		return temp;
	}

	private async downloadText(query: string): Promise<string> {
		const temp = await this.download(query, null);
		try { return fs.readFileSync(/* turbopackIgnore: true */ temp, "utf-8"); } finally { fs.rmSync(/* turbopackIgnore: true */ temp, { force: true }); }
	}

	/** Make sure the hub's staging area holds this content, resuming a partial upload. */
	private async upload(hash: string, source: { file: string } | { data: Buffer }, chunkBytes: number): Promise<void> {
		const status = (await (await this.request(`upload/${hash}`)).json()) as { received: number; complete: boolean };
		if (status.complete) return;
		// One open handle for the whole upload: a store replacing the file meanwhile cannot mix two versions.
		const fd = "file" in source ? fs.openSync(/* turbopackIgnore: true */ source.file, "r") : null;
		try {
			const size = fd !== null ? fs.fstatSync(fd).size : (source as { data: Buffer }).data.length;
			let offset = Math.min(status.received, size);
			for (;;) {
				const length = Math.min(chunkBytes, size - offset);
				const chunk = Buffer.allocUnsafe(length);
				if (fd !== null) fs.readSync(fd, chunk, 0, length, offset);
				else (source as { data: Buffer }).data.copy(chunk, 0, offset, offset + length);
				const last = offset + length >= size;
				const response = await this.request(`upload/${hash}?offset=${offset}${last ? "&last=1" : ""}`, { method: "PUT", body: zlib.gzipSync(chunk) });
				if (response.status === 422) throw new RetryError("the file changed while it was uploaded");
				if (!response.ok) throw new Error(`upload failed (${response.status})`);
				const result = (await response.json()) as { received: number; complete: boolean };
				if (result.complete) return;
				// The hub reports how much it holds; anything but steady progress starts this upload again next round.
				if (last || result.received <= offset || result.received > size) throw new RetryError("upload out of step");
				offset = result.received;
			}
		} finally { if (fd !== null) fs.closeSync(fd); }
	}

	/** One commit. False when the hub asked to wait (a turn is running there); otherwise what the hub answered. */
	private async commit(op: CommitOp): Promise<false | { hash?: string }> {
		// From here on the hub may differ from every digest this device has seen.
		this.pushed = true;
		this.loadState().lastDigest = null;
		const response = await this.request("commit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(op) });
		const body = (await response.json().catch(() => null)) as { error?: string; detail?: string; hash?: string } | null;
		if (response.ok) return { hash: body?.hash };
		if (response.status === 409 && body?.error === "busy") { this.deferred++; return false; }
		if (response.status === 409 || response.status === 404) throw new RetryError(body?.error ?? "changed");
		throw new Error(`The server refused a change (${body?.error ?? response.status}${body?.detail ? `: ${body.detail}` : ""}).`);
	}

	// ─── the run ─────────────────────────────────────────────────────────────

	/** Run a sync now. Calls made while one is running share it and trigger one more afterwards. */
	sync(): Promise<{ ok: boolean }> {
		if (!this.linked) return Promise.resolve({ ok: false });
		if (this.running) { this.again = true; return this.running; }
		this.running = (async () => {
			try {
				let result = await this.run();
				while (this.again) {
					this.again = false;
					result = await this.run();
				}
				return result;
			} finally { this.running = null; }
		})();
		return this.running;
	}

	/** The hub's digest differs from the one this device last synced against. */
	async hubChanged(): Promise<boolean> {
		if (!this.linked || this.running) return false;
		try {
			const body = (await (await this.request("manifest?digest=1")).json()) as { digest?: string };
			// Reachable again after being offline: sync whatever waited.
			if (this.phase === "offline") return true;
			return typeof body.digest === "string" && body.digest !== this.loadState().lastDigest;
		} catch (error) {
			if (error instanceof RevokedError) this.setPhase("error", REVOKED_MESSAGE);
			else if (this.phase !== "error") this.setPhase("offline");
			return false;
		}
	}

	private async run(): Promise<{ ok: boolean }> {
		const state = this.loadState();
		this.setPhase("syncing");
		this.applied.clear();
		this.deferred = 0;
		const notes: SyncNote[] = [];
		const happened: SyncNote[] = [];
		const problems: string[] = [];
		try {
			for (let round = 0; ; round++) {
				this.retry = false;
				this.pushed = false;
				const manifest = (await (await this.request("manifest")).json()) as Manifest;
				if (manifest.hubId !== state.hubId) throw new Error("The server at this address is not the one this device was linked to. Unlink and link again.");
				const here = this.replica.schema();
				if (manifest.schema.protocol !== here.protocol || manifest.schema.chat !== here.chat || manifest.schema.graph !== here.graph) {
					throw new Error("This app and the server are different versions. Update both, then sync again.");
				}
				problems.length = 0;
				notes.length = 0;
				await this.syncRecords(manifest, happened, problems);
				await this.syncDocs(manifest, notes, problems);
				await this.syncAttachments(manifest, notes, problems);
				// Only a round that changed nothing on the hub may record its digest: the
				// digest of a manifest read before this device's own push would later match
				// a hub that went back to that state (a restore), hiding the change.
				state.lastDigest = this.pushed ? null : manifest.digest;
				this.saveState();
				if (!this.retry && !this.pushed) break;
				if (round + 1 >= MAX_ROUNDS) { if (this.retry) problems.push("The server kept changing during sync; the rest follows at the next sync."); break; }
			}
			await this.request("done", { method: "POST" });
			const now = this.env.now();
			state.notes = [...notes, ...happened, ...state.notes.filter((note) => note.at && now - Date.parse(note.at) < EVENT_NOTE_MS)];
			state.lastSyncAt = new Date(this.env.now()).toISOString();
			this.saveState();
			this.replica.clearTemp();
			this.announceApplied();
			this.setPhase(problems.length ? "error" : "synced", problems[0] ?? null);
			if (!problems.length) this.env.emit("sync-changed", {});
			return { ok: problems.length === 0 };
		} catch (error) {
			this.saveState();
			this.replica.clearTemp();
			this.announceApplied();
			if (error instanceof OfflineError) this.setPhase("offline");
			else if (error instanceof RevokedError) this.setPhase("error", REVOKED_MESSAGE);
			else this.setPhase("error", error instanceof Error ? error.message : "Sync failed.");
			return { ok: false };
		}
	}

	/** True while sync announces its own changes, so the scheduler does not take them for local edits. */
	announcing = false;

	/** Tell open windows what sync changed, once per run. */
	private announceApplied(): void {
		this.announcing = true;
		try { this.announce(); } finally { this.announcing = false; }
	}

	private announce(): void {
		const applied = [...this.applied];
		this.applied.clear();
		const sessions = applied.filter((item) => item.startsWith("session/"));
		if (sessions.length) this.env.emit("chats-changed", {});
		for (const key of sessions) this.env.emit("record-changed", { chatId: key.slice(8) });
		if (applied.some((item) => item.startsWith("graph/"))) {
			this.env.emit("activity-changed", {});
			this.env.emit("sources-changed", {});
		}
		for (const kind of new Set(applied.map((item) => (item === SETTINGS_DOC ? "settings" : item.split("/")[0]!)))) this.env.emit("sync-changed", { applied: kind });
	}

	/** Run one step; a step that must be decided again marks the run for another round. */
	private async step(label: string, problems: string[], work: () => Promise<void>): Promise<void> {
		try { await work(); } catch (error) {
			if (error instanceof OfflineError || error instanceof RevokedError) throw error;
			if (error instanceof RetryError) { this.retry = true; return; }
			problems.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	// ─── sessions, prompts, themes ───────────────────────────────────────────

	private async syncRecords(manifest: Manifest, notes: SyncNote[], problems: string[]): Promise<void> {
		const state = this.loadState();
		// Copies kept by the deletion seam: the newest one per record is the deletion to send.
		const trashed = new Map<string, TrashEntry>();
		for (const entry of this.replica.trash()) {
			const tracked = recordKeyOfFile(entry.rel);
			if (!tracked || tracked.part !== primaryPart(tracked.key)) continue;
			const older = trashed.get(tracked.key);
			if (older) this.replica.dropTrash(older);
			trashed.set(tracked.key, entry);
		}
		const local = this.replica.scanRecords();
		const keys = new Set([...local.keys(), ...Object.keys(state.base), ...Object.keys(manifest.records), ...Object.keys(manifest.tombstones), ...trashed.keys()]);
		for (const key of [...keys].sort()) {
			if (!recordFiles(key)) continue;
			// Hashed again here, not taken from the scan: an earlier step of this run may have created the record.
			await this.step(key, problems, () => this.syncRecord(key, this.replica.recordParts(key), manifest, trashed.get(key), notes));
			this.saveState();
		}
	}

	private async syncRecord(key: string, local: Parts | null, manifest: Manifest, trash: TrashEntry | undefined, notes: SyncNote[]): Promise<void> {
		const state = this.loadState();
		const remoteEntry = manifest.records[key];
		const remote = remoteEntry?.parts ?? null;
		const base = state.base[key] ?? null;
		if (key.startsWith("session/") && (this.env.isBusy(key.slice(8)) || remoteEntry?.busy)) { this.deferred++; return; }
		// The file exists, so whatever the seam copied was not a deletion (or the record was made again).
		if (local && trash) { this.replica.dropTrash(trash); trash = undefined; }
		const action = decideRecord({ local, base, remote, tombstone: Boolean(manifest.tombstones[key]), deletedHere: Boolean(trash) });
		if (action === "settle") {
			if (local) state.base[key] = local;
			else delete state.base[key];
			if (trash) this.replica.dropTrash(trash);
		} else if (action === "pull") {
			await this.pull(key, local, remote!);
		} else if (action === "push") {
			await this.push(key, local!, remote, false, manifest.limits.chunkBytes);
		} else if (action === "conflict") {
			if (key.startsWith("session/")) {
				await this.keepBoth(key, local!, remote!, remoteEntry!.by, manifest);
				notes.push({ kind: "kept-both", at: new Date(this.env.now()).toISOString(), text: `“${this.replica.sessionTitle(key) ?? key.slice(8)}” was changed on two devices. Both versions were kept.` });
			} else {
				// Prompts and themes: this device's version is the newest the hub has received; the hub keeps the other in recovery.
				await this.push(key, local!, remote, true, manifest.limits.chunkBytes);
			}
		} else if (action === "delete-local") {
			const removal = Object.fromEntries(Object.keys(local!).map((part) => [part, null]));
			if (!this.replica.applyRecord(key, local, removal)) throw new RetryError("changed locally");
			delete state.base[key];
			this.applied.add(key);
		} else {
			await this.sendDeletion(key, base, remote, trash!, manifest.limits.chunkBytes);
		}
	}

	private async pull(key: string, local: Parts | null, remote: Parts): Promise<void> {
		const next: Record<string, string | null> = {};
		for (const part of new Set([...Object.keys(remote), ...Object.keys(local ?? {})])) {
			if (remote[part] === local?.[part]) continue;
			next[part] = remote[part] ? await this.download(`key=${encodeURIComponent(key)}&part=${part}`, remote[part]!) : null;
		}
		if (!this.replica.applyRecord(key, local, next)) throw new RetryError("changed locally");
		this.loadState().base[key] = remote;
		this.applied.add(key);
	}

	private async push(key: string, local: Parts, remote: Parts | null, keepPrevious: boolean, chunkBytes: number): Promise<void> {
		const files = recordFiles(key)!;
		const parts: Record<string, string | null> = {};
		for (const part of new Set([...Object.keys(local), ...Object.keys(remote ?? {})])) {
			if (local[part] === remote?.[part]) continue;
			parts[part] = local[part] ?? null;
			if (local[part]) await this.upload(local[part]!, { file: this.replica.abs(files[part]!) }, chunkBytes);
		}
		if (await this.commit({ op: "put", key, parts, ifMatch: remote, keepPrevious })) this.loadState().base[key] = local;
	}

	/**
	 * The same session changed here and on the hub. The hub's version is
	 * stored as a second session, "<title> (from <device>)", with its own copy
	 * of the board; then this device's version takes the session's id. The
	 * copy's id comes from the losing version's hash, so repeating this after
	 * an interruption finds the same copy.
	 */
	private async keepBoth(key: string, local: Parts, remote: Parts, by: string, manifest: Manifest): Promise<void> {
		const id = key.slice(8);
		const copyId = conflictCopyId(id, partsHash(remote));
		const copyKey = `session/${copyId}`;
		if (!this.replica.recordParts(copyKey)) {
			const chatTemp = await this.download(`key=${encodeURIComponent(key)}&part=chat`, remote.chat!);
			const record = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ chatTemp, "utf-8")) as Record<string, unknown>;
			fs.rmSync(/* turbopackIgnore: true */ chatTemp, { force: true });
			const title = conflictCopyTitle(typeof record.title === "string" ? record.title : "Untitled session", by);
			const next: Record<string, string | null> = {};
			if (remote.board) {
				const boardTemp = await this.download(`key=${encodeURIComponent(key)}&part=board`, remote.board);
				const board = retargetBoard(boardTemp, id, copyId, this.replica);
				fs.rmSync(/* turbopackIgnore: true */ boardTemp, { force: true });
				if (board) next.board = board;
			}
			next.chat = this.replica.writeTemp(JSON.stringify({ ...record, id: copyId, title }, null, "\t"));
			if (!this.replica.applyRecord(copyKey, null, next)) throw new RetryError("copy target changed");
			this.applied.add(copyKey);
		}
		// The copy is an ordinary session from here on: bring it to the hub like any other.
		await this.syncRecord(copyKey, this.replica.recordParts(copyKey), manifest, undefined, []);
		if (!this.loadState().base[copyKey]) throw new RetryError("the copy is not on the hub yet");
		// Only now, with the other version safe on both sides, does ours replace it.
		await this.push(key, local, remote, false, manifest.limits.chunkBytes);
	}

	private async sendDeletion(key: string, base: Parts | null, remote: Parts | null, trash: TrashEntry, chunkBytes: number): Promise<void> {
		const state = this.loadState();
		const content: Record<string, string> = {};
		for (const [part, name] of [[primaryPart(key), "file"], ["board", "board"]] as const) {
			const file = path.join(/* turbopackIgnore: true */ trash.dir, name);
			if (!fs.existsSync(/* turbopackIgnore: true */ file) || (part === "board" && !key.startsWith("session/"))) continue;
			content[part] = await hashFileStream(file);
			await this.upload(content[part]!, { file }, chunkBytes);
		}
		// The hub deletes only if it still holds what this device last knew (or exactly what was deleted).
		const ifMatch = remote && (remoteUnchanged(remote, base, null) || sameParts(remote, content)) ? remote : base;
		try {
			if (!(await this.commit({ op: "delete", key, ifMatch, content }))) return;
		} catch (error) {
			// Changed elsewhere after the deletion: the hub kept the deleted copy in recovery; the changed version comes back in the next round.
			if (error instanceof RetryError) { this.replica.dropTrash(trash); delete state.base[key]; }
			throw error;
		}
		this.replica.dropTrash(trash);
		delete state.base[key];
	}

	// ─── graph files and preferences ─────────────────────────────────────────

	private async syncDocs(manifest: Manifest, notes: SyncNote[], problems: string[]): Promise<void> {
		// Ledger copies kept by the deletion seam: what was removed since is a deliberate deletion.
		const removed = new Map<string, { lines: string[]; entries: TrashEntry[] }>();
		for (const entry of this.replica.trash()) {
			if (entry.rel === "graph/sources.json") { this.replica.dropTrash(entry); continue; } // the three-way merge carries removed sources
			if (!isLedgerDoc(entry.rel)) continue;
			const bucket = removed.get(entry.rel) ?? { lines: [], entries: [] };
			bucket.lines.push(...this.replica.removedLedgerLines(entry));
			bucket.entries.push(entry);
			removed.set(entry.rel, bucket);
		}
		for (const name of LEDGER_DOCS) {
			await this.step(name, problems, () => this.syncLedger(name, manifest, removed.get(name), notes));
			this.saveState();
		}
		for (const name of [...JSON_DOCS, SETTINGS_DOC]) {
			await this.step(name, problems, () => this.syncJson(name, manifest, notes));
			this.saveState();
		}
	}

	private skippedCorrupt(name: string, where: string, notes: SyncNote[]): void {
		notes.push({ kind: "skipped", text: `${name} was not synced: the file ${where} cannot be read.` });
	}

	private async syncLedger(name: string, manifest: Manifest, removed: { lines: string[]; entries: TrashEntry[] } | undefined, notes: SyncNote[]): Promise<void> {
		const state = this.loadState();
		const remoteHash = manifest.docs[name] ?? null;
		if (remoteHash === "corrupt") return this.skippedCorrupt(name, "on the server", notes);
		// A line that is back in the ledger was not deleted after all.
		const present = new Set(ledgerLines(this.replica.readDoc(name).text ?? "").map(lineHash));
		const removedLines = [...new Set((removed?.lines ?? []).filter((line) => !present.has(lineHash(line))))];
		const localHash = this.replica.docHash(name, this.replica.readDoc(name).text);
		if (localHash === remoteHash && !removedLines.length) {
			state.docs[name] = localHash!;
			for (const entry of removed?.entries ?? []) this.replica.dropTrash(entry);
			return;
		}
		const remoteText = await this.downloadText(`doc=${encodeURIComponent(name)}`);
		const tombstones = new Set([...(manifest.lineTombstones[name] ?? []), ...removedLines.map(lineHash)]);
		// Read, merge and write in one synchronous block: no store append can fall in between.
		const merged = ledgerText(mergeLedger(ledgerLines(remoteText), ledgerLines(this.replica.readDoc(name).text ?? ""), tombstones));
		if (this.replica.writeDoc(name, merged)) this.applied.add(name);
		const mergedHash = sha256(merged);
		if (mergedHash !== sha256(remoteText) || removedLines.length) {
			await this.upload(mergedHash, { data: Buffer.from(merged, "utf-8") }, manifest.limits.chunkBytes);
			if (!(await this.commit({ op: "doc", name, blob: mergedHash, ifMatch: sha256(remoteText), removedLines }))) return;
		}
		state.docs[name] = mergedHash;
		for (const entry of removed?.entries ?? []) this.replica.dropTrash(entry);
	}

	private basePath(name: string): string {
		return this.replica.syncPath("base", `${name.replace(/\//g, "__")}.json`);
	}

	private async syncJson(name: string, manifest: Manifest, notes: SyncNote[]): Promise<void> {
		const state = this.loadState();
		const remoteHash = manifest.docs[name] ?? null;
		if (remoteHash === "corrupt") return this.skippedCorrupt(name, "on the server", notes);
		const before = this.replica.readDoc(name);
		if (before.corrupt) return this.skippedCorrupt(name, "on this device", notes);
		const saveBase = (text: string) => {
			const file = this.basePath(name);
			let current: string | null = null;
			try { current = fs.readFileSync(/* turbopackIgnore: true */ file, "utf-8"); } catch { /* none yet */ }
			if (current === text) return;
			fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(file), { recursive: true });
			writeFileAtomicSync(file, text);
		};
		if (this.replica.docHash(name, before.text) === remoteHash) {
			if (before.text !== null) saveBase(before.text);
			if (remoteHash) state.docs[name] = remoteHash;
			return;
		}
		const remoteText = remoteHash ? await this.downloadText(`doc=${encodeURIComponent(name)}`) : null;
		let baseText: string | null = null;
		try { baseText = fs.readFileSync(/* turbopackIgnore: true */ this.basePath(name), "utf-8"); } catch { /* first sync of this file */ }
		// From here to the write is synchronous.
		const current = this.replica.readDoc(name);
		if (current.corrupt) return this.skippedCorrupt(name, "on this device", notes);
		// A file that is missing here but was synced before reads as unchanged, never as "everything deleted".
		const localText = current.text ?? baseText;
		let mergedText: string;
		let conflicts = 0;
		if (remoteText === null) mergedText = localText!;
		else if (localText === null) mergedText = remoteText;
		else {
			const result = mergeDocument(name, baseText ? JSON.parse(baseText) : {}, JSON.parse(localText), JSON.parse(remoteText));
			mergedText = JSON.stringify(result.merged);
			conflicts = result.conflicts;
		}
		if (this.replica.docHash(name, mergedText) !== this.replica.docHash(name, current.text) && this.replica.writeDoc(name, mergedText)) this.applied.add(name);
		const mergedHash = this.replica.docHash(name, mergedText)!;
		const remoteNow = this.replica.docHash(name, remoteText);
		if (mergedHash !== remoteNow) {
			const blob = sha256(mergedText);
			await this.upload(blob, { data: Buffer.from(mergedText, "utf-8") }, manifest.limits.chunkBytes);
			const answer = await this.commit({ op: "doc", name, blob, ifMatch: remoteNow, keepPrevious: conflicts > 0 });
			if (!answer) return;
			if (answer.hash && answer.hash !== mergedHash) {
				// The hub's build dropped a key it does not know. Its copy becomes the base, so the
				// missing key reads as "added here", never as "deleted there".
				saveBase(await this.downloadText(`doc=${encodeURIComponent(name)}`));
				state.docs[name] = answer.hash;
				notes.push({ kind: "skipped", text: "Some preferences are not known to the server's app version and stay on this device. Update the server to sync them." });
				return;
			}
		}
		// The base is what this device really holds now (a build that does not know a key drops it on write).
		const held = this.replica.readDoc(name).text;
		if (held !== null) saveBase(held);
		state.docs[name] = mergedHash;
	}

	// ─── attached files ──────────────────────────────────────────────────────

	private async syncAttachments(manifest: Manifest, notes: SyncNote[], problems: string[]): Promise<void> {
		const state = this.loadState();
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
		const max = Math.min(manifest.limits.maxAttachmentBytes, this.env.maxAttachmentBytes);
		for (const reference of [...references].sort()) {
			const found = this.replica.referencedFiles(reference);
			if (found.skippedFolder) notes.push({ kind: "folder", text: `${reference} — not synced: folders sync only from the app's attachments folder.` });
			for (const { path: original, file } of found.files) {
				await this.step(original, problems, async () => {
					const stat = fs.statSync(/* turbopackIgnore: true */ file);
					if (stat.size > max) { notes.push({ kind: "too-large", text: `${original} — not synced: too large (limit ${Math.floor(max / (1024 * 1024))} MB).` }); return; }
					const seen = state.files[file];
					const hash = seen && seen.s === stat.size && seen.m === stat.mtimeMs ? seen.h : await hashFileStream(file);
					state.files[file] = { s: stat.size, m: stat.mtimeMs, h: hash };
					if (manifest.attachments[original]?.hash === hash) { state.attachments[original] = hash; return; }
					await this.upload(hash, { file }, manifest.limits.chunkBytes);
					if (await this.commit({ op: "attach", path: original, blob: hash })) state.attachments[original] = hash;
				});
			}
		}
		for (const [original, entry] of Object.entries(manifest.attachments)) {
			// A path that exists on this device is this device's own file; it is never replaced.
			if (this.env.hasLocalFile(original)) continue;
			const target = this.replica.syncedAttachmentPath(original);
			if (!target || (state.attachments[original] === entry.hash && fs.existsSync(/* turbopackIgnore: true */ target))) continue;
			await this.step(original, problems, async () => {
				const temp = await this.download(`attachment=${encodeURIComponent(original)}`, entry.hash);
				fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(target), { recursive: true });
				fs.renameSync(/* turbopackIgnore: true */ temp, target);
				state.attachments[original] = entry.hash;
			});
		}
	}
}

const REVOKED_MESSAGE = "This device's access was removed on the server. Unlink it, then link again to keep syncing.";

/** The layout file merges position by position; when both moved the same node the newer file's position is used. Nothing else in it is user data. */
function mergeDocument(name: string, base: unknown, local: unknown, remote: unknown): { merged: unknown; conflicts: number } {
	if (name !== "graph/positions.json") return mergeJson(base, local, remote);
	const l = local as { positions?: unknown; updatedAt?: unknown };
	const r = remote as { positions?: unknown; updatedAt?: unknown };
	const b = (base ?? {}) as { positions?: unknown };
	const localNewer = String(l.updatedAt ?? "") >= String(r.updatedAt ?? "");
	const positions = localNewer ? mergeJson(b.positions ?? {}, l.positions ?? {}, r.positions ?? {}) : mergeJson(b.positions ?? {}, r.positions ?? {}, l.positions ?? {});
	return { merged: { positions: positions.merged, updatedAt: localNewer ? l.updatedAt : r.updatedAt }, conflicts: 0 };
}
