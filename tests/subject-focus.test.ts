import assert from "node:assert/strict";
import test from "node:test";
import { effectiveSubject, pace, type SubjectFocus } from "../src/core/android-study/adaptive.ts";
import { applyReply, prepare, requestSchema } from "../src/core/android-study/coach.ts";
import { DAY, initial } from "../src/core/android-study/engine.ts";
import { pendingOffer } from "../src/core/android-study/stopwatch.ts";
import { launch, program, progress } from "../src/core/android-study/uec.ts";
import { receive, transfer } from "../src/server/study-transfer.ts";

const now = Date.parse("2026-12-18T12:15:10+09:00");
const answer = requestSchema.parse({action:"Check my work", answer:"I divided each side by four.", confidence:"4"});
const ask = requestSchema.parse({action:"Ask", answer:"Is this like the slope in a motion graph?"});
const move = (subjectFocus:SubjectFocus) => requestSchema.parse({action:"Continue",subjectFocus});
const task = (unit:string) => ({unit, task:"Question for "+unit+"?", minutes:9, reason:"Probe a missing prerequisite."});
const result = (unit:string) => ({unit, result:"independent", evidence:"Observed work in "+unit});
function start() {
 const db=initial();
 launch(db,undefined,now,"exam");
 const c=db.courses[db.active]!;
 return {db,c,u:c.uec!};
}
function ready() {
 const state=start();
 applyReply(state.db,answer,[],JSON.stringify({
  message:"Good reasoning.", directive:task("M1"), unitChecks:[result("M1"),result("P3")]
 }),now+5000,now+6000);
 return state;
}

test("A single mixed diagnostic check gives feedback and one focused task without grading the new task",()=>{
 const {db,c,u}=start();
 assert.equal(effectiveSubject(u),"M");
 assert.throws(()=>prepare(db,move("P"),now));
 const packet=prepare(db,answer,now+30000);
 assert.equal(JSON.parse(packet.text).planning.syllabus.length,74);
 assert.match(packet.system,/Subject focus: Math/);
 assert.doesNotMatch(packet.system,/Omit directive|invite Continue/);
 applyReply(db,answer,[],JSON.stringify({
  message:"Try a shorter route.",directive:task("M4"),unitChecks:[result("M1"),result("P2")],
  checks:[{name:"Division",result:"independent",dimensions:["execution"],evidence:"Each side was divided."}],
 }),now+30000,now+31000);
 assert.deepEqual(u.checked,[0]);
 assert.equal(c.history.length,3);
 assert.equal(c.history.at(-1)?.text,"Try a shorter route.\n\nQuestion for M4?");
 assert.equal(u.coverage?.M1?.passes,1);
 assert.equal(u.coverage?.P2?.passes,1);
 assert.equal(u.coverage?.M4,undefined);
 assert.equal(db.skills["skill:division"]!.attempts[0]!.confidence,"4");
 assert.deepEqual(u.directive,task("M4"));
 assert.equal(c.exercise?.start,now+31000);
 assert.equal(db.work.length,1);
 assert.equal(db.work[0]!.seconds,30);
 const scoped=prepare(db,answer,now+60000);
 assert.match(scoped.system,/timerMinutes/);
 const next=task("M5");
 applyReply(db,answer,[],JSON.stringify({message:"Good.\n\n"+next.task,directive:next,timerMinutes:8}),now+60000,now+61000);
 assert.equal(c.history.at(-1)?.text,"Good.\n\nQuestion for M5?");
 assert.equal(pendingOffer(c),8);
});

test("A related question, hint or foreign directive never changes the active subject or awards credit",()=>{
 const {db,c,u}=ready();
 const prompt=prepare(db,ask,now+DAY);
 const packet=JSON.parse(prompt.text);
 assert.equal(packet.currentTask,task("M1").task);
 assert.equal(packet.planning.subjectFocus,"M");
 assert.equal(packet.planning.syllabus.length,40);
 assert.equal(packet.planning.progress.P3,undefined);
 assert.deepEqual(packet.course.bySubject.map((s:{prefix:string})=>s.prefix),["M"]);
 assert.doesNotMatch(prompt.system,/Rotate at-risk|Keep brief retrieval alive across subjects/);
 assert.match(prompt.system,/Subject focus: Math/);
 const before=structuredClone(db.work);
 for(const [r,unit,redirect] of [[ask,"M8",false],[ask,"P3",true],[requestSchema.parse({action:"Hint"}),"M9",true]] as const){
  applyReply(db,r,[],JSON.stringify({message:"Think about a rate of change.",directive:task(unit),redirect,unitChecks:[result("M8")]}),now+DAY,now+DAY);
  assert.deepEqual(u.directive,task("M1"));
  assert.equal(u.coverage?.M8,undefined);
  assert.equal(c.exercise?.help,true);
  assert.deepEqual(db.work,before);
 }
 applyReply(db,answer,[],JSON.stringify({message:"Correct with help.",directive:task("I1"),unitChecks:[result("I1"),result("M3")]}),now+DAY,now+DAY);
 assert.deepEqual(u.directive,task("M1"));
 assert.equal(c.history.at(-1)?.text,"Correct with help.");
 assert.equal(u.coverage?.I1,undefined);
 assert.equal(u.coverage?.M3?.result,"assisted");
 assert.equal(pace(db,now+DAY).bySubject.length,4);
});

