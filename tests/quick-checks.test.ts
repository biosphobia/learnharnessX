import assert from "node:assert/strict";
import test from "node:test";
import { applyReply, prepare, requestSchema } from "../src/core/android-study/coach.ts";
import { initial, key } from "../src/core/android-study/engine.ts";
import { launch } from "../src/core/android-study/uec.ts";
import { activeQuickCheck, choiceAnswer, withQuickCheck } from "../src/core/android-study/quick-checks.ts";
import { pendingOffer } from "../src/core/android-study/stopwatch.ts";
import { receive, transfer } from "../src/server/study-transfer.ts";

const now = Date.parse("2026-12-22T07:10:00+09:00");
const task = "直線 y = 3 − 2x の傾きは？";
const choices = ["−2","2","3"];
const directive = { unit:"M1", task, reason:"Check the sign.", minutes:3 };
const next = { ...directive, task:"Derive the slope from two points." };
const check = (answer:string) => requestSchema.parse({action:"Check my work", answer, confidence:"4"});
const unit = {unit:"M1",result:"independent",evidence:"Found the change in y."};
const evidence = {name:"Slope",result:"independent",dimensions:["derivation","transfer"],evidence:"Observed steps."};
const reply = { message:"Compare the coefficients.", directive, choices, timerMinutes:2 };
const grade = { message:"The coefficient of x is −2.", directive:next, checks:[evidence], unitChecks:[unit] };
function started() {
	const db = initial();
	launch(db,undefined,now,"exam");
	const c = db.courses[db.active]!;
	assert.equal(activeQuickCheck(c),undefined);
	applyReply(db,check("1) ?"),[],JSON.stringify(reply),now+5000,now+6000);
	return {db,c};
}

test("A diagnostic can lead to selectable answers in the same reply without changing the task or timer",()=>{
	const {db,c} = started();
	assert.deepEqual(c.uec?.directive,directive);
	assert.equal(pendingOffer(c),undefined); // No second timer offer immediately after the diagnostic.
	const quick = activeQuickCheck(c)!;
	assert.equal(quick.body, reply.message+"\n\n"+task);
	assert.deepEqual(quick.options,choices);
	assert.equal(c.history.at(-1)?.text,quick.body+"\n\nQuick check\nA) −2\nB) 2\nC) 3");
	const req = prepare(db,check(choiceAnswer(quick.options,0)),now+9000);
	assert.match(req.system,/top-level JSON field "choices"/);
	assert.match(req.system,/recognition only/);
	assert.deepEqual(req.images,[]);
	const data = JSON.parse(req.text);
	assert.deepEqual(data.quickCheck,{question:task,choices});
	assert.equal(data.answer,"A) −2");
	assert.equal(data.confidence,"4");
});

test("A correct choice logs study time, feedback and the actual topic without awarding a pass or altering previous mastery",()=>{
	const {db,c} = started();
	applyReply(db,check("A) −2"),[],JSON.stringify(grade),now+16000,now+17000);
	assert.equal(structuredClone(c.uec?.coverage)?.M1,undefined);
	assert.equal(db.skills[key("Slope")],undefined);
	assert.equal(db.work.at(-1)?.seconds,10);
	assert.match(c.history.at(-2)!.text,/A\) −2/);
	assert.ok(c.history.at(-1)?.studyTopics?.length);
	assert.equal(activeQuickCheck(c),undefined);
	applyReply(db,check("For every +1 in x, y falls by 2."),[],JSON.stringify({...grade,...reply}),now+20000,now+21000);
	const before = structuredClone({s:db.skills[key("Slope")],u:c.uec?.coverage?.M1});
	assert.equal(before.u?.passes,1);
	assert.equal(before.s?.attempts.length,1);
	applyReply(db,check("A) −2"),[],JSON.stringify(grade),now+25000,now+26000);
	assert.deepEqual({s:db.skills[key("Slope")],u:c.uec?.coverage?.M1},before);
});

test("Keep only a demonstrated recognition miss. A learner who opts out gets no invented gap",()=>{
	for (const answer of ["B) 2", "?", "？"]) {
		const {db,c} = started();
		const raw = JSON.stringify({...grade,checks:[{...evidence,result:"miss"}, {...evidence,name:"Extra"}],
			unitChecks:[null,{...unit,result:"miss"},{...unit,unit:"M2"}]});
		applyReply(db,check(answer),[],raw,now+20000,now+21000);
		const attempt = db.skills[key("Slope")]?.attempts.at(-1);
		if (answer === "B) 2") {
			assert.equal(attempt?.result,"miss");
			assert.deepEqual(attempt?.dimensions,["recognition"]);
			assert.equal(attempt?.confidence,"4");
			assert.equal(c.uec?.coverage?.M1?.result,"miss");
		} else {
			assert.equal(attempt,undefined);
			assert.equal(structuredClone(c.uec?.coverage)?.M1,undefined);
		}
		assert.equal(db.skills[key("Extra")],undefined);
		assert.equal(c.uec?.coverage?.M2,undefined);
	}
});

