/**
 * POST /api/sync-control/<action> — the Settings → Sync actions
 * (docs/sync.md; the list is in src/server/sync/control.ts).
 *
 *   On a device:  link { address, password, name } · unlink · sync { wait? }
 *                 · snapshot-restore { id } · snapshot-delete { id }
 *   On the hub:   revoke { id } · restore { id }
 *
 *   → 200 { ok: true } (202 for a scheduled sync) or 4xx { error }.
 */

import { syncControlAction } from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
	const { action } = await params;
	const body = (await request.json().catch(() => ({}))) as Record<string, unknown> | null;
	try {
		const result = await syncControlAction(action, body && typeof body === "object" ? body : {});
		return Response.json(result.body, { status: result.status, headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		return Response.json({ error: error instanceof Error ? error.message : "Sync failed." }, { status: 500 });
	}
}