test("A deliberate within-subject Ask redirect moves to another task without scoring",()=>{
 const {db,c,u}=ready();
 const request=requestSchema.parse({action:"Ask",answer:"Switch to factoring, please."});
 applyReply(db,request,[],JSON.stringify({message:"Let's try a product.",redirect:true,directive:task("M3")}),now+7000,now+8000);
 assert.deepEqual(u.directive,task("M3"));
 assert.equal(c.exercise?.help,false);
 assert.equal(c.exercise?.start,now+8000);
 assert.equal(u.coverage?.M3,undefined);
 assert.equal(db.work.length,1);
});

test("Subject selection is atomic, scopes planning and conversation, survives sync and allows explicit automatic mode",()=>{
 const {db,c,u}=ready();
 c.history.push({speaker:"You",text:"secret old math discussion"});
 const change=move("P");
 const snapshot=structuredClone(db);
 const packet=JSON.parse(prepare(db,change,now+7000).text);
 assert.deepEqual(packet.recent,[]);
 assert.equal(packet.currentTask,undefined);
 assert.equal(packet.planning.current,undefined);
 assert.equal(packet.planning.syllabus.length,20);
 assert.deepEqual(packet.planning.progress.P3.evidence,"Observed work in P3");
 assert.deepEqual(packet.planning.syllabus.find((x:{id:string})=>x.id==="P2").needs,["P1"]);
 assert.throws(()=>applyReply(db,change,[],JSON.stringify({directive:task("I1")}),now+7000,now+8000));
 assert.deepEqual(db,snapshot);
 applyReply(db,change,[],JSON.stringify({directive:task("P1")}),now+7000,now+8000);
 assert.equal(effectiveSubject(u),"P");
 assert.equal(u.subjectFocus,"P");
 assert.doesNotMatch(prepare(db,ask,now+9000).text,/secret old math discussion|Question for M1/);
 const back=receive(initial(),JSON.parse(JSON.stringify(transfer(db))));
 assert.equal(back.courses[back.active]!.uec!.subjectFocus,"P");
 assert.equal(progress.safeParse({...u,subjectFocus:"M"}).success,false);
 assert.equal(progress.safeParse({...u,subjectFocus:"invalid"}).success,false);
 assert.equal(effectiveSubject({...u,subjectFocus:undefined}),"P");
 assert.throws(()=>applyReply(db,move("auto"),[],JSON.stringify({directive:task("J2")}),now+9000,now+10000));
 applyReply(db,move("auto"),[],JSON.stringify({directive:task("M2")}),now+9000,now+10000);
 assert.equal(effectiveSubject(u),"auto");
 assert.equal(JSON.parse(prepare(db,answer,now+12000).text).planning.syllabus.length,program.syllabus.filter(t=>!t.id.startsWith("J")).length);
});

test("Legacy message-only feedback remains usable, keeps the diagnostic closed and preserves the course",()=>{
 const {db,c,u}=start();
 applyReply(db,answer,[],JSON.stringify({message:"Can you show the common denominator?"}),now+10000,now+11000);
 const packet=prepare(db,ask,now+12000);
 assert.doesNotMatch(packet.text,/Starting point|筆者が因果関係/);
 assert.match(packet.text,/common denominator/);
 assert.equal(c.quiet,false);
 assert.equal(effectiveSubject(u),"M");
 assert.equal(requestSchema.safeParse({action:"Ask",subjectFocus:"P"}).success,false);
 assert.equal(requestSchema.safeParse({action:"Continue",subjectFocus:"bad"}).success,false);
 for(const confidence of ["1","2","3","4","5","Unrated","Low","Medium","High","Guessing","Unsure","Confident"])
  assert.equal(requestSchema.parse({action:"Check my work",confidence}).confidence,confidence);
 assert.equal(requestSchema.safeParse({action:"Check my work",confidence:"6"}).success,false);
});
