import { confidenceValues } from "../core/android-study/confidence.ts";
// The Android host binds a different loopback port on every launch. A draft
// belongs to the app's private data directory, outside the study ledger.
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { PATHS } from "../../config.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";
import type { Course } from "../core/android-study/engine.ts";
import { pages, photoLimit } from "../core/android-study/photos.ts";

const folder = path.join(/* turbopackIgnore: true */ PATHS.data, "practice-draft");
const file = path.join(/* turbopackIgnore: true */ folder, "current.json");
const photoPath = (id:string) => path.join(/* turbopackIgnore: true */ folder, id+".page");
const tag = pages.element.shape.tag;
const fields = {
	key: z.string().length(64),
	answer: z.string().max(20000),
	confidence: z.enum(confidenceValues),
};
const manifest = z.object({
	...fields, version: z.uuid(),
	photos: z.array(z.object({ tag, id:z.uuid() })).max(photoLimit),
});
type Stored = z.infer<typeof manifest>;
const update = z.object({
	...fields, version: z.uuid().nullable(),
	photos: z.array(z.union([z.object({tag,from:z.number().int().nonnegative()}), pages.element])).max(photoLimit),
});

// Stable across timer marks and settings edits, different after a new task,
// submitted reply, oral round, course switch or new mock.
export function practiceKey(c:Course) {
	const m=c.history.at(-1);
	return createHash("sha256").update(JSON.stringify([
		c.id, c.history.length, m?.atMs, m?.text, c.exams.length, c.exams.at(-1)?.start,
	])).digest("hex");
}

function current() {
	if (!fs.existsSync(file)) return;
	return manifest.parse(JSON.parse(fs.readFileSync(file,"utf8")));
}

export function readPracticeDraft(c:Course) {
	try {
		const saved=current();
		if (!saved || saved.key!==practiceKey(c)) return;
		return {...saved, photos:saved.photos.map(({id,tag})=>({tag,data:fs.readFileSync(photoPath(id),"utf8")}))};
	} catch {
		// A bad draft should not prevent opening a valid notebook.
		return {unavailable:true};
	}
}

function removeUnused(keep?:Stored) {
	const names = new Set(keep?.photos.map(p=>p.id+".page"));
	for (const name of fs.readdirSync(folder)) {
		if ((name.endsWith(".page") || name.includes(".tmp-")) && !names.has(name))
			fs.rmSync(path.join(/* turbopackIgnore: true */ folder,name), {force:true});
	}
}

// Always retire only after the main notebook commit succeeds. Losing a photo
// while a model request is pending would make a failed request unrecoverable.
export function retirePracticeDraft(key?:string) {
	try {
		if (!fs.existsSync(folder)) return;
		if (key && current()?.key===key) return;
		fs.rmSync(file,{force:true});
		removeUnused();
	} catch {
		// A cleanup failure must never report a committed submission as failed.
		// The mismatched key keeps stale work out of the next answer.
	}
}

export function savePracticeDraft(source:Course | (()=>Course), input:unknown) {
	const draft=update.parse(input);
	const previous=current();
	const old=previous?.key===draft.key ? previous : undefined;
	if ((old?.version??null)!==draft.version) return;
	// The on-device server retires the revision on every task change. An
	// existing matching revision avoids loading the whole photo notebook on
	// every keystroke pause. Check new drafts against the latest task on disk.
	if (typeof source!=="function" || !old) {
		if (practiceKey(typeof source==="function"?source():source)!==draft.key) return;
	}
	if (!draft.answer && !draft.photos.length && draft.confidence==="Unrated") {
		retirePracticeDraft();
		if (fs.existsSync(file)) throw Error("Could not clear local draft.");
		return {version:null};
	}
	const additions=new Map<string,string>();
	const photos=draft.photos.map(page=>{
		if ("from" in page) {
			const ref=old?.photos[page.from];
			if (!ref || !fs.existsSync(photoPath(ref.id))) throw Error("Photo no longer available.");
			return {id:ref.id,tag:page.tag};
		}
		const id=randomUUID();
		additions.set(id,page.data);
		return {id,tag:page.tag};
	});
	const next:Stored={...draft,version:randomUUID(),photos};
	fs.mkdirSync(folder,{recursive:true,mode:0o700});
	// Commit the small manifest last. Tag edits, reordering and typing touch
	// only this file, even with eight full pages attached.
	for (const [id,data] of additions) writeFileAtomicSync(photoPath(id),data,{mode:0o600});
	writeFileAtomicSync(file,JSON.stringify(next),{mode:0o600});
	try { removeUnused(next); } catch { /* Retry cleanup on the next write. */ }
	return {version:next.version};
}
