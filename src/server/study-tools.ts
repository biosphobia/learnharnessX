import { randomUUID } from "node:crypto";
import { Script } from "node:vm";
import { z } from "zod";
import assets from "../core/android-study/tool-assets.json" with { type: "json" };
import type { Ledger } from "../core/android-study/engine.ts";
const header = z.object({ title: z.string().trim().min(1).max(80), summary: z.string().trim().min(1).max(300) });
const version = header.extend({
	date: z.number(),
	prompt: z.string().max(4000),
	code: z
		.string()
		.refine((code) => code.includes("root") && !/<\/script|```/i.test(code) && Buffer.byteLength(code) <= 96000),
});
const tool = z.object({
	id: z.uuid(),
	current: version,
	previous: version.optional(),
	version: z.number().int().positive().max(1000000),
});
export type StudyTool = z.infer<typeof tool>;
const starter: StudyTool = {
	id: "BFC103C9-1F9A-4472-A412-94CBD4118729",
	version: 1,
	current: {
		title: "Vector studio",
		summary: "Rotate a 3D vector and edit x, y and z to explore magnitude and projection.",
		prompt: "3D vector explorer",
		date: 0,
		code: assets.code,
	},
};
export const toolsFor = (db: Ledger) => db.tools ?? [starter];
const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
function syntax(code: string) {
	try {
		new Script('(function(root){"use strict";\n' + code + "\n})");
	} catch {
		throw Error("Plugin syntax error. Your library was unchanged.");
	}
}
export function mergeTools(saved: StudyTool[], incoming: unknown) {
	const all = [...saved];
	for (const t of z.array(tool).max(200).parse(incoming)) {
		if (all.some((x) => x.current.code.trim() === t.current.code.trim())) continue;
		syntax(t.current.code);
		if (t.previous) syntax(t.previous.code);
		if (all.some((x) => x.id.toUpperCase() === t.id.toUpperCase())) t.id = randomUUID().toUpperCase();
		all.push(t);
	}
	return all;
}
// Some completions add one JS fence around the source. Accept only a
// complete enclosure, then run the same size, delimiter and syntax checks.
function sourceText(text: string) {
	const body = text.trim();
	const lines = body.split("\n");
	if (lines.length > 2 && /^```(js|javascript)?$/i.test(lines[0]!.trim()) && lines.at(-1) === "```")
		return lines.slice(1, -1).join("\n").trim();
	return body;
}
export async function changeTools(
	db: Ledger,
	body: unknown,
	complete: (system: string, text: string) => Promise<string>,
) {
	const { mode, id, prompt } = z
		.object({
			mode: z.enum(["build", "restore", "remove"]),
			id: z.uuid().optional(),
			prompt: z.string().trim().max(4000).default(""),
		})
		.parse(body);
	const all = toolsFor(db),
		old = all.find((x) => x.id === id);
	if (id && !old) throw Error("Plugin not found.");
	const rest = all.filter((x) => x !== old);
	if (mode === "remove" && old) {
		db.tools = rest;
		return;
	}
	let current = old?.previous;
	if (mode === "build") {
		if (!prompt) throw Error("Describe a tool first.");
		if (!id) {
			const existing = all.find((x) =>
				[x.current.prompt, x.current.title].some((s) => normalize(s) === normalize(prompt)),
			);
			if (existing) return existing.id;
		}
		const raw = (await complete(assets.builder, JSON.stringify({ prompt, previous: old?.current.code }))).replace(/\r\n?/g, "\n").trim();
		const split = raw.indexOf("\n");
		if (split < 0) throw Error("Missing plugin code. Retry.");
		let info;
		try {
			info = header.parse(JSON.parse(raw.slice(0, split)));
		} catch {
			throw Error("Invalid plugin description. Retry.");
		}
		current = version.parse({ ...info, prompt, date: Date.now() / 1000 - 978307200, code: sourceText(raw.slice(split)) });
	} else if (mode !== "restore") throw Error("Select a plugin.");
	if (!current) throw Error("No earlier version.");
	syntax(current.code);
	const next = {
		id: id ?? randomUUID().toUpperCase(),
		current,
		previous: old?.current,
		version: (old?.version ?? 0) + 1,
	};
	db.tools = [next, ...rest];
	return next.id;
}
