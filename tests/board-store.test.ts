/**
 * Session boards: one JSON file per chat in <LH_DATA_DIR>/boards, outside the
 * chat record, with an updatedAt that moves only on content changes and a
 * lifetime tied to the session. Runs under an isolated LH_DATA_DIR (the seam
 * is set before any config-loading import).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-board-store-"));
process.env.LH_DATA_DIR = TMP_DATA;

const { boardStore } = await import("../src/store/boards.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { deleteChatSession } = await import("../src/server/chats.ts");
const { parseBoardFile, parseBoardStrokes } = await import("../src/core/boards.ts");

after(() => { fs.rmSync(TMP_DATA, { recursive: true, force: true }); });

const stroke = (i: string, extra: Record<string, unknown> = {}) => ({ i, c: "ink", s: 4, p: [0, 0, 0.5, 10.5, 20.5, 0.75], ...extra });
const file = (id: string) => path.join(TMP_DATA, "boards", `${id}.json`);

describe("board store", () => {
	it("keeps one versioned file per chat, outside the chat record", () => {
		const chat = chatStore.createChat("Board fixture");
		assert.equal(boardStore.readBoard(chat.id), null);
		assert.equal(boardStore.writeBoard(chat.id, []), null, "an empty board is not created");
		assert.equal(fs.existsSync(file(chat.id)), false);

		const saved = boardStore.writeBoard(chat.id, [stroke("a"), stroke("b", { sh: "circle", pen: 1, sent: 1 })], () => new Date("2026-01-02T03:04:05.000Z"))!;
		assert.deepEqual(saved, { version: 1, updatedAt: "2026-01-02T03:04:05.000Z", strokes: [stroke("a"), stroke("b", { sh: "circle", pen: 1, sent: 1 })] });
		assert.deepEqual(JSON.parse(fs.readFileSync(file(chat.id), "utf-8")), saved);
		assert.deepEqual(boardStore.readBoard(chat.id), saved);
		assert.deepEqual(fs.readdirSync(path.join(TMP_DATA, "boards")), [`${chat.id}.json`], "no temp file is left behind");
		assert.doesNotMatch(fs.readFileSync(path.join(TMP_DATA, "chats", `${chat.id}.json`), "utf-8"), /strokes/);
	});

	it("moves updatedAt only when the strokes change", () => {
		const chat = chatStore.createChat("Board versions");
		const first = boardStore.writeBoard(chat.id, [stroke("a")], () => new Date("2026-01-01T00:00:00.000Z"))!;
		const before = fs.statSync(file(chat.id)).mtimeMs;
		const same = boardStore.writeBoard(chat.id, [stroke("a")], () => new Date("2026-02-02T00:00:00.000Z"))!;
		assert.equal(same.updatedAt, first.updatedAt);
		assert.equal(fs.statSync(file(chat.id)).mtimeMs, before, "an unchanged board is not rewritten");
		const changed = boardStore.writeBoard(chat.id, [stroke("a", { sent: 1 })], () => new Date("2026-03-03T00:00:00.000Z"))!;
		assert.equal(changed.updatedAt, "2026-03-03T00:00:00.000Z");
		const cleared = boardStore.writeBoard(chat.id, [], () => new Date("2026-04-04T00:00:00.000Z"))!;
		assert.deepEqual(cleared, { version: 1, updatedAt: "2026-04-04T00:00:00.000Z", strokes: [] }, "clearing an existing board is a content change, not a deletion");
	});

	it("refuses invalid strokes, unsafe ids and files it cannot interpret", () => {
		const chat = chatStore.createChat("Board validation");
		for (const bad of [
			"nope", [null], [stroke("a"), stroke("a")], [stroke("bad id")], [stroke("a", { c: "pink" })], [stroke("a", { s: 0 })],
			[stroke("a", { p: [1, 2] })], [stroke("a", { p: [1, 2, 3] })], [stroke("a", { p: [1, Number.NaN, 0.5] })],
			[stroke("a", { sh: "star" })], [stroke("a", { pen: true })], [stroke("a", { extra: 1 })],
		]) assert.throws(() => boardStore.writeBoard(chat.id, bad), /Board|board/);
		assert.equal(fs.existsSync(file(chat.id)), false);
		assert.throws(() => boardStore.readBoard("../escape"), /Invalid chat id/);
		assert.throws(() => boardStore.writeBoard("a/b", [stroke("a")]), /Invalid chat id/);

		fs.mkdirSync(path.join(TMP_DATA, "boards"), { recursive: true });
		fs.writeFileSync(file(chat.id), JSON.stringify({ version: 2, updatedAt: "2026-01-01T00:00:00.000Z", strokes: [] }));
		assert.throws(() => boardStore.readBoard(chat.id), /Unsupported board format version/);
		assert.throws(() => boardStore.writeBoard(chat.id, [stroke("a")]), /Unsupported board format version/);
		assert.equal(JSON.parse(fs.readFileSync(file(chat.id), "utf-8")).version, 2, "a newer file is never overwritten");
		assert.throws(() => parseBoardFile({ version: 1, updatedAt: "not a time", strokes: [] }), /updatedAt/);
		assert.deepEqual(parseBoardStrokes([stroke("z")]), [stroke("z")]);
	});

	it("deleting a session deletes its board and leaves other boards alone", async () => {
		const doomed = chatStore.createChat("Doomed"), kept = chatStore.createChat("Kept");
		boardStore.writeBoard(doomed.id, [stroke("a")]);
		boardStore.writeBoard(kept.id, [stroke("a")]);
		const outcome = await deleteChatSession(doomed.id, "preserve-graph");
		assert.equal(outcome.ok, true);
		assert.equal(fs.existsSync(file(doomed.id)), false);
		assert.equal(fs.existsSync(file(kept.id)), true);
		assert.equal(boardStore.deleteBoard(doomed.id), false);
	});
});
