import { getChat, stores } from "@/src/server";
import { BOARD_MAX_BYTES } from "@/src/core";

const unreadable = (error: unknown) => Response.json(
	{ error: `This session's board could not be read: ${error instanceof Error ? error.message : String(error)}` },
	{ status: 500 },
);

/**
 * The session's drawing board (data/boards/<id>.json). GET returns
 * `{ board }`, null when the session has none. PUT `{ strokes }` replaces
 * the strokes and returns the stored `{ board }`; `updatedAt` moves only
 * when the strokes differ from what is saved.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	if (!getChat(id)) return Response.json({ error: "Not found" }, { status: 404 });
	try { return Response.json({ board: stores.boardStore.readBoard(id) }, { headers: { "Cache-Control": "no-store" } }); }
	catch (error) { return unreadable(error); }
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	if (!getChat(id)) return Response.json({ error: "Not found" }, { status: 404 });
	const text = await req.text().catch(() => null);
	if (text === null) return Response.json({ error: "Unreadable request body" }, { status: 400 });
	if (Buffer.byteLength(text) > BOARD_MAX_BYTES) return Response.json({ error: "The board is too large to save" }, { status: 413 });
	let body: { strokes?: unknown } | null;
	try { body = JSON.parse(text) as { strokes?: unknown } | null; }
	catch { return Response.json({ error: "Invalid JSON" }, { status: 400 }); }
	if (body === null || typeof body !== "object") return Response.json({ error: "Expected { strokes }" }, { status: 400 });
	// An unreadable saved board is a server fault, not a bad request: refuse
	// to replace it rather than report the learner's strokes as invalid.
	try { stores.boardStore.readBoard(id); }
	catch (error) { return unreadable(error); }
	try { return Response.json({ board: stores.boardStore.writeBoard(id, body.strokes) }); }
	catch (error) { return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 }); }
}
