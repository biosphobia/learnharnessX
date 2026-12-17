import {pages as taggedPages} from "../core/android-study/photos.ts";
import {timerSchema,targetMinutes} from "../core/android-study/stopwatch.ts";
import {units} from "../core/android-study/adaptive.ts";
import {progress,upgradeUEC} from "../core/android-study/uec.ts";
import { mergeTools, toolsFor } from "./study-tools.ts";
// The wire format is an iPad Codable notebook. Keep opaque iPad fields, including
// PencilKit blobs, so the phone can return them without interpreting them.
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { course, initial, type Ledger, type Source, type Exam } from "../core/android-study/engine.ts";
const origin = 978307200;
const ms = (n: number) => (n + origin) * 1000;
const date = (n: number) => n / 1000 - origin;
const uuid = z.uuid(),
	num = z.number().finite(),
	int = num.int(),
	str = z.string(),
	opt = str.optional();
const index = int.nonnegative(),
	names = z.array(str),
	flag = z.boolean(),
	seq = z.array(uuid);
const id = (s: string) =>
	uuid.safeParse(s).success
		? s.toUpperCase()
		: createHash("sha256")
				.update(s)
				.digest("hex")
				.replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, "$1-$2-4$3-8$4-$5")
				.toUpperCase();
const sheet = z.looseObject({ id: uuid, typed: str, ink: str });
const item = z.looseObject({
	id: uuid,
	question: str,
	rubric: str,
	answer: sheet,
	seconds: index,
	marks: int.positive().max(10000),
	feedback: opt,
	score: index.optional(),
	category: opt,
	photo: opt,
 photos:taggedPages.optional(),
	preview: opt,
});
const exam = z
	.looseObject({
		id: uuid,
		title: str,
		minutes: int.positive().max(1440),
		started: num,
		touched: num.optional(),
		submitted: num.optional(),
		source: uuid.optional(),
		key: uuid.optional(),
		questions: z.array(item).min(1),
		index,
	})
	.refine((e) => e.index < e.questions.length);
const kinds = { sample: "Example paper", guide: "Syllabus or notes", reserved: "Reserved exam", key: "Mark scheme" };
const source = z.looseObject({
	id: uuid,
	name: str,
	kind: z.enum(["Example paper", "Syllabus or notes", "Reserved exam", "Mark scheme"]),
	text: str,
	images: names,
});
const settings = z.looseObject({
	target: int,
	weekday: index,
	weekend: index,
	reviewPercent: index,
	date: num.optional(),
});
const entry = z.looseObject({
 id:uuid,text:str,coach:flag,photo:opt,photos:taggedPages.optional(),
 atMs:num.min(0).max(8.64e15).optional(),
 origin:z.enum(["coach","learner","prompt","system","action"]).optional(),
 activity:str.max(80).optional(),studyTopics:z.array(str.max(200)).max(8).optional(),
 timerMinutes:targetMinutes.optional(),timerChoice:z.enum(["started","dismissed"]).optional(),
}).refine(m=> (!m.timerChoice||m.timerMinutes!==undefined)&&(!m.timerMinutes||m.coach));
function activity(m:Pick<z.infer<typeof entry>,"atMs"|"origin"|"activity"|"studyTopics"|"timerMinutes"|"timerChoice">) {
 const {atMs,origin,activity,studyTopics,timerMinutes,timerChoice}=m;
 return {atMs,origin,activity,studyTopics,timerMinutes,timerChoice};
}
const lesson = z
	.looseObject({
		id: uuid,
		goal: str,
		phase: z.enum(["Find my level", "Learn", "Practice"]),
		focus: str,
		plan: names,
		ideas: z.array(z.looseObject({ id: uuid, claim: str, because: str, evidence: str, interval: int, learned: num })),
		thoughts: str,
		confidence: str,
		assisted: flag.optional(),
		page: index,
		pages: z.array(sheet),
		entries: z.array(entry),
        draftPhotos:taggedPages.optional(),
        savedPhotoDrafts:z.array(taggedPages).optional(),
		course: z
			.looseObject({ uec:progress.optional(), timer:timerSchema.optional(), settings, sources: z.array(source), exams: z.array(exam), route: names, quiet: flag })
			.optional(),
		exercise: z.looseObject({ start: num, targets: names, review: flag, method: str }).optional(),
	})
	.refine((l) => l.page < l.pages.length);
