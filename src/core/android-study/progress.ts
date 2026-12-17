// Reporting reads the same notebook as Coach. No second log to reconcile on handoff.
import { DAY, level, type Attempt, type Ledger, type StudyEntry } from "./engine.ts";
import { duration, type StudyTimer } from "./stopwatch.ts";

export type Period = 1 | 7 | 28 | "all";

// Use local calendar components as an ordinal. Two midnights need not be 24 hours apart.
export function localDay(ms: number) {
	const date = new Date(ms);
	return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY;
}
export function dayDate(day: number) {
	return new Date(day * DAY);
}
type MarkedPaper = { name: string; percent?: number; course: string; day: number };
type Check = { skill: string; attempt: Attempt };
function emptyDay(day: number) {
	return {
		day, seconds: 0, review: 0, coach: 0, learner: 0, photos: 0,
		timerMs: 0, timers: 0, marks: 0, offers: 0, accepted: 0,
		courses: new Set<string>(), studyTopics: new Set<string>(), actions: new Map<string, number>(),
		checks: [] as Check[], exams: [] as MarkedPaper[],
        messages: [] as {course:string;entry:StudyEntry}[],
        sessions: [] as {course:string;run:StudyTimer["runs"][number];ms:number}[],
	};
}
export type StudyDay = ReturnType<typeof emptyDay>;
function active(d: StudyDay) {
	return !!(d.seconds || d.checks.length || d.learner || d.exams.length || d.timerMs || d.marks);
}

export function studyProgress(db: Ledger, now: number, period: Period, subject?: string) {
	const today = localDay(now);
	const records = new Map<number, StudyDay>();
	const courses = new Map(db.courses.map(c => [c.id, c.uec ? "UEC" : c.goal.trim() || "Untitled course"]));
	const undated = { coachSide: 0, learnerSide: 0, photos: 0 };
	function log(ms: number, course?: string) {
		const day = localDay(ms);
		if (!Number.isFinite(day) || day > today || (subject !== undefined && course !== subject)) return;
		let entry = records.get(day);
		if (!entry) {
			entry = emptyDay(day);
			records.set(day, entry);
		}
		if (course) entry.courses.add(courses.get(course) ?? "Earlier course");
		return entry;
	}
	// One exercise can assess several skills. Its time is recorded once in work.
	for (const w of db.work) {
		const d = log(w.at, w.subject);
		if (!d) continue;
		d.seconds += w.seconds;
		if (w.review) d.review += w.seconds;
	}
	for (const [skill, s] of Object.entries(db.skills)) {
		for (const attempt of s.attempts) log(attempt.at, attempt.subject)?.checks.push({ skill, attempt });
	}
	for (const c of db.courses) {
		if (subject !== undefined && c.id !== subject) continue;
		for (const h of c.history) {
			const photos = (h.photo ? 1 : 0) + (h.photos?.length ?? 0);
			if (h.atMs == null) {
				if (h.speaker === "Coach") undated.coachSide++; else undated.learnerSide++;
				undated.photos += photos;
				continue;
			}
			const d = log(h.atMs, c.id);
			if (!d) continue;
			d.messages.push({course:courses.get(c.id)!,entry:h});
            if (h.origin === "coach") d.coach++;
			if (h.origin === "learner") d.learner++;
			d.photos += photos;
			if (h.timerMinutes) d.offers++;
			if (h.timerChoice === "started") d.accepted++;
			for (const name of h.studyTopics ?? []) d.studyTopics.add(name);
			if (h.activity && h.speaker === "Coach" && h.origin !== "system") d.actions.set(h.activity, (d.actions.get(h.activity) ?? 0) + 1);
		}
		for (const ex of c.exams) {
			if (ex.end === undefined) continue;
			const d = log(ex.end, c.id);
			if (!d) continue;
			d.exams.push({ name: ex.title, percent: ex.percent, course: courses.get(c.id)!, day: d.day });
			for (const q of ex.items) d.photos += (q.photo ? 1 : 0) + (q.photos?.length ?? 0);
		}
		for (const r of c.timer?.runs ?? []) {
			const d = log(r.started, c.id);
			if (!d) continue;
			d.timers++;
			const elapsed = duration(r, now);
            d.sessions.push({course:courses.get(c.id)!,run:r,ms:elapsed});
            d.timerMs += elapsed;
			d.marks += r.marks.length;
		}
	}
	const history = [...records.values()].sort((a, b) => b.day - a.day);
	let streak = 0, best = 0, chain = 0, previousDay = Infinity;
	let expected = active(records.get(today) ?? emptyDay(today)) ? today : today - 1;
	for (const d of history) {
		if (!active(d)) continue;
		chain = previousDay === d.day + 1 ? chain + 1 : 1;
		if (d.day === expected) { streak++; expected--; }
		best = Math.max(best, chain);
		previousDay = d.day;
	}

	function summarize(first: number, last: number) {
		const days = history.filter(d => d.day >= first && d.day <= last);
		const topics = new Set<string>();
		const totals = {
			seconds: 0, review: 0, active: 0, checks: 0, passes: 0, delayed: 0, retained: 0, assisted: 0,
			coach: 0, learner: 0, photos: 0, timers: 0, timerMs: 0, marks: 0, offers: 0, accepted: 0,
			mastered: 0, recovered: [] as string[], topics, days, exams: [] as MarkedPaper[],
		};
		for (const d of days) {
			if (active(d)) totals.active++;
			for (const name of ["seconds", "review", "coach", "learner", "photos", "timers", "timerMs", "marks", "offers", "accepted"] as const)
				totals[name] += d[name];
			totals.exams.push(...d.exams);
			for (const { skill, attempt } of d.checks) {
				topics.add(skill);
				totals.checks++;
				if (attempt.result === "independent") totals.passes++;
				if (attempt.result === "assisted") totals.assisted++;
				if (attempt.delayed) {
					totals.delayed++;
					if (attempt.result === "independent") totals.retained++;
				}
			}
		}
		for (const key of topics) {
			const skill = db.skills[key]!;
			// The app shares mastery across courses. Never apply a later result to a past comparison.
			const attempts = skill.attempts.filter(a => localDay(a.at) <= last);
			if (level({ ...skill, attempts }) === "Mastered") totals.mastered++;
            // Highlight a specific improvement only while the latest result is
            // independent, and only after an earlier day that needed help.
            const scoped = subject ? attempts.filter(a => a.subject === subject) : attempts;
            const latest = scoped.at(-1), previous = scoped.at(-2);
            if (latest?.result === "independent" && previous && previous.result !== "independent"
                && localDay(previous.at) < localDay(latest.at)) totals.recovered.push(skill.name);
		}
		return totals;
	}
	const start = period === "all" ? history.at(-1)?.day ?? today : today - period + 1;
	return {
		today, start, streak, best, undated,
		current: summarize(start, today),
		prior: period === "all" ? undefined : summarize(start - period, start - 1),
	};
}
