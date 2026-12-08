/**
 * Sync merge rules (docs/sync.md). Pure: no file or network access, so every
 * rule here is unit-tested directly (tests/sync-merge.test.ts).
 *
 * Revisions are content hashes. A record is one or more files ("parts": a
 * session is its chat file plus an optional board file); `Parts` maps a part
 * name to the SHA-256 of that file's bytes, and an absent part has no key.
 */

import { createHash } from "node:crypto";

export type Parts = Record<string, string>;

export function sha256(data: string | Uint8Array): string {
	return createHash("sha256").update(data).digest("hex");
}

/** Key order must not change a hash: objects are written with sorted keys. */
export function canonicalJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(",")}]`;
	if (value && typeof value === "object") {
		const record = value as Record<string, unknown>;
		return `{${Object.keys(record).filter((key) => record[key] !== undefined).sort()
			.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
	}
	return JSON.stringify(value) ?? "null";
}

export function sameParts(a: Parts | null | undefined, b: Parts | null | undefined): boolean {
	if (!a || !b) return !a && !b;
	const keys = Object.keys(a);
	return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

/** One revision for a whole record, for display and conflict-copy ids. */
export function partsHash(parts: Parts): string {
	return sha256(canonicalJson(parts));
}

/** True when the hub still holds what this device last synced. A push that
 *  was interrupted between two parts leaves the hub with a mix of the base
 *  and our own new parts: that is our change, not somebody else's. */
export function remoteUnchanged(remote: Parts, base: Parts | null, local: Parts | null): boolean {
	if (!base) return false;
	const names = new Set([...Object.keys(remote), ...Object.keys(base)]);
	for (const name of names) {
		if (remote[name] === base[name]) continue;
		if (local && remote[name] !== undefined && remote[name] === local[name]) continue;
		return false;
	}
	return true;
}

export type RecordAction =
	/** Both sides hold the same bytes (or neither holds any): record the base. */
	| "settle"
	/** Only the hub changed: take its version. */
	| "pull"
	/** Only this device changed, or the hub has nothing: send ours. */
	| "push"
	/** Both changed: keep both (sessions) or newest wins with the other kept in recovery. */
	| "conflict"
	/** Deleted elsewhere and untouched here: delete here too. */
	| "delete-local"
	/** Deleted here on purpose: tell the hub, which keeps it in recovery. */
	| "delete-remote";

export interface RecordView {
	/** What is on this device now. */
	local: Parts | null;
	/** What both sides held at the last completed sync of this record. */
	base: Parts | null;
	/** What the hub holds now. */
	remote: Parts | null;
	/** The hub holds a deletion marker for the record. */
	tombstone: boolean;
	/** This device deleted the record on purpose (the stores' deletion seam
	 *  kept a copy). A file that is merely missing is not a deletion. */
	deletedHere: boolean;
}

/**
 * The whole decision for a file record. Nothing here consults a clock: which
 * side "changed" is decided by comparing hashes with the base, so a wrong
 * device time cannot cause a deletion or an overwrite.
 */
export function decideRecord(view: RecordView): RecordAction {
	const { local, base, remote, tombstone, deletedHere } = view;
	if (local && remote) {
		if (sameParts(local, remote)) return "settle";
		if (base && sameParts(local, base)) return "pull";
		if (remoteUnchanged(remote, base, local)) return "push";
		return "conflict";
	}
	if (local) {
		// The hub has no live copy. Only an explicit deletion marker deletes,
		// and only a copy that has not changed since it was last synced.
		if (tombstone && base && sameParts(local, base)) return "delete-local";
		return "push";
	}
	if (remote) {
		// Deleted here on purpose. The hub applies it only if its copy is still
		// the one this device knew; a version changed elsewhere is kept.
		if (deletedHere) return "delete-remote";
		return "pull";
	}
	// Gone on both sides. A copy kept by the deletion seam still goes to the
	// hub's recovery area.
	return deletedHere && !tombstone ? "delete-remote" : "settle";
}

/** Deterministic, so a retried conflict produces the same copy, not another one. */
export function conflictCopyId(id: string, loserRevision: string): string {
	return `${id}-c${loserRevision.slice(0, 8)}`;
}

export function conflictCopyTitle(title: string, deviceName: string): string {
	return `${title} (from ${deviceName})`;
}

// ─── Ledgers (JSONL) ─────────────────────────────────────────────────────────

/** The lines of a ledger file, trimmed, blank ones dropped. */
export function ledgerLines(text: string): string[] {
	const out: string[] = [];
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (trimmed) out.push(trimmed);
	}
	return out;
}

