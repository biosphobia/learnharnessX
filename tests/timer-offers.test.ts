import {test} from "node:test";
import assert from "node:assert/strict";
import {initial} from "../src/core/android-study/engine.ts";
import {prepare,applyReply,requestSchema} from "../src/core/android-study/coach.ts";
import {changeTimer, duration, pendingOffer, timerContext} from "../src/core/android-study/stopwatch.ts";
import {launch} from "../src/core/android-study/uec.ts";
import {units} from "../src/core/android-study/adaptive.ts";
import {studyProgress} from "../src/core/android-study/progress.ts";
import {receive,transfer} from "../src/server/study-transfer.ts";

const now=Date.parse("2026-12-17T14:00:00+09:00");
const id="7a60ba1a-218b-4383-b855-5481353951b4";
const next=requestSchema.parse({action:"Continue"});
const check=requestSchema.parse({action:"Check my work",answer:"The limit exists."});
const task={directive:{unit:"M3",minutes:15,reason:"Test independent reasoning.",task:"Prove the inequality."}};
function diagnostic(){
 const db=initial();launch(db,undefined,now,"uec");
 return {db,c:db.courses[db.active]!};
}
function ready(){
 const {db,c}=diagnostic();
 applyReply(db,check,[],JSON.stringify({message:"Now vary the condition.",timerMinutes:9,
  unitChecks:[{unit:"M3",result:"assisted",evidence:"Needed one hint."}]}),now+1000,now+2000);
 return {db,c};
}
test("The timer is offered in the diagnostic, never forced, including undated notebooks",()=>{
 const {db,c}=diagnostic();
 assert.equal(pendingOffer(c),25);
 assert.equal(c.timer,undefined);
 const old={speaker:"Coach",text:c.history[0]!.text};
 c.history=[old];
 assert.equal(pendingOffer(c),25);
 changeTimer(c,{mode:"dismiss"},now,id);
 assert.equal(pendingOffer(c),undefined);
 assert.throws(()=>changeTimer(c,{mode:"accept"},now,id));
 const back=receive(initial(),JSON.parse(JSON.stringify(transfer(db))));
 const restored=back.courses[back.active]!;
 assert.equal(restored.history[0]!.timerChoice,"dismissed");
 assert.equal(restored.history[0]!.atMs,undefined);
 assert.equal(restored.timer,undefined);
 assert.equal(studyProgress(back,now,7).current.active,0);
});
test("An adaptive lesson's budget alone creates no timer. Invalid metadata never drops the task.",()=>{
 for(const timerMinutes of [undefined,0,-1,16,200,1.5,"5",true,{},null]){
  const {db,c}=ready();
  assert.equal(c.history.at(-1)!.timerMinutes,undefined);
  assert.deepEqual(c.history.at(-1)!.studyTopics,[units.get("M3")!.title]);
  assert.match(prepare(db,next,now).system,/timerMinutes/);
  applyReply(db,next,[],JSON.stringify({...task,timerMinutes}),now+3000,now+4000);
  assert.equal(c.history.at(-1)!.text,task.directive.task);
  assert.equal(pendingOffer(c),undefined);
 }
});
test("Only the latest offer can start a target. No extra model call, repeat, lockout or earned minutes",()=>{
 const {db,c}=ready();
 applyReply(db,next,[],JSON.stringify({...task,timerMinutes:8}),now+3000,now+4000);
 assert.equal(c.history.at(-2)?.origin,"action");
 assert.equal(c.history.at(-1)?.atMs,now+4000);
 assert.equal(pendingOffer(c),8);
 const before=structuredClone(db.work);
 changeTimer(c,{mode:"accept",targetMinutes:53},now+5000,id);
 assert.throws(()=>changeTimer(c,{mode:"accept"},now+6000,id));
 assert.equal(timerContext(c,now+5100)?.recent[0]?.targetMinutes,8);
 const late=now+600000;
 assert.equal(duration(c.timer!.runs[0]!,late),595000);
 changeTimer(c,{mode:"mark",label:"Q1"},late,id);
 changeTimer(c,{mode:"pause"},late,id);
 assert.doesNotMatch(prepare(db,next,late).system,/timerMinutes/);
 changeTimer(c,{mode:"finish"},late+5000,id);
 assert.deepEqual(db.work,before);
 assert.equal(c.history.at(-1)?.timerChoice,"started");
 assert.equal(pendingOffer(c),undefined);
 const stats=studyProgress(db,late+5000,1).current;
 assert.deepEqual([stats.coach,stats.learner,stats.accepted,stats.timerMs,stats.marks],[2,1,1,595000,1]);
 applyReply(db,next,[],JSON.stringify({...task,timerMinutes:8}),late+6000,late+7000);
 assert.equal(pendingOffer(c),undefined);
});
test("General courses support optional timers on practice only",()=>{
 for(const action of ["Continue","Independent problem","Ask","Hint","Check my work","Compare solutions"]){
  const db=initial(), c=db.courses[0]!;
  c.goal="Differentiation";
  const r=requestSchema.parse({action,answer:"How is slope defined?"});
  applyReply(db,r,[],JSON.stringify({message:"Apply the definition.",timerMinutes:7}),now,now+5500);
  assert.equal(pendingOffer(c),["Continue","Independent problem"].includes(action)?7:undefined);
  assert.equal(c.history[0]?.atMs,now);
  assert.equal(c.history[1]?.atMs,now+5500);
 }
});
test("Malformed timer and date data is rejected before replacing the notebook",()=>{
 const {db}=diagnostic();
 for(const invalid of [{timerMinutes:181},{timerChoice:"automatic"},{origin:"assistant"},{atMs:-1},{studyTopics:["x".repeat(201)]}]){
  const data=JSON.parse(JSON.stringify(transfer(db)));
  Object.assign(data.book.lessons[1].entries[0],invalid);
  assert.throws(()=>receive(initial(),data));
 }
});
