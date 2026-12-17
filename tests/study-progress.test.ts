import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { initial, assess, course, type Check } from "../src/core/android-study/engine.ts";
import { studyProgress, localDay } from "../src/core/android-study/progress.ts";
import { StudyProgress } from "../components/study-progress.tsx";

(globalThis as Record<string, unknown>).React = React;
const date = (offset = 0) => new Date(2026, 11, 17 + offset, 12).getTime();
const now = date();
const independent = (name: string): Check => ({
	name, evidence: "Worked from definitions", result: "independent",
	dimensions: ["meaning", "transfer", "fluency", "retrieval"],
});

test("Elapsed time is counted once, even with two checks, new messages, timer marks and a graded mock", () => {
	const db = initial();
	const c = db.courses[0]!;
	assess(db, c, [independent("Slope"), independent("Limits")], now, undefined, {
		method: "Review", start: now - 300_000, help: false, review: true, targets: [],
	});
	c.timer = { runs: [{ id: "abc", started: now - 300_000, since: now - 120_000, elapsed: 70_000,
		marks: [{ at: now - 240_000, label: "Q1", elapsed: 60_000 }] }] };
	c.exams.push({ title: "Mock", start: now - 200_000, touched: now, end: now, percent: 0, minutes: 10,
		index: 0, items: [{ question: "Q1", rubric: "", marks: 5, answer: "", seconds: 200, photo: "xxx" }] });
	c.history.push(
		{ speaker: "Coach", origin: "prompt", atMs: now, text: "Start" },
		{ speaker: "Coach", origin: "coach", atMs: now, text: "Try this", activity: "Review", timerMinutes: 5, timerChoice: "started", studyTopics: ["Calculus"] },
		{ speaker: "You", origin: "action", atMs: now, text: "Go" },
		{ speaker: "You", origin: "learner", atMs: now, text: "Answer", activity: "Review", photos: [{ tag: "Q1", data: "xx" }] },
		{ speaker: "Coach", text: "Old message" }, { speaker: "You", text: "Earlier work", photo: "xx" },
	);
	const { current, undated } = studyProgress(db, now, 7);
	assert.deepEqual(undated, { coachSide: 1, learnerSide: 1, photos: 1 });
	assert.deepEqual([current.seconds, current.review, current.timerMs, current.checks, current.passes], [300, 300, 190_000, 2, 2]);
	assert.equal(current.marks, 1);
	assert.equal(current.exams[0]?.percent, 0);
	assert.deepEqual([current.offers, current.accepted, current.coach, current.learner, current.photos], [1, 1, 1, 1, 2]);
	assert.equal(current.days[0]?.actions.get("Review"), 1);
	assert.deepEqual([...current.days[0]!.studyTopics], ["Calculus"]);
	const html = renderToStaticMarkup(React.createElement(StudyProgress, { db, now }));
	const doc = parseHTML("<html><body>" + html + "</body></html>").document;
	assert.equal(doc.querySelectorAll(".progress-chart button").length, 7);
	for (const text of ["Study log", "Calculus", "Slope", "Limits", "Coach replies", "Delayed recall", "0%"])
		assert.ok(doc.body.textContent?.includes(text));
	assert.ok(!doc.body.textContent?.includes("Old message"));
});

test("Current and earlier windows reflect their own evidence and streaks span period boundaries", () => {
	const db = initial();
	const c = db.courses[0]!;
	for (const offset of [-18, -13, -7]) {
		const t = date(offset);
		assess(db, c, [independent("Slope")], t, undefined, { method: "Solve", start: t - 60_000, help: false, review: false, targets: [] });
	}
	assess(db, c, [{ ...independent("Slope"), result: "miss" }], date(-6));
	for (const day of [-5, -4, -3, -2, -1])
		db.work.push({ at: date(day), seconds: 60, subject: c.id, review: false });
	const { prior, current, streak, best } = studyProgress(db, now, 7);
	assert.deepEqual([prior?.seconds, prior?.delayed, prior?.retained, prior?.mastered], [120, 2, 2, 1]);
	assert.deepEqual([current.seconds, current.delayed, current.retained, current.mastered], [300, 1, 0, 0]);
	assert.equal(streak, 7);
	assert.equal(best, 7);
	assert.equal(studyProgress(db, date(1), 28).streak, 0);
	assert.equal(studyProgress(db, date(1), 28).best, 7);
	assert.equal(studyProgress(db, now, 1).prior?.seconds, 60);
	assert.equal(studyProgress(db, now, "all").prior, undefined);
});

test("A longer past streak cannot extend a shorter current one. Course filters and date boundaries hold.", () => {
	const db = initial();
	db.courses.push(course("other"));
	for (const day of [-8, -7, -6, -5, -4, -1, 0])
		db.work.push({ at: date(day), subject: day ? "first" : "other", seconds: 60, review: false });
	db.work.push({ at: date(1), seconds: 1000, review: false });
	const all = studyProgress(db, now, "all");
	assert.deepEqual([all.streak, all.best, all.current.seconds], [2, 5, 420]);
	const courseOnly = studyProgress(db, now, "all", "first");
	assert.deepEqual([courseOnly.streak, courseOnly.best, courseOnly.current.seconds], [1, 5, 360]);
	const midnight = new Date(2026, 11, 17).getTime();
	assert.equal(localDay(midnight) - localDay(midnight - 1), 1);
	assert.equal(localDay(new Date(2026, 2, 9).getTime()) - localDay(new Date(2026, 2, 8).getTime()), 1);
});

test("No credit for preset prompts alone. An empty course renders without fabricated rates or dates.", () => {
	const db = initial();
	const html = renderToStaticMarkup(React.createElement(StudyProgress, { db, now }));
	assert.ok(html.includes("No recorded work"));
	assert.doesNotMatch(html, /NaN|Infinity|Invalid Date/);
	db.courses[0]!.history.push({ atMs: now, speaker: "Coach", text: "Start", origin: "prompt" });
	const { current, streak } = studyProgress(db, now, 7);
	assert.deepEqual([current.coach, current.active, streak], [0, 0, 0]);
});

test("An earlier miss becomes a named win after a later independent day, and a later miss clears it", () => {
 const db=initial(), c=db.courses[0]!;
 const a=independent("Tangents");
 assess(db,c,[{...a,result:"assisted"}],date(-1));
 assess(db,c,[a],date(-1)+1000);
 assert.equal(studyProgress(db,now,7).current.recovered.length,0);
 assess(db,c,[{...a,result:"miss"}],date(-1)+2000);
 assess(db,c,[a],now);
 assert.deepEqual(studyProgress(db,now,1).current.recovered,["Tangents"]);
 assess(db,c,[{...a,result:"miss"}],now+1000);
 assert.equal(studyProgress(db,now+1000,7).current.recovered.length,0);
});