export function ledgerText(lines: readonly string[]): string {
	return lines.length ? `${lines.join("\n")}\n` : "";
}

/** A ledger line's identity is its text. */
export const lineHash = (line: string): string => sha256(line);

/**
 * Entry-by-entry union of two copies of a ledger.
 *
 * - The hub's order is kept, so every device ends with the same file and the
 *   existing "first line for an id wins" rule gives the same answer everywhere.
 * - Lines only this device has are added: lines after the last shared line go
 *   to the end in their own order (ordinary appends); a line between shared
 *   lines stays next to its neighbour (a deletion rewrote that line in place,
 *   and it must stay the first line for its id).
 * - A line whose hash is in `tombstones` was deliberately deleted and is not
 *   brought back. A line added after the deletion has a different hash and
 *   stays.
 */
export function mergeLedger(remote: readonly string[], local: readonly string[], tombstones: ReadonlySet<string>): string[] {
	const remoteHashes = new Set(remote.map(lineHash));
	const placed = new Set<string>();
	const kept: string[] = [];
	for (const line of remote) {
		const hash = lineHash(line);
		if (tombstones.has(hash) || placed.has(hash)) continue;
		placed.add(hash);
		kept.push(line);
	}
	const localHashes = local.map(lineHash);
	let lastShared = -1;
	localHashes.forEach((hash, index) => { if (remoteHashes.has(hash)) lastShared = index; });
	const START = "";
	const inserted = new Map<string, string[]>();
	const tail: string[] = [];
	local.forEach((line, index) => {
		const hash = localHashes[index]!;
		if (placed.has(hash) || tombstones.has(hash)) return;
		placed.add(hash);
		if (index > lastShared) { tail.push(line); return; }
		let anchor = START;
		for (let before = index - 1; before >= 0; before--) {
			if (placed.has(localHashes[before]!) && !tombstones.has(localHashes[before]!)) { anchor = localHashes[before]!; break; }
		}
		inserted.set(anchor, [...(inserted.get(anchor) ?? []), line]);
	});
	const out: string[] = [];
	const emitAfter = (anchor: string) => {
		for (const line of inserted.get(anchor) ?? []) {
			out.push(line);
			emitAfter(lineHash(line));
		}
	};
	emitAfter(START);
	for (const line of kept) {
		out.push(line);
		emitAfter(lineHash(line));
	}
	return [...out, ...tail];
}

// ─── JSON documents ──────────────────────────────────────────────────────────

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const jsonEqual = (a: unknown, b: unknown): boolean => canonicalJson(a) === canonicalJson(b);

/**
 * Three-way merge of JSON objects, key by key (arrays and scalars are whole
 * values). `base` is what both sides held at the last sync; with no base
 * (first link) it is `{}`, so nothing reads as deleted and both sides' keys
 * are kept. When both sides changed the same key to different values this
 * device's value is used and the conflict is counted, so the caller can keep
 * the hub's previous copy in recovery. A key deleted on one side and changed
 * on the other keeps the changed value.
 */
export function mergeJson(base: unknown, local: unknown, remote: unknown): { merged: unknown; conflicts: number } {
	const localList = idList(local);
	const remoteList = idList(remote);
	if (localList && remoteList) {
		// A list of items that each carry an `id` merges item by item; the hub's order comes first.
		const baseList = idList(base);
		const result = mergeJson(baseList ? byId(baseList) : {}, byId(localList), byId(remoteList));
		const items = result.merged as Record<string, unknown>;
		const order = [...remoteList.map((item) => item.id), ...localList.map((item) => item.id)];
		return { merged: [...new Set(order)].filter((id) => Object.hasOwn(items, id)).map((id) => items[id]), conflicts: result.conflicts };
	}
	if (!isPlainObject(local) || !isPlainObject(remote)) {
		if (jsonEqual(local, remote) || jsonEqual(remote, base)) return { merged: local, conflicts: 0 };
		if (jsonEqual(local, base)) return { merged: remote, conflicts: 0 };
		return { merged: local, conflicts: 1 };
	}
	const baseObject = isPlainObject(base) ? base : {};
	const merged: Record<string, unknown> = {};
	let conflicts = 0;
	for (const key of new Set([...Object.keys(remote), ...Object.keys(local)])) {
		const inLocal = Object.hasOwn(local, key);
		const inRemote = Object.hasOwn(remote, key);
		const inBase = Object.hasOwn(baseObject, key);
		const l = local[key];
		const r = remote[key];
		const b = baseObject[key];
		if (inLocal && inRemote) {
			if (jsonEqual(l, r)) merged[key] = l;
			else if (inBase && jsonEqual(l, b)) merged[key] = r;
			else if (inBase && jsonEqual(r, b)) merged[key] = l;
			else {
				const inner = mergeJson(inBase ? b : undefined, l, r);
				merged[key] = inner.merged;
				conflicts += inner.conflicts;
			}
		} else if (inLocal) {
			// Missing on the hub: deleted there only if it was synced before and
			// has not changed here since.
			if (!(inBase && jsonEqual(l, b))) merged[key] = l;
		} else if (!(inBase && jsonEqual(r, b))) merged[key] = r;
	}
	return { merged, conflicts };
}

