"use client";

/**
 * Settings → Sync (docs/sync.md). On a device (Android, desktop, a local
 * browser): the link form, then status, "Sync now", unlink and the safety
 * copies taken before the first sync. On the hosted server: the linked
 * devices with revoke, and the items kept for recovery with restore.
 */

import { useState, type ReactNode } from "react";
import type { SyncDeviceStatus, SyncLinkedDevice, SyncRecoveryEntry, SyncSnapshotInfo } from "@/src/core";
import { Button } from "@/components/ui/button";
import { BrailleSpinner } from "@/components/braille-spinner";
import { syncPhaseLabel, useSyncStatus } from "@/components/sync-status";
import { SettingsGroup, SettingsRow } from "./controls.tsx";

const FIELD = "h-7 w-64 min-w-0 rounded-sm border border-border bg-background px-1.5 font-ui text-xs text-foreground outline-none placeholder:text-muted-foreground/60 focus:border-muted-foreground/50 max-sm:w-full";

async function act(action: string, body: Record<string, unknown> = {}): Promise<string | null> {
	try {
		const response = await fetch(`/api/sync-control/${action}`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		const result = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
		if (response.ok && result.ok !== false) return null;
		return result.error ?? "That did not work. Try again.";
	} catch {
		return "This app's own server did not answer. Try again.";
	}
}

function when(iso: string | null): string {
	if (!iso) return "never";
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? "unknown" : date.toLocaleString();
}

function megabytes(bytes: number): string {
	return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** A button that asks once more before it acts. */
function ConfirmButton({ label, confirm, busy, testid, onConfirm }: { label: string; confirm: string; busy?: boolean; testid?: string; onConfirm: () => void }) {
	const [armed, setArmed] = useState(false);
	return (
		<Button
			type="button"
			size="xs"
			variant={armed ? "destructive" : "outline"}
			className="cursor-pointer disabled:cursor-not-allowed"
			data-testid={testid}
			disabled={busy}
			onBlur={() => setArmed(false)}
			onClick={() => {
				if (!armed) return setArmed(true);
				setArmed(false);
				onConfirm();
			}}
		>
			{armed ? confirm : label}
		</Button>
	);
}

function Problem({ children }: { children: ReactNode }) {
	return <p role="alert" data-testid="sync-error" className="whitespace-pre-wrap break-words text-xs text-error">{children}</p>;
}

export function SyncSection() {
	const { status, refresh } = useSyncStatus();
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const run = async (name: string, action: string, body?: Record<string, unknown>) => {
		setBusy(name);
		setError(null);
		const problem = await act(action, body);
		setError(problem);
		await refresh();
		setBusy(null);
		return problem === null;
	};
	if (!status) return <p role="status" className="text-xs text-muted-foreground">Loading…</p>;
	return (
		<>
			{error && <Problem>{error}</Problem>}
			{status.role === "hub" && status.hub
				? <HubView devices={status.hub.devices} recovery={status.hub.recovery} recoveryDays={status.hub.recoveryDays} busy={busy} run={run} />
				: status.device
					? status.device.linked
						? <LinkedView device={status.device} busy={busy} run={run} />
						: <LinkForm device={status.device} busy={busy} run={run} />
					: null}
			{status.role === "device" && status.device && status.device.snapshots.length > 0 && (
				<Snapshots snapshots={status.device.snapshots} busy={busy} run={run} />
			)}
		</>
	);
}

type Run = (name: string, action: string, body?: Record<string, unknown>) => Promise<boolean>;

function LinkForm({ device, busy, run }: { device: SyncDeviceStatus; busy: string | null; run: Run }) {
	const [address, setAddress] = useState("");
	const [password, setPassword] = useState("");
	const [name, setName] = useState(device.suggestedName);
	const linking = busy === "link";
	const submit = async () => {
		if (await run("link", "link", { address, password, name })) setPassword("");
	};
	return (
		<form
			data-testid="sync-link-form"
			className="flex flex-col gap-2"
			onSubmit={(event) => { event.preventDefault(); void submit(); }}
		>
			<p className="text-xs text-muted-foreground">
				Link this device to your LearnHarness server to keep sessions, the knowledge graph, preferences and attached files the same everywhere.
				Linking merges both sides; nothing is replaced. A safety copy of this device&rsquo;s data is taken first.
			</p>
			<SettingsRow label="Server address" testid="row-sync-address">
				<input className={FIELD} type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} required
					aria-label="Server address" data-testid="sync-address" placeholder="https://learn.example.com"
					value={address} disabled={linking} onChange={(event) => setAddress(event.target.value)} />
			</SettingsRow>
			<SettingsRow label="Owner password" hint="Used once to link. It is not stored on this device." testid="row-sync-password">
				<input className={FIELD} type="password" autoComplete="off" required
					aria-label="Owner password" data-testid="sync-password"
					value={password} disabled={linking} onChange={(event) => setPassword(event.target.value)} />
			</SettingsRow>
			<SettingsRow label="Device name" hint="Shown on the server, and on copies kept after a conflict." testid="row-sync-name">
				<input className={FIELD} type="text" maxLength={60}
					aria-label="Device name" data-testid="sync-name"
					value={name} disabled={linking} onChange={(event) => setName(event.target.value)} />
			</SettingsRow>
			<div className="flex justify-end">
				<Button type="submit" size="xs" className="cursor-pointer disabled:cursor-not-allowed" data-testid="sync-link" disabled={linking || !address.trim() || !password} aria-busy={linking}>
					{linking && <BrailleSpinner label="Linking" className="text-current" />}
					Link
				</Button>
			</div>
		</form>
	);
}

function LinkedView({ device, busy, run }: { device: SyncDeviceStatus; busy: string | null; run: Run }) {
	const syncing = busy === "sync" || device.phase === "syncing";
	return (
		<>
			<SettingsRow
				label={syncPhaseLabel(device)}
				testid="row-sync-status"
				hint={
					<>
						<span className="block break-all">{device.deviceName ? `${device.deviceName} · ` : ""}{device.hubUrl}</span>
						<span className="block" data-testid="sync-last">Last synced: {when(device.lastSyncAt)}</span>
						{device.error && <span className="block text-error" role="alert">{device.error}</span>}
					</>
				}
			>
				<Button type="button" size="xs" variant="outline" className="cursor-pointer disabled:cursor-not-allowed" data-testid="sync-now" disabled={syncing} aria-busy={syncing} onClick={() => void run("sync", "sync", { wait: true })}>
					{syncing && <BrailleSpinner label="Syncing" />}
					Sync now
				</Button>
			</SettingsRow>
			{device.notes.length > 0 && (
				<ul data-testid="sync-notes" className="flex flex-col gap-1 text-xs text-muted-foreground">
					{device.notes.map((note, index) => <li key={index} data-kind={note.kind} className="break-words">{note.text}</li>)}
				</ul>
			)}
			<SettingsRow label="Unlink this device" hint="Stops syncing. Everything stays on this device and on the server." testid="row-sync-unlink">
				<ConfirmButton label="Unlink" confirm="Unlink now" testid="sync-unlink" busy={busy !== null} onConfirm={() => void run("unlink", "unlink")} />
			</SettingsRow>
		</>
	);
}

function Snapshots({ snapshots, busy, run }: { snapshots: SyncSnapshotInfo[]; busy: string | null; run: Run }) {
	return (
		<SettingsGroup label="Safety copies" testid="sync-snapshots">
			<p className="text-xs text-muted-foreground">
				Copies of this device&rsquo;s data, kept until you delete them. Restoring one puts this device back to that moment, unlinks it, and keeps a copy of the current data first.
			</p>
			{snapshots.map((snapshot) => (
				<SettingsRow
					key={snapshot.id}
					label={snapshot.reason === "before-first-sync" ? "Before first sync" : "Before a restore"}
					hint={`${when(snapshot.createdAt)} · ${megabytes(snapshot.bytes)}`}
					testid={`sync-snapshot-${snapshot.id}`}
				>
					<span className="flex shrink-0 gap-1.5">
						<ConfirmButton label="Restore" confirm="Restore now" testid="sync-snapshot-restore" busy={busy !== null} onConfirm={() => void run("snapshot", "snapshot-restore", { id: snapshot.id })} />
						<ConfirmButton label="Delete" confirm="Delete now" testid="sync-snapshot-delete" busy={busy !== null} onConfirm={() => void run("snapshot", "snapshot-delete", { id: snapshot.id })} />
					</span>
				</SettingsRow>
			))}
		</SettingsGroup>
	);
}

const RECOVERY_KIND: Record<SyncRecoveryEntry["kind"], string> = {
	session: "Session",
	theme: "Theme",
	prompt: "Prompt",
	"graph-lines": "Knowledge graph entries",
	source: "Source",
	doc: "Settings or graph file",
};

function HubView({ devices, recovery, recoveryDays, busy, run }: { devices: SyncLinkedDevice[]; recovery: SyncRecoveryEntry[]; recoveryDays: number; busy: string | null; run: Run }) {
	return (
		<>
			<SettingsGroup label="Linked devices" testid="sync-devices">
				{devices.length === 0 && (
					<p className="text-xs text-muted-foreground">No device is linked. Open Settings → Sync in the Android or desktop app and enter this server&rsquo;s address and your password.</p>
				)}
				{devices.map((device) => (
					<SettingsRow key={device.id} label={device.name} hint={`Last synced: ${when(device.lastSyncAt)} · linked ${when(device.createdAt)}`} testid={`sync-device-${device.id}`}>
						<ConfirmButton label="Revoke" confirm="Revoke now" testid="sync-revoke" busy={busy !== null} onConfirm={() => void run("revoke", "revoke", { id: device.id })} />
					</SettingsRow>
				))}
			</SettingsGroup>
			<SettingsGroup label="Recovery" testid="sync-recovery">
				<p className="text-xs text-muted-foreground">Deleted and replaced items are kept here for {recoveryDays} days.</p>
				{recovery.length === 0 && <p className="text-xs text-muted-foreground/70">Nothing to recover.</p>}
				{recovery.map((entry) => (
					<SettingsRow
						key={entry.id}
						label={entry.title || entry.key}
						hint={`${RECOVERY_KIND[entry.kind]} · ${entry.reason === "deleted" ? "deleted" : "replaced"} by ${entry.by} · ${when(entry.at)} · kept until ${when(entry.expiresAt)}`}
						testid={`sync-recovery-${entry.id}`}
					>
						<Button type="button" size="xs" variant="outline" className="cursor-pointer disabled:cursor-not-allowed" data-testid="sync-restore" disabled={busy !== null} onClick={() => void run("restore", "restore", { id: entry.id })}>Restore</Button>
					</SettingsRow>
				))}
			</SettingsGroup>
		</>
	);
}
