/**
 * /api/sync-control — the Settings → Sync surface (docs/sync.md).
 *
 *   GET → 200 SyncControlStatus (src/core/sync.ts): on a device, its link,
 *         status, notes and local safety copies; on a hosted server, the
 *         linked devices and the 30-day recovery list.
 */

import { syncControlStatus } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET() {
	try {
		return Response.json(syncControlStatus(), { headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		return Response.json({ error: error instanceof Error ? error.message : "Sync status is unavailable." }, { status: 500 });
	}
}
