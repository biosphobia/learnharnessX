"use client";

/**
 * Sync status in the browser (docs/sync.md): one reader of
 * GET /api/sync-control, refreshed by the `sync-changed` event, and the
 * small sidebar line a linked device shows (synced / syncing / offline /
 * error). The line also tells the server when the window returns to the
 * foreground, which is one of the moments a device syncs.
 */

import { useCallback, useEffect, useState } from "react";
import type { SyncControlStatus, SyncDeviceStatus } from "@/src/core";
import { useServerEvent } from "@/components/server-events";
import { notifySettingsSaved } from "@/components/settings-signal";
import { BrailleSpinner } from "@/components/braille-spinner";
import { cn } from "@/lib/utils";

/** The status, or null until the first read (and after a failed one). */
export function useSyncStatus(): { status: SyncControlStatus | null; refresh: () => Promise<void> } {
	const [status, setStatus] = useState<SyncControlStatus | null>(null);
	const refresh = useCallback(async () => {
		try {
			const response = await fetch("/api/sync-control", { cache: "no-store" });
			if (response.ok) setStatus((await response.json()) as SyncControlStatus);
		} catch { /* the next event or mount reads again */ }
	}, []);
	useEffect(() => { void refresh(); }, [refresh]);
	useServerEvent("sync-changed", (event) => {
		void refresh();
		// Preferences that arrived from another device: readers of the settings record read again.
		if (event.applied === "settings") for (const section of ["agent", "appearance", "graph", "compaction", "dictation"] as const) notifySettingsSaved(section);
	});
	return { status, refresh };
}

export function syncPhaseLabel(device: SyncDeviceStatus): string {
	switch (device.phase) {
		case "syncing": return "Syncing…";
		case "offline": return "Offline";
		case "error": return "Sync problem";
		case "synced": return "Synced";
		default: return "Not linked";
	}
}

/** Sidebar line. Renders nothing on a hosted server or an unlinked device. */
export function SyncStatusLine({ onOpen }: { onOpen: () => void }) {
	const { status } = useSyncStatus();
	const linked = status?.role === "device" && status.device?.linked === true;
	useEffect(() => {
		if (!linked) return;
		const onVisible = () => {
			if (document.visibilityState !== "visible") return;
			void fetch("/api/sync-control/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => undefined);
		};
		document.addEventListener("visibilitychange", onVisible);
		return () => document.removeEventListener("visibilitychange", onVisible);
	}, [linked]);
	if (!linked || !status?.device) return null;
	const device = status.device;
	return (
		<button
			type="button"
			onClick={onOpen}
			data-testid="sync-status"
			data-phase={device.phase}
			title={device.error ?? (device.phase === "offline" ? "Changes sync when the connection returns." : undefined)}
			className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
		>
			{device.phase === "syncing"
				? <BrailleSpinner label="Syncing" />
				: <span aria-hidden="true" className={cn("size-1.5 rounded-full", device.phase === "synced" ? "bg-muted-foreground/60" : device.phase === "offline" ? "border border-muted-foreground/60" : "bg-error")} />}
			<span role="status">{syncPhaseLabel(device)}</span>
		</button>
	);
}
