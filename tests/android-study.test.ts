import test from "node:test";
import assert from "node:assert/strict";
import {
	initial,
	course,
	DAY,
	assess,
	level,
	key,
	mapTopics,
	plan,
	targets,
	move,
	grade,
	left,
	type Check,
	type Exam,
} from "../src/core/android-study/engine.ts";
import { applyReply, prepare, requestSchema } from "../src/core/android-study/coach.ts";
const now = new Date(2026, 11, 15, 12).getTime();
const ok: Check = {
	name: "Vectors",
	result: "independent",
	dimensions: ["meaning", "fluency", "transfer", "retrieval"],
	evidence: "Resolved the normal component without a prompt.",
};
function setup() {
	const db = initial(),
		c = db.courses[0]!;
	c.goal = "Mechanics";
	return { db, c };
}
test("A thousand due skills still leave 48 minutes for new learning", () => {
	const { db, c } = setup();
	for (let i = 0; i < 10; i++) {
		const s = course(String(i));
		db.courses.push(s);
		for (let j = 0; j < 100; j++) assess(db, s, [{ ...ok, name: i + " concept " + j }], now - 3 * DAY);
	}
	const p = plan(db, now);
	assert.equal(p.due.length, 1000);
	assert.equal(p.review, 12);
	assert.equal(new Set(p.picks.map((id) => db.skills[id]!.attempts[0]!.subject)).size, 6);
	db.work.push({ at: now, seconds: 720, review: true });
	assert.equal(plan(db, now).minutes, 48);
	assert.deepEqual(targets(db, c, "Continue", now), []);
	assert.ok(targets(db, c, "Extra review", now).length);
});
test("Delayed transfer establishes mastery, same-session repetitions do not", () => {
	const { db, c } = setup();
	const check = (at: number) =>
		assess(db, c, [ok], at, "High", { start: at - 30000, review: true, help: false, method: "mixed", targets: [] });
	check(now);
	const skill = db.skills[key(ok.name)]!;
	check(now + 10000);
	assert.equal(skill.interval, 1);
	assert.equal(level(skill), "Fluent");
	check(now + DAY + 10000);
	assert.equal(skill.interval, 2.6);
	check(now + 4 * DAY);
	assert.equal(level(skill), "Mastered");
	assess(db, c, [{ ...ok, result: "miss" }], now + 5 * DAY);
	assert.equal(level(skill), "Gap");
	assert.equal(skill.due, now + 5 * DAY + 1800000);
});
test("Dependencies cannot cycle and gaps unlock only with evidence", () => {
	const { db, c } = setup();
	mapTopics(db, c, [
		{ name: "Forces", needs: ["Vectors"], weight: 5, minutes: 30 },
		{ name: "Vectors", needs: ["Forces"], weight: 5, minutes: 20 },
	]);
	assert.deepEqual(
		plan(db, now).next.map((s) => s.name),
		["Vectors"],
	);
	assess(db, c, [ok], now);
	assert.ok(plan(db, now).next.some((s) => s.name === "Forces"));
});
test("Only checked work counts and hints limit credit", () => {
	const { db, c } = setup();
	for (const action of ["Begin", "Hint", "Check my work"]) {
		const req = requestSchema.parse({ action, answer: "I projected it." });
		applyReply(
			db,
			req,
			[],
			JSON.stringify({
				topics: [{ name: "Vectors", needs: [], weight: 3, minutes: 15 }],
				message: "Try again",
				checks: [ok],
			}),
			now,
			now,
		);
	}
	const s = db.skills[key(ok.name)]!;
	assert.equal(s.attempts.length, 1);
	assert.equal(level(s), "Fragile");
	assert.equal(s.due, now + 14400000);
	assert.equal(c.route.length, 1);
});
test("Paper and key go to different requests and practice gets neither", () => {
	const { db, c } = setup();
	c.files = [
		{ id: "a", kind: "reserved", text: "secret-paper", name: "a" },
		{ id: "b", kind: "key", text: "secret-key", name: "b" },
	];
	const trial = prepare(db, requestSchema.parse({ action: "Begin" }), now);
	assert.doesNotMatch(trial.text, /secret-/);
	const req = requestSchema.parse({ action: "Mock", paper: "a", key: "b" });
	const input = prepare(db, req, now);
	assert.match(input.text, /secret-paper/);
	assert.doesNotMatch(input.text, /secret-key/);
	applyReply(
		db,
		req,
		[],
		JSON.stringify({ title: "Test", items: [{ question: "Q", marks: 3, rubric: "R" }] }),
		now,
		now,
	);
	const ex = c.exams[0]!;
	assert.throws(() => prepare(db, req, now));
	move(ex, 0, now + DAY);
	assert.equal(left(ex, now + DAY), 0);
	assert.equal(ex.items[0]!.seconds, 1800);
	const mark = prepare(db, requestSchema.parse({ action: "Mark" }), now + DAY);
	assert.match(mark.text, /secret-key/);
	assert.doesNotMatch(mark.text, /secret-paper/);
});
test("Marking validates before commit and blanks cannot earn credit", () => {
	const ex: Exam = {
		start: now,
		touched: now,
		minutes: 1,
		index: 0,
		title: "Test",
		items: [{ question: "Q", answer: "", rubric: "R", seconds: 0, marks: 3 }],
	};
	const row = { number: 1, score: 4, feedback: "", category: "", checks: [ok] };
	move(ex, 0, now + 5000, true);
	assert.throws(() => grade(ex, [row]));
	assert.equal(ex.percent, undefined);
	assert.deepEqual(grade(ex, [{ ...row, score: 3 }]), []);
	assert.equal(ex.percent, 0);
	assert.throws(() => grade(ex, []));
});

test("Linked chat writes to its own plan, stale saves lose and unlink revokes updates", async () => {
	const fs = await import("node:fs"),
		os = await import("node:os"),
		path = await import("node:path");
	const old = process.env.LH_DATA_DIR;
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-study-"));
	process.env.LH_DATA_DIR = dir;
	try {
		const { readStudy, saveStudy } = await import("../src/store/android-study.ts");
		const { linkedStudy } = await import("../src/agent/tools/android-study.ts");
		const db = readStudy(),
			stale = readStudy();
		db.courses[0]!.chat = "test";
		assert.ok(saveStudy(db));
		assert.equal(saveStudy(stale), false);
		assert.equal(linkedStudy("unrelated").tools.length, 0);
		const tool = linkedStudy("test").tools[0]!;
		await tool.execute("one", { help: true, checks: [ok] });
		const saved = readStudy();
		assert.equal(level(saved.skills[key(ok.name)]!), "Fragile");
		delete saved.courses[0]!.chat;
		assert.ok(saveStudy(saved));
		await assert.rejects(tool.execute("two", { help: false, checks: [ok] }));
	} finally {
		if (old === undefined) delete process.env.LH_DATA_DIR;
		else process.env.LH_DATA_DIR = old;
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