type IdItem = Record<string, unknown> & { id: string };

function idList(value: unknown): IdItem[] | null {
	if (!Array.isArray(value)) return null;
	const seen = new Set<string>();
	for (const item of value) {
		if (!isPlainObject(item) || typeof item.id !== "string" || seen.has(item.id)) return null;
		seen.add(item.id);
	}
	return value as IdItem[];
}

const byId = (items: IdItem[]): Record<string, unknown> => Object.fromEntries(items.map((item) => [item.id, item]));

// ─── Settings ────────────────────────────────────────────────────────────────

/**
 * Which settings.json keys sync. Everything not listed stays on the device:
 * `version`, `general` (autoUpdate), `claudeCode`, `models`, `customProvider`,
 * `agent.models`, `agent.workerRequestConcurrency`, `agent.search`,
 * `agent.fileAccess`, and any key this build does not know. Model choices stay
 * local because they only work with a provider key or sign-in, and those do
 * not sync.
 */
export const SYNCED_SETTINGS: Readonly<Record<string, true | readonly string[]>> = {
	dictation: true,
	agent: ["tools", "graphTools", "prompts"],
	appearance: true,
	graph: true,
	compaction: true,
};

/** The synced part of a settings record. */
export function syncedSettings(record: unknown): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	if (!isPlainObject(record)) return out;
	for (const [section, rule] of Object.entries(SYNCED_SETTINGS)) {
		const value = record[section];
		if (!isPlainObject(value)) continue;
		if (rule === true) { out[section] = value; continue; }
		const picked: Record<string, unknown> = {};
		for (const key of rule) if (Object.hasOwn(value, key)) picked[key] = value[key];
		if (Object.keys(picked).length) out[section] = picked;
	}
	return out;
}

/** The record with its synced part replaced; device-local keys are untouched. */
export function withSyncedSettings(record: unknown, synced: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = isPlainObject(record) ? { ...record } : {};
	for (const [section, rule] of Object.entries(SYNCED_SETTINGS)) {
		const incoming = isPlainObject(synced[section]) ? synced[section] : undefined;
		if (rule === true) {
			if (incoming) out[section] = incoming;
			else delete out[section];
			continue;
		}
		const current: Record<string, unknown> = isPlainObject(out[section]) ? { ...out[section] } : {};
		for (const key of rule) {
			if (incoming && Object.hasOwn(incoming, key)) current[key] = incoming[key];
			else delete current[key];
		}
		if (Object.keys(current).length) out[section] = current;
		else delete out[section];
	}
	return out;
}

// ─── Attachment paths ────────────────────────────────────────────────────────

/**
 * Where a file from another device lives under this device's
 * `<attachments>/Synced` folder: the original absolute path, component by
 * component (`/home/a/n.pdf` → `home/a/n.pdf`, `C:\Users\a\n.pdf` →
 * `C_/Users/a/n.pdf`). A pure function of the path, so messages are never
 * rewritten and no lookup table can go stale. Null for anything that is not
 * an absolute path or that tries to climb out.
 */
export function syncedPathComponents(original: string): string[] | null {
	const windows = /^[a-z]:[\\/]/i.test(original) || original.startsWith("\\\\");
	if (!windows && !original.startsWith("/")) return null;
	const parts = original.split(windows ? /[\\/]+/ : /\/+/).filter(Boolean);
	const out: string[] = [];
	for (const part of parts) {
		if (part === "." || part === "..") return null;
		const safe = part.replace(/[<>:"|?*\\\u0000-\u001f]/g, "_");
		if (!safe || safe === "." || safe === "..") return null;
		out.push(safe);
	}
	return out.length ? out : null;
}
