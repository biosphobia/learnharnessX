/**
 * Local snapshots of the data folder (docs/sync.md). One is taken before a
 * device's first sync and before a snapshot is restored, and is kept until
 * the user deletes it. A snapshot is a plain copy under
 * `<data>/sync/snapshots/<id>/data/`, written file by file; `meta.json` is
 * written last, so an interrupted copy is never offered for restore.
 *
 * Left out: `debug/` (logs), `plugins/` (plugin code, reinstallable) and
 * `sync/` itself. Keys and sign-ins live outside the data folder and are
 * not part of a snapshot.
 */

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomicSync } from "../../store/atomic-write.ts";
import type { SyncSnapshotInfo } from "../../core/sync.ts";
import { folderBytes, type Replica } from "./replica.ts";

export const SNAPSHOT_SKIP: ReadonlySet<string> = new Set(["debug", "plugins", "sync"]);
/** Room left free beyond the copy itself, so the app can keep writing afterwards. */
const SPACE_MARGIN_BYTES = 16 * 1024 * 1024;

export type SnapshotInfo = SyncSnapshotInfo;

export class NotEnoughSpaceError extends Error {
	constructor(needed: number, free: number) {
		super(`Not enough free space for a safety copy of your data (${megabytes(needed)} needed, ${megabytes(free)} free). Free up some space and try again.`);
	}
}

const megabytes = (bytes: number): string => `${Math.max(1, Math.ceil(bytes / (1024 * 1024)))} MB`;

function snapshotsDir(replica: Replica): string {
	return replica.syncPath("snapshots");
}

function walk(dir: string, prefix: string, skip: ReadonlySet<string>, out: string[]): void {
	let entries: fs.Dirent[];
	try { entries = fs.readdirSync(/* turbopackIgnore: true */ dir, { withFileTypes: true }); } catch { return; }
	for (const entry of entries) {
		if (!prefix && skip.has(entry.name)) continue;
		if (entry.name.includes(".tmp-")) continue; // leftovers of interrupted writes
		const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
		if (entry.isDirectory()) walk(path.join(/* turbopackIgnore: true */ dir, entry.name), rel, skip, out);
		else if (entry.isFile()) out.push(rel);
	}
}

/** Copy the data folder. Throws NotEnoughSpaceError, having written nothing, when the disk cannot hold the copy. */
export function createSnapshot(replica: Replica, reason: SnapshotInfo["reason"], freeBytes: (dir: string) => number): SnapshotInfo {
	const dataDir = replica.env.dataDir;
	fs.mkdirSync(/* turbopackIgnore: true */ dataDir, { recursive: true });
	const bytes = folderBytes(dataDir, SNAPSHOT_SKIP);
	const free = freeBytes(dataDir);
	if (free < bytes + SPACE_MARGIN_BYTES) throw new NotEnoughSpaceError(bytes + SPACE_MARGIN_BYTES, free);
	const now = replica.env.now();
	let id = new Date(now).toISOString().replace(/[:.]/g, "-");
	for (let n = 2; fs.existsSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ snapshotsDir(replica), id)); n++) id = `${id.replace(/_\d+$/, "")}_${n}`;
	const target = path.join(/* turbopackIgnore: true */ snapshotsDir(replica), id);
	const files: string[] = [];
	walk(dataDir, "", SNAPSHOT_SKIP, files);
	for (const rel of files) {
		const to = path.join(/* turbopackIgnore: true */ target, "data", ...rel.split("/"));
		fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(to), { recursive: true });
		fs.copyFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dataDir, ...rel.split("/")), to);
	}
	fs.mkdirSync(/* turbopackIgnore: true */ target, { recursive: true });
	const info: SnapshotInfo = { id, createdAt: new Date(now).toISOString(), bytes, reason };
	writeFileAtomicSync(path.join(/* turbopackIgnore: true */ target, "meta.json"), JSON.stringify(info, null, "\t"));
	return info;
}

export function listSnapshots(replica: Replica): SnapshotInfo[] {
	let names: string[];
	try { names = fs.readdirSync(/* turbopackIgnore: true */ snapshotsDir(replica)); } catch { return []; }
	const out: SnapshotInfo[] = [];
	for (const name of names.sort().reverse()) {
		try {
			const info = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ snapshotsDir(replica), name, "meta.json"), "utf-8")) as SnapshotInfo;
			if (info.id === name) out.push(info);
		} catch { /* interrupted copy */ }
	}
	return out;
}

export function deleteSnapshot(replica: Replica, id: string): boolean {
	if (!listSnapshots(replica).some((snapshot) => snapshot.id === id)) return false;
	fs.rmSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ snapshotsDir(replica), id), { recursive: true, force: true });
	return true;
}

/**
 * Make the data folder match the snapshot: every snapshot file is put back
 * (atomic rename per file), and files created since are removed. The caller
 * takes a fresh snapshot first, so this never destroys the only copy.
 */
export function restoreSnapshot(replica: Replica, id: string): boolean {
	if (!listSnapshots(replica).some((snapshot) => snapshot.id === id)) return false;
	const dataDir = replica.env.dataDir;
	const source = path.join(/* turbopackIgnore: true */ snapshotsDir(replica), id, "data");
	const wanted: string[] = [];
	walk(source, "", new Set(), wanted);
	for (const rel of wanted) {
		const from = path.join(/* turbopackIgnore: true */ source, ...rel.split("/"));
		const to = path.join(/* turbopackIgnore: true */ dataDir, ...rel.split("/"));
		const bytes = fs.readFileSync(/* turbopackIgnore: true */ from);
		let current: Buffer | null = null;
		try { current = fs.readFileSync(/* turbopackIgnore: true */ to); } catch { /* absent */ }
		if (current?.equals(bytes)) continue;
		fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(to), { recursive: true });
		const temp = `${to}.tmp-restore`;
		fs.writeFileSync(/* turbopackIgnore: true */ temp, bytes);
		fs.renameSync(/* turbopackIgnore: true */ temp, to);
	}
	const keep = new Set(wanted);
	const present: string[] = [];
	walk(dataDir, "", SNAPSHOT_SKIP, present);
	for (const rel of present) if (!keep.has(rel)) fs.rmSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dataDir, ...rel.split("/")), { force: true });
	return true;
}
