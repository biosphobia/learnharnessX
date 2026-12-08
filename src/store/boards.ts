/**
 * BoardStore — session drawing boards, one JSON file per chat id in
 * data/boards/ (never inside the chat record). Same idioms as the chat
 * store: sync fs, id-guarded filenames, atomic replacement.
 *
 * `updatedAt` is the content version other devices compare: it changes only
 * when the strokes change, so re-saving an unchanged board writes nothing.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import { BOARD_FORMAT_VERSION, parseBoardFile, parseBoardStrokes, type BoardFile } from "../core/boards.ts";
import { removeLeftoverTemps, writeFileAtomicSync } from "./atomic-write.ts";

function boardFile(id: string): string {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Invalid chat id: ${id}`);
	return path.join(/* turbopackIgnore: true */ PATHS.boards, `${id}.json`);
}

/** The saved board, or null when the session has none. An unreadable or
 *  newer-format file throws: it must not be mistaken for an empty board and
 *  then overwritten. */
function readBoard(id: string): BoardFile | null {
	let text: string;
	try { text = fs.readFileSync(boardFile(id), "utf-8"); }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
	return parseBoardFile(JSON.parse(text));
}

/** Replace the session's strokes. Returns the stored file; null when there
 *  was no board and none is needed (an empty board is not created). */
function writeBoard(id: string, strokes: unknown, now: () => Date = () => new Date()): BoardFile | null {
	const next = parseBoardStrokes(strokes);
	const current = readBoard(id);
	if (!current && next.length === 0) return null;
	if (current && JSON.stringify(current.strokes) === JSON.stringify(next)) return current;
	const file: BoardFile = { version: BOARD_FORMAT_VERSION, updatedAt: now().toISOString(), strokes: next };
	fs.mkdirSync(PATHS.boards, { recursive: true });
	writeFileAtomicSync(boardFile(id), JSON.stringify(file));
	return file;
}

/** Remove the session's board. False when there was none. */
function deleteBoard(id: string): boolean {
	try { fs.unlinkSync(boardFile(id)); }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw error;
	}
	removeLeftoverTemps(boardFile(id));
	return true;
}

export const boardStore = { readBoard, writeBoard, deleteBoard };
export type BoardStore = typeof boardStore;