const result = z.enum(["assisted", "miss", "independent"]);
const skill = z.looseObject({
	name: str,
	needs: names,
	weight: int,
	minutes: index,
	interval: num,
	due: num.optional(),
	lastIndependent: num.optional(),
	history: z.array(
		z.looseObject({
			id: uuid,
			date: num,
			axes: names,
			lesson: uuid,
			result,
			evidence: str,
			mistake: opt,
			repair: opt,
			delayed: flag,
			seconds: index,
			confidence: str,
			method: str,
		}),
	),
});
const prefs = {
	live: false,
	readAloud: false,
	pencilOnly: true,
	pause: 4,
	spacing: 35,
	trigger: "Only clear errors or prolonged stalls",
	personality: "",
	voice: "",
	rate: 0.49,
	overrides: {},
	paper: "Dots",
};
const notebook = z
	.looseObject({
		revision: uuid,
		ancestors: seq.optional(),
		lessons: z.array(lesson).min(1),
		active: index,
		prefs: z.looseObject({
			personality: str,
			live: flag,
			readAloud: flag,
			pencilOnly: flag,
			pause: num,
			spacing: num,
			trigger: str,
			voice: str,
			rate: num,
			overrides: z.record(str, str),
			paper: str,
		}),
		learning: z.looseObject({
			skills: z.record(str, skill),
			work: z.array(z.looseObject({ day: num, lesson: uuid, seconds: index, review: flag })),
		}),
	})
	.refine((b) => b.active < b.lessons.length && new Set(b.lessons.map((l) => l.id)).size === b.lessons.length);