test("Quick checks survive handoff and side questions but never attach to a new subject or follow-up by accident",()=>{
	const {db} = started();
	const imported = receive(initial(), JSON.parse(JSON.stringify(transfer(db))));
	const c = imported.courses[imported.active]!;
	assert.deepEqual(activeQuickCheck(c)?.options,choices);
	for (const action of ["Ask","Hint"]) {
		const r = requestSchema.parse({action,answer:"Does the line go down?"});
		applyReply(imported,r,[],JSON.stringify({message:"Think about increasing x.",choices:["side","other"]}),now+9000,now+9100);
		assert.deepEqual(activeQuickCheck(c)?.options,choices);
	}
	const change = requestSchema.parse({action:"Continue",subjectFocus:"P"});
	const payload = JSON.parse(prepare(imported,change,now+10000).text);
	assert.equal(payload.quickCheck,undefined);
	assert.deepEqual(payload.recent,[]);
	const physics = { ...directive,unit:"P1",task:"Which is a force unit?" };
	applyReply(imported,change,[],JSON.stringify({directive:physics,timerMinutes:2,choices:["N","J"]}),now+10000,now+11000);
	assert.deepEqual(activeQuickCheck(c),{body:physics.task,options:["N","J"]});
	assert.equal(pendingOffer(c),2);
	applyReply(imported,check("A) N"),[],JSON.stringify({...reply,choices:["stale","wrong"]}),now+12000,now+13000);
	assert.equal(activeQuickCheck(c),undefined);
	assert.equal(c.history.at(-1)?.text,reply.message);
});

test("Ordinary courses and deliberate UEC redirects accept choices. Mocks, oral and quiet practice do not",()=>{
	const db = initial(), c = db.courses[0]!;
	c.goal = "Learn music";
	const more = requestSchema.parse({action:"Continue"});
	assert.match(prepare(db,more,now).system,/Quick checks/);
	applyReply(db,more,[],JSON.stringify({message:"Which is a fifth above C?",choices:["E","G"]}),now,now);
	assert.deepEqual(activeQuickCheck(c)?.options,["E","G"]);
	const mock = requestSchema.parse({action:"Mock"});
	assert.doesNotMatch(prepare(db,mock,now).system,/Quick checks/);
	applyReply(db,mock,[],JSON.stringify({title:"Exam",items:[{question:"Key?",rubric:"C",marks:1}],choices}),now,now);
	assert.equal(activeQuickCheck(c),undefined);

	const exam = started();
	const ask = requestSchema.parse({action:"Ask",answer:"Can I have a multiple choice question about slopes?"});
	applyReply(exam.db,ask,[],JSON.stringify({...reply,redirect:true,choices:["1","2"]}),now+7000,now+8000);
	assert.deepEqual(activeQuickCheck(exam.c)?.options,["1","2"]);
	exam.c.quiet = true;
	assert.equal(activeQuickCheck(exam.c),undefined);
	exam.c.quiet = false;
	exam.c.uec!.oral = {index:0,step:0};
	assert.equal(activeQuickCheck(exam.c),undefined);
});

test("Malformed choices cannot discard feedback, break sync or activate a transcript",()=>{
	for (const raw of [undefined,null,{},["one"],["?","?"],["A","Not sure"],["One"," ONE "],["x y","x  y"],
		["a\nb","b"],[1,"x"],["x","x".repeat(181)],["a","b","c","d","e","f"]]) {
		assert.equal(withQuickCheck(task,raw),task);
	}
	const {db,c} = started();
	c.history.at(-1)!.text = task+"\n\nQuick check\nA) x\nC) y";
	assert.equal(activeQuickCheck(c),undefined);
	c.history.at(-1)!.text = withQuickCheck(task,choices);
	c.history.at(-1)!.origin = "learner";
	assert.equal(activeQuickCheck(c),undefined);
	applyReply(db,check("x"),[],JSON.stringify({...reply,choices:{answer:"x"}}),now+9000,now+9100);
	assert.equal(c.history.at(-1)?.text,reply.message+"\n\n"+task);
	assert.equal(activeQuickCheck(c),undefined);
});
