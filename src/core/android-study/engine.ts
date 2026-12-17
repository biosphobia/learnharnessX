// Android port of Coach 0.5. Clock arguments are epoch milliseconds.
export const DAY = 86400000;
export const axes = [
	"meaning",
	"derivation",
	"retrieval",
	"recognition",
	"execution",
	"transfer",
	"fluency",
	"retention",
	"calibration",
];
export type Result = "miss" | "assisted" | "independent";
export interface Check {
	name: string;
	result: Result;
	dimensions: string[];
	evidence: string;
	error?: string;
	repair?: string;
}
export interface Attempt extends Check {
	at: number;
	subject: string;
	delayed: boolean;
	confidence: string;
	method: string;
	seconds: number;
}
export interface Topic {
	name: string;
	needs: string[];
	weight: number;
	minutes: number;
}
export interface Skill extends Topic {
	attempts: Attempt[];
	interval: number;
	due?: number;
	lastPass?: number;
}
export interface Item {
 photos?:import("./photos.ts").TaggedPhoto[];
	photo?: string;
	preview?: string;
	question: string;
	rubric: string;
	marks: number;
	answer: string;
	seconds: number;
	score?: number;
	feedback?: string;
	category?: string;
}
export interface Exam {
	title: string;
	start: number;
	minutes: number;
	items: Item[];
	index: number;
	touched: number;
	end?: number;
	percent?: number;
	paper?: string;
	key?: string;
}
export interface Source {
	id: string;
	name: string;
	kind: "guide" | "sample" | "reserved" | "key";
	text: string;
	image?: string;
	images?: string[];
}
// Optional for notebooks written before timestamps were recorded. Use the
// device clock for the turn, never the date of a later import or migration.
export interface StudyEntry {
 speaker: string;
 text: string;
 photos?: import("./photos.ts").TaggedPhoto[];
 photo?: string;
 atMs?: number;
 origin?: "coach" | "learner" | "prompt" | "system" | "action";
 activity?: string;
 studyTopics?: string[];
 timerMinutes?: number;
 timerChoice?: "started" | "dismissed";
}
export interface Course {
 timer?:import("./stopwatch.ts").StudyTimer;
 uec?:import("./uec.ts").UECProgress;
	id: string;
	goal: string;
	deadline: string;
	target: number;
	weekday: number;
	weekend: number;
	share: number;
	route: string[];
	files: Source[];
	history: StudyEntry[];
	exams: Exam[];
	quiet: boolean;
	exercise?: { start: number; review: boolean; help: boolean; method: string; targets: string[] };
	chat?: string;
}
export interface Ledger {
 pluginSuggestions?:boolean;
 tools?: import("../../server/study-tools.ts").StudyTool[];
	paperPages?: string[];
	transfer?: { head: string; parents: string[]; original?: unknown };
	model?: string;
	version: 1;
	revision: number;
	courses: Course[];
	active: number;
	skills: Record<string, Skill>;
	work: { subject?: string; at: number; seconds: number; review: boolean }[];
	tone: string;
}
export function course(id: string, goal = ""): Course {
	return {
		id,
		goal,
		deadline: "",
		target: 90,
		weekday: 60,
		weekend: 90,
		share: 20,
		route: [],
		files: [],
		history: [],
		exams: [],
		quiet: false,
	};
}
export function initial(): Ledger {
	return {
		version: 1,
		revision: 0,
		courses: [course("first")],
		active: 0,
		skills: {},
		work: [],
		tone: "Warm, concise and plain-spoken. Adapt vocabulary to my level.",
	};
}
export const key = (s: string) => "skill:" + s.toLowerCase().trim().replace(/\s+/g, " ");
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
function blank(name: string): Skill {
	return { name, needs: [], weight: 3, minutes: 25, attempts: [], interval: 1 };
}
export function mapTopics(db: Ledger, c: Course, list: Topic[]) {
	function depends(from: string, target: string) {
		const todo = [from],
			seen = new Set<string>();
		while (todo.length) {
			const id = todo.pop()!;
			if (id === target) return true;
			if (!seen.has(id)) {
				seen.add(id);
				todo.push(...(db.skills[id]?.needs ?? []));
			}
		}
		return false;
	}
	for (const t of list.slice(0, 60)) {
		if (!t.name?.trim() || t.name.length > 160) continue;
		const id = key(t.name),
			skill = (db.skills[id] ??= blank(t.name));
		skill.weight = clamp(t.weight || 3, 1, 5);
		skill.minutes = clamp(t.minutes || 25, 5, 600);
		for (const pre of t.needs.slice(0, 10)) {
			const p = key(pre);
			if (!pre.trim() || pre.length > 160 || skill.needs.includes(p) || depends(p, id)) continue;
			db.skills[p] ??= blank(pre);
			skill.needs.push(p);
			if (!c.route.includes(p)) c.route.push(p);
		}
		if (!c.route.includes(id)) c.route.push(id);
	}
}
export function assess(
	db: Ledger,
	c: Course,
	checks: Check[],
	at: number,
	confidence = "Unrated",
	exercise = c.exercise,
) {
	const elapsed = clamp(
		Math.floor((at - (exercise?.start ?? at)) / 1000),
		0,
		exercise?.method === "Timed mock" ? 18000 : 3600,
	);
	const seen = new Set<string>();
	for (const j of checks.slice(0, exercise?.method === "Timed mock" ? 128 : 8)) {
		if (
			!j.name?.trim() ||
			j.name.length > 160 ||
			!j.evidence?.trim() ||
			!["miss", "assisted", "independent"].includes(j.result)
		)
			continue;
		const id = key(j.name);
		if (seen.has(id)) continue;
		const s = (db.skills[id] ??= blank(j.name)),
			last = s.attempts.at(-1);
		if (last && last.at > at) continue;
		seen.add(id);
		const result = exercise?.help && j.result === "independent" ? "assisted" : j.result;
		const age = (at - (s.lastPass ?? at)) / DAY,
			delayed = age >= 0.8 && !!last && at - last.at >= 16 * 3600000;
		const dims = Array.from(
			new Set((j.dimensions ?? []).filter((x) => axes.slice(0, 7).includes(x) && (x !== "fluency" || elapsed > 0))),
		);
		if (delayed) dims.push("retention");
		if (result === "independent") {
			if (s.lastPass === undefined || last?.result !== "independent") {
				s.interval = 1;
				s.due = at + DAY;
			} else if (delayed) {
				s.interval = Math.min(180, Math.max(1, Math.min(s.interval, age)) * (dims.includes("transfer") ? 2.6 : 2));
				s.due = at + s.interval * DAY;
			}
			s.lastPass = at;
		} else {
			s.interval = clamp(s.interval * 0.35, 0.5, 2);
			s.due = at + (result === "miss" ? 1800000 : 14400000);
		}
		s.attempts.push({
			...j,
			evidence: j.evidence.slice(0, 600),
			result,
			at,
			dimensions: dims,
			subject: exercise?.review && !c.route.includes(id) ? (last?.subject ?? c.id) : c.id,
			delayed,
			confidence,
			seconds: elapsed,
			method: exercise?.method ?? "Check",
		});
		if (!c.route.includes(id) && !exercise?.targets.includes(id)) c.route.push(id);
	}
	if (seen.size || exercise) db.work.push({ subject: c.id, at, seconds: elapsed, review: exercise?.review ?? false });
}
export function level(s: Skill) {
	const last = s.attempts.at(-1);
	if (!last) return "Unknown";
	if (last.result !== "independent") return last.result === "miss" ? "Gap" : "Fragile";
	const dims = new Set(
		s.attempts
			.slice(-8)
			.filter((x) => x.result === "independent")
			.flatMap((x) => x.dimensions),
	);
	const recalls = s.attempts.filter((x) => x.delayed && x.result === "independent").length;
	if (recalls >= 2 && ["transfer", "meaning", "fluency", "retrieval"].every((d) => dims.has(d))) return "Mastered";
	if (dims.has("fluency") && dims.has("transfer")) return "Fluent";
	return dims.has("transfer") || recalls ? "Proficient" : "Understood";
}
function remaining(s: Skill) {
	switch (level(s)) {
		case "Mastered":
		case "Fluent":
			return 0;
		case "Proficient":
			return Math.max(2, Math.floor(s.minutes / 10));
		case "Understood":
			return Math.max(4, Math.floor(s.minutes / 3));
		case "Fragile":
			return Math.floor((s.minutes * 2) / 3);
		default:
			return s.minutes;
	}
}
const dateKey = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
export function plan(db: Ledger, now = Date.now(), c = db.courses[db.active]!) {
	const today = new Date(now),
		work = db.work.filter((w) => dateKey(new Date(w.at)) === dateKey(today));
	const used = Math.floor(work.reduce((n, w) => n + w.seconds, 0) / 60);
	const reviewed = Math.ceil(work.filter((w) => w.review).reduce((n, w) => n + Math.max(60, w.seconds), 0) / 60);
	const available = (weekday: number) => (weekday === 0 || weekday === 6 ? c.weekend : c.weekday);
	const daily = available(today.getDay()),
		minutes = Math.max(0, daily - used);
	const reserve = clamp(Math.floor((daily * c.share) / 100) - reviewed, 0, minutes);
	const days = c.deadline ? Math.round((Date.parse(c.deadline + "T00:00:00Z") - dateKey(today)) / DAY) : null;
	let capacity = 0;
	for (let i = 0; i < Math.min(3650, days ?? 0); i++) capacity += available((today.getDay() + i) % 7);
	const route = new Set(c.route),
		links = new Map<string, number>();
	for (const s of Object.values(db.skills)) for (const p of s.needs) links.set(p, (links.get(p) ?? 0) + 1);
	const ranked: { id: string; score: number }[] = [];
	for (const [id, s] of Object.entries(db.skills)) {
		if (!s.due || /^Oral \d+ · /.test(s.name)) continue;
		const near = route.has(id) && days !== null && days > 0 && days <= 3;
		const last = s.attempts.at(-1);
		if (s.due > now && !(near && last && now - last.at > 2 * DAY)) continue;
		const late = Math.max(0, (now - s.due) / DAY);
		ranked.push({
			id,
			score:
				2 * Math.min(40, late / Math.max(1, s.interval)) +
				0.15 * late +
				s.weight +
				Math.min(5, links.get(id) ?? 0) +
				(near ? 5 : 0) +
				(last?.result !== "independent" ? 4 : 0),
		});
	}
	const due = ranked.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).map((x) => x.id);
	const picks: string[] = [],
		seen = new Set<string>();
	let budget = reserve;
	for (const spread of [true, false])
		for (const id of due) {
			if (!budget) break;
			const a = db.skills[id]!.attempts.at(-1),
				source = a?.subject ?? id;
			if (picks.includes(id) || (spread && seen.has(source))) continue;
			seen.add(source);
			const cost = a?.result === "independent" ? 2 : 4;
			if (cost > budget && picks.length) continue;
			picks.push(id);
			budget = Math.max(0, budget - cost);
		}
	const topics = c.route.map((id) => db.skills[id]!).filter(s=>s && !/^Oral \d+ · /.test(s.name));
	const value = (s: Skill) =>
		((s.weight + Math.min(6, links.get(key(s.name)) ?? 0)) *
			(!s.attempts.length ? 1 : s.attempts.at(-1)?.result === "independent" ? 0.18 : 2)) /
		Math.sqrt(s.minutes);
	const next = topics
		.filter((s) => remaining(s) > 0 && s.needs.every((p) => db.skills[p]?.attempts.at(-1)?.result === "independent"))
		.sort((a, b) => value(b) - value(a));
	return {
		days,
		minutes,
		review: reserve - budget,
		due,
		picks,
		next,
		workload: topics.reduce((n, s) => n + remaining(s), 0),
		capacity: days === null ? null : Math.floor((Math.max(0, capacity - used) * (100 - c.share)) / 100),
	};
}
export function targets(db: Ledger, c: Course, mode: string, now = Date.now()) {
	const p = plan(db, now, c),
		queue = mode === "Extra review" ? p.due : mode === "Continue" ? p.picks : [];
	const first = queue[0];
	if (!first) return [];
	const a = db.skills[first]!;
	return [
		first,
		...queue
			.slice(1)
			.filter((id) => {
				const b = db.skills[id]!;
				return (
					a.needs.includes(id) ||
					b.needs.includes(first) ||
					b.needs.some((x) => a.needs.includes(x)) ||
					a.attempts.at(-1)?.subject === b.attempts.at(-1)?.subject
				);
			})
			.slice(0, 2),
	];
}
export function left(ex: Exam, now: number) {
	return Math.max(0, Math.ceil((ex.start + ex.minutes * 60000 - now) / 1000));
}
export function move(ex: Exam, i: number, now: number, submit = false) {
	if (ex.end || !ex.items[i]) return;
	const until = Math.min(ex.start + ex.minutes * 60000, now);
	ex.items[ex.index]!.seconds += Math.max(0, Math.floor((until - ex.touched) / 1000));
	ex.index = i;
	ex.touched = until;
	if (submit || left(ex, now) === 0) ex.end = until;
}
export type Grade = { number: number; score: number; feedback: string; category: string; checks?: Check[] };
export function grade(ex: Exam, rows: Grade[]) {
	if (!ex.end || ex.percent !== undefined || rows.length !== ex.items.length) throw Error("Incomplete marking");
	const seen = new Set<number>(),
		checks: Check[] = [];
	const items = ex.items.map((q, i) => {
		const row = rows.find((r) => r.number === i + 1);
		if (!row || !Number.isInteger(row.score) || row.score < 0 || row.score > q.marks || seen.has(row.number))
			throw Error("Invalid marks");
		seen.add(row.number);
		if (!q.answer.trim() && !q.photo && !q.photos?.length && !q.preview)
			return { ...q, score: 0, category: "Unanswered", feedback: "No work submitted." };
		checks.push(...(row.checks ?? []));
		return { ...q, score: row.score, category: row.category, feedback: row.feedback };
	});
	ex.items = items;
	ex.percent = Math.floor((items.reduce((n, q) => n + q.score, 0) * 100) / items.reduce((n, q) => n + q.marks, 0));
	return checks;
}
export function forecast(c: Course, days: number | null) {
	const samples = c.exams.filter((e) => e.percent !== undefined).slice(-5);
	const first = samples[0],
		last = samples.at(-1);
	if (!first || !last || samples.length < 3 || !days || days < 1)
		return "Projection needs a future deadline and three comparable mocks across a week.";
	const span = (last.end! - first.end!) / DAY;
	if (span < 7) return "Spread comparable mocks over a week for a projection.";
	const horizon = Math.min(days, span);
	return (
		"Rough trend · " +
		clamp(Math.round(last.percent! + ((last.percent! - first.percent!) * horizon) / span), 0, 100) +
		"% in " +
		Math.floor(horizon) +
		" days if difficulty and pace stay similar."
	);
}
