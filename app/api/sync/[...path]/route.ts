/**
 * /api/sync/** — the sync hub's device-facing routes (docs/sync.md), served
 * only by a hosted server. A hosted server's access gate lets these paths
 * through without the owner's browser session, so every request
 * authenticates itself in the handler: `link` with the owner password,
 * everything else with the device's bearer token. The route list and the
 * shapes are in src/server/sync/hub-http.ts.
 */

import { syncHubResponse } from "@/src/server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ path: string[] }> };

async function handle(request: Request, { params }: Context): Promise<Response> {
	return syncHubResponse(request, (await params).path);
}

export { handle as GET, handle as POST, handle as PUT };
