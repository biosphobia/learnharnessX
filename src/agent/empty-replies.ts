/**
 * empty-replies — what the provider actually sent when a reply came back
 * with nothing to show (teacher-agent.ts guardEmptyLengthStream).
 *
 * The guard repeats such a request once and then shows an error, but why a
 * model answers with nothing is visible only in the raw provider events,
 * which the app otherwise never keeps (provider-events.ts is env-gated and
 * records everything). This recorder keeps only the failing requests: the
 * raw events of the empty response and a summary of the request that
 * produced it, in data/debug/empty-replies.jsonl, newest 20.
 *
 * The file stays on the device. It leaves only when the owner presses
 * "Copy diagnostics" (GET /api/diagnostics). Records hold lesson content
 * from that step (owner choice, 2026-12-09).
 */

import * as fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";

const KEEP = 20;
/** Raw events kept per response; a runaway stream must not fill memory or disk. */
const MAX_EVENT_BYTES = 512 * 1024;
/** Request items quoted in full (the newest); older ones are summarised. */
const FULL_TAIL_ITEMS = 4;
const MAX_ITEM_CHARS = 8_000;

/** Test seam: redirect the output file. */
export const emptyRepliesFile = { current: path.join(PATHS.debug, "empty-replies.jsonl") };

function encode(value: unknown): string {
	try { return JSON.stringify(value) ?? "null"; }
	catch { return JSON.stringify({ unserializable: typeof value }); }
}

function clip(value: unknown): unknown {
	const text = encode(value);
	return text.length <= MAX_ITEM_CHARS ? value : { clipped: text.length, head: text.slice(0, MAX_ITEM_CHARS) };
}

/** The request without its bulk: every input item's type, role and size, the newest few in full. */
export function summarizeRequest(payload: unknown): unknown {
	if (!payload || typeof payload !== "object") return payload ?? null;
	const record = payload as Record<string, unknown>;
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(record)) {
		if ((key === "input" || key === "messages") && Array.isArray(value)) {
			out[key] = {
				count: value.length,
				shape: value.map((item) => {
					const entry = (item ?? {}) as Record<string, unknown>;
					return [entry.type ?? null, entry.role ?? null, encode(item).length];
				}),
				tail: value.slice(-FULL_TAIL_ITEMS).map(clip),
			};
		} else if (key === "tools" && Array.isArray(value)) {
			out.tools = value.map((tool) => {
				const entry = (tool ?? {}) as { name?: unknown; type?: unknown; function?: { name?: unknown } };
				return entry.name ?? entry.function?.name ?? entry.type ?? null;
			});
		} else if (key === "instructions" || key === "system") {
			out[key] = { chars: encode(value).length };
		} else {
			out[key] = clip(value);
		}
	}
	return out;
}

/** Collects one request's payload and raw stream events until the guard decides whether to keep them. */
export class EmptyReplyCapture {
	private payload: unknown = undefined;
	private events: string[] = [];
	private bytes = 0;
	private dropped = 0;

	request(payload: unknown): void { this.payload = payload; }

	event(raw: unknown): void {
		const text = encode(raw);
		if (this.bytes + text.length > MAX_EVENT_BYTES) { this.dropped++; return; }
		this.bytes += text.length;
		this.events.push(text);
	}

	/** Write this request as an empty reply. Never throws: diagnostics must not break a turn. */
	keep(info: { chatId?: string; agent?: string; provider?: string; model?: string; attempt: number; stopReason: string; content: string[] }): void {
		try {
			const file = emptyRepliesFile.current;
			const line = `{"t":${Date.now()},"info":${encode(info)},"request":${encode(summarizeRequest(this.payload))},"events":[${this.events.join(",")}],"droppedEvents":${this.dropped}}`;
			const previous = fs.existsSync(/* turbopackIgnore: true */ file) ? fs.readFileSync(/* turbopackIgnore: true */ file, "utf-8").split("\n").filter(Boolean) : [];
			fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(file), { recursive: true });
			// Whole-file replace through a sibling temp file: a crash mid-write must not leave half a record.
			const temp = `${file}.tmp-${process.pid}`;
			fs.writeFileSync(/* turbopackIgnore: true */ temp, `${[...previous, line].slice(-KEEP).join("\n")}\n`, "utf-8");
			fs.renameSync(/* turbopackIgnore: true */ temp, /* turbopackIgnore: true */ file);
		} catch (error) {
			console.error("[empty-reply] could not record:", error);
		}
	}
}

export function readEmptyReplies(): string {
	try { return fs.readFileSync(/* turbopackIgnore: true */ emptyRepliesFile.current, "utf-8"); }
	catch { return ""; }
}