const packet = z.object({
	format: z.literal("Coach/1"),
	book: notebook,
	deadlines: z.record(str, z.iso.date()),
	created: num,
});
const prefix = (s: string) => "skill:" + s;
const strip = (s: string) => s.slice(6);
const picture = (s: string) => "data:image/" + (s.startsWith("iVBOR") ? "png" : "jpeg") + ";base64," + s;
const bytes = (s?: string) => s?.split(",")[1];
type Book = z.infer<typeof notebook>;
export function receive(current: Ledger, input: unknown, includeTools = false) {
	const { book: b, deadlines } = packet.parse(input);
	const previous = current.transfer;
	const plugins = includeTools ? z.object({ plugins: z.unknown().optional() }).parse(input).plugins : undefined;
	const tools = plugins ? mergeTools(toolsFor(current), plugins) : current.tools;
	if (previous?.head === b.revision)
		return tools && tools.length > toolsFor(current).length ? { ...current, tools } : current;
	if (
		(previous ||
			(current.revision > 0 &&
				(current.courses.length > 1 ||
					current.courses[0]?.goal ||
					current.work.length ||
					current.courses[0]?.timer?.runs.length ||
                    current.courses[0]?.files.length))) &&
		(!previous || !b.ancestors?.includes(previous.head))
	)
		throw Error(
			"This copy is older or both devices changed. Nothing was replaced. Export this device before reconciling the copies.",
		);
	const db = initial();
	db.revision = current.revision;
	db.active = b.active;
	db.tone = b.prefs.personality;
	db.model = current.model;
    db.pluginSuggestions = current.pluginSuggestions;
	db.tools = tools;
	db.transfer = { head: b.revision, parents: b.ancestors ?? [], original: b };
	db.courses = b.lessons.map((l) => {
		const c = course(l.id, l.goal),
			s = l.course?.settings;
		c.chat = current.courses.find((a) => id(a.id) === l.id)?.chat;
		c.history = l.entries.map((m) => ({
            ...activity(m),
			text: m.text,
			speaker: m.coach ? "Coach" : "You",
			photos:m.photos,
     photo: m.photo ? picture(m.photo) : undefined,
		}));
		if (l.exercise)
			c.exercise = {
				...l.exercise,
				start: ms(l.exercise.start),
				help: !!l.assisted,
				targets: l.exercise.targets.map(prefix),
			};
		if (s && l.course) {
			if (s.date !== undefined && !deadlines[l.id]) throw Error("Missing calendar deadline.");
			Object.assign(c, {
				target: s.target,
				weekday: s.weekday,
				weekend: s.weekend,
				share: s.reviewPercent,
				deadline: deadlines[l.id] ?? "",
				quiet: l.course.quiet,
                uec:structuredClone(l.course.uec),
                timer:structuredClone(l.course.timer),
				route: l.course.route.map(prefix),
			});
			c.files = l.course.sources.map((f) => ({
				id: f.id,
				name: f.name,
				text: f.text,
				kind: Object.keys(kinds).find((k) => kinds[k as Source["kind"]] === f.kind) as Source["kind"],
				images: f.images.map(picture),
			}));
			c.exams = l.course.exams.map((e) => {
				const items = e.questions.map((q) => ({
					question: q.question,
					answer: q.answer.typed,
					rubric: q.rubric,
					marks: q.marks,
					score: q.score,
					feedback: q.feedback,
					seconds: q.seconds,
					category: q.category,
					photos:q.photos,
     photo: q.photo ? picture(q.photo) : undefined,
					preview: q.preview ? picture(q.preview) : undefined,
				}));
				const ex: Exam = {
					title: e.title,
					items,
					minutes: e.minutes,
					index: e.index,
					paper: e.source,
					key: e.key,
					start: ms(e.started),
					touched: ms(e.touched ?? e.started),
					end: e.submitted === undefined ? undefined : ms(e.submitted),
				};
				if (items.every((q) => q.score !== undefined))
					ex.percent = Math.floor(
						(100 * items.reduce((n, q) => n + q.score!, 0)) / items.reduce((n, q) => n + q.marks, 0),
					);
				return ex;
			});
		}
  upgradeUEC(c);
		return c;
	});
	db.work = b.learning.work.map((w) => ({ at: ms(w.day), seconds: w.seconds, review: w.review, subject: w.lesson }));
	for (const [k, s] of Object.entries(b.learning.skills)) {
		db.skills[prefix(k)] = {
			name: s.name,
			weight: s.weight,
			minutes: s.minutes,
			interval: s.interval,
			needs: s.needs.map(prefix),
			due: s.due === undefined ? undefined : ms(s.due),
			lastPass: s.lastIndependent === undefined ? undefined : ms(s.lastIndependent),
			attempts: s.history.map((a) => ({
				name: s.name,
				result: a.result,
				dimensions: a.axes,
				evidence: a.evidence,
				error: a.mistake,
				repair: a.repair,
				at: ms(a.date),
				subject: a.lesson,
				delayed: a.delayed,
				confidence: a.confidence,
				method: a.method,
				seconds: a.seconds,
			})),
		};
	}
	if (db.courses.some((c) => c.route.some((k) => !db.skills[k])))
		throw Error("Incomplete topic map. Keep the source copy.");
	return db;
}
export function transfer(db: Ledger, includeTools = false) {
	const old = db.transfer?.original as Book | undefined;
	const head = db.transfer?.head ?? randomUUID().toUpperCase(),
		deadlines: Record<string, string> = {};
	const lessons = db.courses.map((c) => {
		const lid = id(c.id),
			l = old?.lessons.find((a) => a.id === lid),
			o = l?.course;
        // A phone-started round must never send the old iPad page to the examiner.
        // Keep the previous pages and any unsent draft intact in separate sheets.
        const round=c.uec?.oral;
        const newRound=round && l && (!o?.uec?.oral || o.uec.oral.index!==round.index ||
            o.uec.oral.step!==round.step || l.entries.length!==c.history.length);
        const active=c.uec?.directive;
        const changed=active && (!o?.uec?.directive || active.unit!==o.uec.directive.unit ||
            active.task!==o.uec.directive.task);
        // Keep unsubmitted iPad work private and recoverable. A task advanced on the
        // phone must not inherit the old attachments on the next iPad submission.
        const parkDraft = l?.draftPhotos?.length && l.entries.length!==c.history.length
            ? {draftPhotos:undefined,savedPhotoDrafts:[...(l.savedPhotoDrafts??[]),l.draftPhotos]} : {};
        const referenceChanged = c.uec && o?.uec && !active &&
            (o.uec.directive || o.uec.index!==c.uec.index || (!!o.uec.oral && !round));
        const pages=l&&(newRound||changed||referenceChanged)?[...l.pages,...(l.thoughts?[{id:id(head+lid+"draft"),ink:"",typed:l.thoughts}]:[]),
            {id:id(head+lid+"board"),ink:"",typed:""}]:undefined;
		if (c.deadline) deadlines[lid] = c.deadline;
		const exams = c.exams.map((e, i) => {
			const prior = o?.exams[i];
			return {
				...prior,
				id: prior?.id ?? id(head + "exam" + lid + i),
				title: e.title,
				minutes: e.minutes,
				index: e.index,
				source: e.paper ? id(e.paper) : undefined,
				key: e.key ? id(e.key) : undefined,
				started: date(e.start),
				touched: date(e.touched),
				submitted: e.end === undefined ? undefined : date(e.end),
				questions: e.items.map((q, j) => {
					const prev = prior?.questions[j];
					return {
						...prev,
						id: prev?.id ?? id(head + lid + "q" + i + "-" + j),
						question: q.question,
						rubric: q.rubric,
						marks: q.marks,
						seconds: q.seconds,
						score: q.score,
						category: q.category,
						feedback: q.feedback,
						photo: bytes(q.photo),
     photos:q.photos,
						preview: bytes(q.preview),
						answer: { id: id(head + lid + "a" + i + "-" + j), ink: "", ...prev?.answer, typed: q.answer },
					};
				}),
			};
		});
		const sources = c.files.map((f) => ({
			id: id(f.id),
			name: f.name,
			text: f.text,
			kind: kinds[f.kind],
			images: (f.images ?? (f.image ? [f.image] : [])).map(bytes),
		}));
		return {
			page: 0,
			pages: [{ id: id(lid + "sheet"), ink: "", typed: "" }],
			ideas: [],
			plan: [],
			phase: "Find my level",
			focus: "",
			thoughts: "",
			confidence: "Unrated",
			...l,
            ...parkDraft,
            ...(pages?{page:pages.length-1,pages,thoughts:""}:{}),
            ...(changed && !round ? {phase:"Learn",focus:units.get(active.unit)!.title,confidence:"Unrated"} : {}),
			id: lid,
			goal: c.goal,
			entries: c.history.map((m, i) => ({
				...l?.entries[i],
                ...activity(m),
				id: l?.entries[i]?.id ?? id(head + lid + "entry" + i),
				text: m.text,
				coach: m.speaker === "Coach",
				photo: bytes(m.photo),
     photos:m.photos,
			})),
			course: {
				...o,
				sources,
				exams,
				route: c.route.map(strip),
				quiet: c.quiet,
 uec:c.uec,
                timer:c.timer,
				settings: {
					...o?.settings,
					weekday: c.weekday,
					weekend: c.weekend,
					target: c.target,
					reviewPercent: c.share,
					date: c.deadline ? date(new Date(c.deadline + "T12:00:00").getTime()) : undefined,
				},
			},
			assisted: c.exercise?.help,
			exercise: c.exercise
				? { ...c.exercise, start: date(c.exercise.start), targets: c.exercise.targets.map(strip) }
				: undefined,
		};
	});
	const skills = Object.fromEntries(
		Object.entries(db.skills).map(([k, s]) => {
			const prev = old?.learning.skills[strip(k)];
			return [
				strip(k),
				{
					name: s.name,
					weight: s.weight,
					minutes: Math.round(s.minutes),
					interval: s.interval,
					needs: s.needs.map(strip),
					due: s.due === undefined ? undefined : date(s.due),
					lastIndependent: s.lastPass === undefined ? undefined : date(s.lastPass),
					history: s.attempts.map((a, i) => ({
						id: prev?.history[i]?.id ?? id(head + k + "attempt" + i),
						date: date(a.at),
						axes: a.dimensions,
						lesson: id(a.subject),
						result: a.result,
						evidence: a.evidence,
						mistake: a.error,
						repair: a.repair,
						seconds: a.seconds,
						confidence: a.confidence,
						delayed: a.delayed,
						method: a.method,
					})),
				},
			];
		}),
	);
	const work = db.work.map((w) => ({
		lesson: id(w.subject ?? db.courses[db.active]!.id),
		day: date(w.at),
		seconds: w.seconds,
		review: w.review,
	}));
	const result = packet.parse({
		format: "Coach/1",
		created: Date.now(),
		deadlines,
		book: {
			...old,
			active: db.active,
			revision: head,
			ancestors: db.transfer?.parents ?? [],
			prefs: { ...prefs, ...old?.prefs, personality: db.tone },
			lessons,
			learning: { skills, work },
		},
	});
	return includeTools ? { ...result, plugins: toolsFor(db) } : result;
}
