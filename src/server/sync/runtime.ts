/**
 * Sync in the running server (docs/sync.md): the one Hub or Device of this
 * process, wired to the real data folder, and the device's schedule.
 *
 * A hosted server is the hub. Every other server (Android, desktop, local
 * browser) is a device, which syncs:
 *   - at start,
 *   - a few seconds after a local change (the event bus, plus file watchers
 *     for changes that announce nothing: preferences, themes, prompts),
 *   - when the hub reports a change (a small poll every 30 s),
 *   - every 3 minutes regardless,
 *   - when the window returns to the foreground or the user presses
 *     "Sync now" (POST /api/sync-control/sync).
 * A turn finishing is a local change (`turn-settled`), which is how a
 * session skipped mid-turn syncs once the turn is over.
 *
 * The sync client lives in the server process that owns the data folder,
 * so the "one server per data folder" rule covers it: its writes are
 * synchronous blocks like the stores' own (replica.ts).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AUTH_FILE, PATHS } from "../../../config.ts";
import { emit, subscribe, type ServerEventType } from "../../core/events.ts";
import { setDeletionListener } from "../../store/deletion-hook.ts";
import { resolvePolicy, setSourcePathAlias } from "../../agent/tools/file-access.ts";
import { resolveSourcePath } from "../../agent/tools/fs-shared.ts";
import { compactionInFlight } from "../compaction.ts";
import { fileAccessPolicy } from "../file-access.ts";
import { hostedMode, verifyOwnerPassword } from "../hosted-access.ts";
import { isTurnRunning } from "../turn-liveness.ts";
import { Device } from "./device.ts";
import { Hub } from "./hub.ts";
import { DEFAULT_MAX_ATTACHMENT_BYTES, type SyncEnv } from "./replica.ts";

const LOCAL_CHANGE_DELAY_MS = 4_000;
const HUB_POLL_MS = 30_000;
const FULL_SYNC_MS = 3 * 60_000;
/** Local changes that announce themselves on the event bus. */
const LOCAL_CHANGE_EVENTS: ReadonlySet<ServerEventType> = new Set(["turn-settled", "chats-changed", "record-changed", "sources-changed", "side-chats-changed", "jobs-changed"]);
const WATCHED = ["", "boards", "graph", "themes", "prompts"];

export interface SyncRuntime {
	hub: Hub | null;
	device: Device | null;
	/** Ask for a sync soon (devices only). */
	kick(delayMs?: number): void;
}

interface SyncGlobal {
	__lhSync?: SyncRuntime;
}

/** Where attached files live on this device. Android's shell copies picked files
 *  to $HOME/Attachments (android ServerRuntime.kt); elsewhere it is a folder in the data area. */
export function attachmentsDirectory(env: NodeJS.ProcessEnv = process.env): string {
	if (env.LH_ATTACHMENTS_DIR) return path.resolve(/* turbopackIgnore: true */ env.LH_ATTACHMENTS_DIR);
	// Android and the hosted server both keep attachments under the home folder (attachment-uploads.ts).
	if (env.LH_ANDROID_HOST === "1" || hostedMode(env)) return path.join(/* turbopackIgnore: true */ os.homedir(), "Attachments");
	return path.join(/* turbopackIgnore: true */ PATHS.data, "attachments");
}

function environment(): SyncEnv {
	const megabytes = Number(process.env.LH_SYNC_MAX_ATTACHMENT_MB);
	return {
		dataDir: PATHS.data,
		secretsDir: path.dirname(AUTH_FILE),
		attachmentsDir: attachmentsDirectory(),
		isBusy: (chatId) => isTurnRunning(chatId) || compactionInFlight(chatId),
		emit,
		// Exactly the tutor's own rule: the sensitive-location denials and the user's File access setting.
		readablePath: (file) => {
			if (!fs.existsSync(/* turbopackIgnore: true */ file)) return null;
			try { return resolveSourcePath(file, resolvePolicy(fileAccessPolicy())); } catch { return null; }
		},
		hasLocalFile: (file) => fs.existsSync(/* turbopackIgnore: true */ file),
		fetch: (input, init) => fetch(input, init),
		now: () => Date.now(),
		deviceName: process.env.LH_ANDROID_HOST === "1" ? "Android" : os.hostname() || "Computer",
		maxAttachmentBytes: Number.isFinite(megabytes) && megabytes > 0 ? megabytes * 1024 * 1024 : DEFAULT_MAX_ATTACHMENT_BYTES,
	};
}

function freeBytes(dir: string): number {
	const stat = fs.statfsSync(/* turbopackIgnore: true */ dir);
	return stat.bavail * stat.bsize;
}

function start(): SyncRuntime {
	const env = environment();
	if (hostedMode()) {
		const hub = new Hub(env, (password) => verifyOwnerPassword(password));
		setDeletionListener((file) => hub.replica.keepBeforeDelete(file));
		setSourcePathAlias((requested) => hub.replica.aliasFor(requested));
		return { hub, device: null, kick: () => {} };
	}
	const device = new Device(env, freeBytes);
	setDeletionListener((file) => device.keepBeforeDelete(file));
	setSourcePathAlias((requested) => device.replica.aliasFor(requested));

	let timer: ReturnType<typeof setTimeout> | undefined;
	let due = Infinity;
	const watchers = new Map<string, fs.FSWatcher>();
	const watch = () => {
		for (const name of WATCHED) {
			if (watchers.has(name)) continue;
			try {
				const watcher = fs.watch(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ PATHS.data, name), (_event, file) => {
					// In the data folder itself only settings.json matters; sync's own folder must never wake sync.
					if (name === "" && file !== "settings.json") return;
					kick(LOCAL_CHANGE_DELAY_MS);
				});
				watcher.on("error", () => { watcher.close(); watchers.delete(name); });
				watcher.unref();
				watchers.set(name, watcher);
			} catch { /* the folder does not exist yet; tried again after the next sync */ }
		}
	};
	const kick = (delayMs = 0) => {
		if (!device.linked) return;
		const at = Date.now() + delayMs;
		if (at >= due) return;
		clearTimeout(timer);
		due = at;
		timer = setTimeout(() => {
			due = Infinity;
			void device.sync().catch((error) => console.error("[sync] run failed:", error)).finally(watch);
		}, delayMs);
		timer.unref();
	};
	subscribe((event) => {
		if (LOCAL_CHANGE_EVENTS.has(event.type) && !device.announcing) kick(LOCAL_CHANGE_DELAY_MS);
	});
	setInterval(() => kick(), FULL_SYNC_MS).unref();
	setInterval(() => {
		void device.hubChanged().then((changed) => { if (changed) kick(); }).catch(() => undefined);
	}, HUB_POLL_MS).unref();
	watch();
	kick();
	return { hub: null, device, kick };
}

/** The process's sync runtime, started on first use (sync/start.ts calls this when the first API route loads). */
export function syncRuntime(): SyncRuntime {
	const g = globalThis as typeof globalThis & SyncGlobal;
	return (g.__lhSync ??= start());
}
