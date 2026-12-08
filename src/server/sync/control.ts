/**
 * The Settings → Sync surface, `/api/sync-control` (docs/sync.md). These
 * routes sit behind the app's ordinary API gate (the desktop/Android
 * capability, or the owner's session on a hosted server), unlike the
 * device-facing `/api/sync/**`.
 *
 *   GET  /api/sync-control            → SyncControlStatus
 *   POST /api/sync-control/link       { address, password, name }   (device)
 *   POST /api/sync-control/unlink                                    (device)
 *   POST /api/sync-control/sync       sync now / window came to the foreground (device)
 *   POST /api/sync-control/snapshot-restore { id }                   (device)
 *   POST /api/sync-control/snapshot-delete  { id }                   (device)
 *   POST /api/sync-control/revoke     { id }                         (hub)
 *   POST /api/sync-control/restore    { id }                         (hub)
 */

import type { SyncControlStatus } from "../../core/sync.ts";
import { RECOVERY_DAYS } from "./hub.ts";
import { handleHubRequest } from "./hub-http.ts";
import { syncRuntime } from "./runtime.ts";

export function syncControlStatus(): SyncControlStatus {
	const { hub, device } = syncRuntime();
	if (hub) return { role: "hub", hub: { devices: hub.devices(), recovery: hub.recovery(), recoveryDays: RECOVERY_DAYS } };
	return { role: "device", device: device!.status() };
}

export async function syncControlAction(action: string, body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
	const runtime = syncRuntime();
	const refused = (error: string, status = 400) => ({ status, body: { error } });
	const done = (result: { ok: true } | { ok: false; error: string }) => (result.ok ? { status: 200, body: { ok: true } } : refused(result.error));
	const id = typeof body.id === "string" ? body.id : "";
	if (runtime.hub) {
		if (action === "revoke") return runtime.hub.revoke(id) ? { status: 200, body: { ok: true } } : refused("That device is not linked.", 404);
		if (action === "restore") return done(runtime.hub.restore(id));
		return refused("This is the sync server; devices link to it from their own Settings.");
	}
	const device = runtime.device!;
	if (action === "link") {
		if (typeof body.address !== "string" || typeof body.password !== "string" || !body.address.trim() || !body.password) {
			return refused("Enter the server address and the owner password.");
		}
		const result = await device.linkTo(body.address, body.password, typeof body.name === "string" ? body.name : "");
		if (result.ok) runtime.kick();
		return done(result);
	}
	if (action === "unlink") {
		await device.unlink();
		return { status: 200, body: { ok: true } };
	}
	if (action === "sync") {
		if (!device.linked) return refused("This device is not linked.");
		// "Sync now" waits for the result; the foreground ping only schedules one.
		if (body.wait === true) return { status: 200, body: await device.sync() };
		runtime.kick();
		return { status: 202, body: { ok: true } };
	}
	if (action === "snapshot-restore") return done(await device.restoreSnapshot(id));
	if (action === "snapshot-delete") return device.deleteSnapshot(id) ? { status: 200, body: { ok: true } } : refused("That safety copy no longer exists.", 404);
	return refused("Unknown action.", 404);
}

/** `/api/sync/**` on a hosted server; 404 everywhere else. */
export async function syncHubResponse(request: Request, segments: readonly string[]): Promise<Response> {
	const { hub } = syncRuntime();
	if (!hub) return Response.json({ error: "This server is not a sync server." }, { status: 404, headers: { "Cache-Control": "no-store" } });
	try {
		return await handleHubRequest(hub, request, segments);
	} catch (error) {
		console.error("[sync] hub request failed:", error);
		return Response.json({ error: "The sync server could not handle the request." }, { status: 500, headers: { "Cache-Control": "no-store" } });
	}
}
