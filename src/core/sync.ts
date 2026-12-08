/**
 * Sync status shapes shared by the server (src/server/sync) and the
 * Settings/sidebar UI: what GET /api/sync-control returns. See docs/sync.md.
 */

export type SyncPhase = "unlinked" | "synced" | "syncing" | "offline" | "error";

export interface SyncNote {
	kind: "too-large" | "folder" | "kept-both" | "skipped";
	text: string;
	/** Set on notes about something that happened (kept-both); they stay listed for a week. */
	at?: string;
}

/** A local safety copy of the data folder. */
export interface SyncSnapshotInfo {
	id: string;
	createdAt: string;
	bytes: number;
	reason: "before-first-sync" | "before-restore";
}

export interface SyncDeviceStatus {
	linked: boolean;
	hubUrl: string | null;
	deviceName: string | null;
	/** Prefill for the link form's device name. */
	suggestedName: string;
	phase: SyncPhase;
	lastSyncAt: string | null;
	error: string | null;
	notes: SyncNote[];
	snapshots: SyncSnapshotInfo[];
}

/** An item the hub keeps after a deletion or an overwrite. */
export interface SyncRecoveryEntry {
	id: string;
	kind: "session" | "theme" | "prompt" | "graph-lines" | "source" | "doc";
	/** Record key, document name, or source id. */
	key: string;
	title: string;
	reason: "deleted" | "overwritten";
	/** The device that deleted or overwrote it. */
	by: string;
	at: string;
	expiresAt: string;
}

export interface SyncLinkedDevice {
	id: string;
	name: string;
	createdAt: string;
	lastSyncAt: string | null;
}

/** A hosted server is the hub; every other server is a device. */
export interface SyncControlStatus {
	role: "hub" | "device";
	device?: SyncDeviceStatus;
	hub?: { devices: SyncLinkedDevice[]; recovery: SyncRecoveryEntry[]; recoveryDays: number };
}
