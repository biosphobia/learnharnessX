/** Session drawing boards: the saved wire format. Browser-safe, no host imports.
 * One board per native session, stored as `<data>/boards/<sessionId>.json`,
 * never inside the session record. */

export const BOARD_FORMAT_VERSION = 1 as const;
/** Bounds on one saved board. A refusal, not a silent truncation. */
export const BOARD_MAX_STROKES = 20_000;
export const BOARD_MAX_STROKE_NUMBERS = 60_000;
export const BOARD_MAX_BYTES = 16 * 1024 * 1024;

export type BoardInk = "ink" | "red" | "blue" | "green";
export type BoardShape = "square" | "triangle" | "circle";
/** One stroke, compactly encoded. */
export interface BoardStroke {
	/** Stroke id, unique within its board. */
	i: string;
	/** Ink slot; `ink` follows the learner's configured theme ink colour. */
	c: BoardInk;
	/** Base width in board units. */
	s: number;
	/** Flat point list `[x0, y0, p0, x1, y1, p1, …]`: board coordinates rounded to
	 * one decimal, pressure 0..1 rounded to two. */
	p: number[];
	/** Present on a closed shape, whose points are its outline. */
	sh?: BoardShape;
	/** 1 when pen pressure modulates the width; absent for constant-width ink. */
	pen?: 1;
	/** 1 when the stroke was on the board at the learner's last accepted submission. */
	sent?: 1;
}
/** The file's whole content. `updatedAt` changes only when `strokes` changes. */
export interface BoardFile {
	version: typeof BOARD_FORMAT_VERSION;
	/** ISO 8601 time of the last content change. */
	updatedAt: string;
	strokes: BoardStroke[];
}

const ID = /^[A-Za-z0-9_-]{1,32}$/;
const INKS: readonly string[] = ["ink", "red", "blue", "green"];
const SHAPES: readonly string[] = ["square", "triangle", "circle"];
const KEYS: readonly string[] = ["i", "c", "s", "p", "sh", "pen", "sent"];

/** Strictly validate and detach strokes; throws an Error naming the first fault. */
export function parseBoardStrokes(value: unknown): BoardStroke[] {
	if (!Array.isArray(value)) throw new Error("Board strokes must be an array");
	if (value.length > BOARD_MAX_STROKES) throw new Error(`A board holds at most ${BOARD_MAX_STROKES} strokes`);
	const ids = new Set<string>();
	return value.map((item: unknown) => {
		if (item === null || typeof item !== "object" || Array.isArray(item)) throw new Error("A board stroke must be an object");
		const stroke = item as Record<string, unknown>;
		if (Object.keys(stroke).some(key => !KEYS.includes(key))) throw new Error("Unexpected board stroke field");
		if (typeof stroke.i !== "string" || !ID.test(stroke.i) || ids.has(stroke.i)) throw new Error("Board stroke ids must be unique short identifiers");
		ids.add(stroke.i);
		if (typeof stroke.c !== "string" || !INKS.includes(stroke.c)) throw new Error("Unknown board ink");
		if (typeof stroke.s !== "number" || !Number.isFinite(stroke.s) || stroke.s <= 0 || stroke.s > 64) throw new Error("Board stroke width must be within (0, 64]");
		if (!Array.isArray(stroke.p) || stroke.p.length < 3 || stroke.p.length % 3 !== 0 || stroke.p.length > BOARD_MAX_STROKE_NUMBERS) throw new Error("Board stroke points must be a flat x, y, pressure list");
		const points = stroke.p as unknown[];
		for (let index = 0; index < points.length; index++) {
			const number = points[index];
			if (typeof number !== "number" || !Number.isFinite(number) || Math.abs(number) > 1e7) throw new Error("Board stroke points must be finite numbers");
			if (index % 3 === 2 && (number < 0 || number > 1)) throw new Error("Board stroke pressure must be within 0..1");
		}
		if (stroke.sh !== undefined && (typeof stroke.sh !== "string" || !SHAPES.includes(stroke.sh))) throw new Error("Unknown board shape");
		if ((stroke.pen !== undefined && stroke.pen !== 1) || (stroke.sent !== undefined && stroke.sent !== 1)) throw new Error("Board stroke flags must be 1 or absent");
		return {
			i: stroke.i, c: stroke.c as BoardInk, s: stroke.s, p: [...points] as number[],
			...(stroke.sh !== undefined ? { sh: stroke.sh as BoardShape } : {}),
			...(stroke.pen === 1 ? { pen: 1 as const } : {}), ...(stroke.sent === 1 ? { sent: 1 as const } : {}),
		};
	});
}

/** Parse a saved file. A newer format version is refused, never reinterpreted. */
export function parseBoardFile(value: unknown): BoardFile {
	if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("A board file must be an object");
	const file = value as Record<string, unknown>;
	if (file.version !== BOARD_FORMAT_VERSION) throw new Error("Unsupported board format version");
	if (typeof file.updatedAt !== "string" || Number.isNaN(Date.parse(file.updatedAt))) throw new Error("Board updatedAt must be an ISO time");
	return { version: BOARD_FORMAT_VERSION, updatedAt: file.updatedAt, strokes: parseBoardStrokes(file.strokes) };
}
