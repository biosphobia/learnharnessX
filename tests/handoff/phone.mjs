import {activeQuickCheck} from "../../src/core/android-study/quick-checks.ts";
import {changeTimer} from "../../src/core/android-study/stopwatch.ts";
import {pace,recordUnits} from "../../src/core/android-study/adaptive.ts";
import {program} from "../../src/core/android-study/uec.ts";
import {applyReply,prepare,requestSchema} from "../../src/core/android-study/coach.ts";
import fs from "node:fs";
import assert from "node:assert/strict";
import { assess,initial,move,left } from "../../src/core/android-study/engine.ts";
import { saveStudy,readStudy } from "../../src/store/android-study.ts";
import { practiceKey } from "../../src/store/practice-draft.ts";
import { transfer,receive } from "../../src/server/study-transfer.ts";
const d=process.env.LH_DATA_DIR;
const acceleration=["1 m/s²","2 m/s²","4 m/s²"];
const motion="加速度の大きさは？\n```visual\ngraph 速度\nrange 0 4 0 10\naxes t (s) | v (m/s)\nplot 2*x\n```";
const load=name=>JSON.parse(fs.readFileSync(d+"/"+name+".json","utf8"));
const legacy=["Unrated","Low","Medium","High","Guessing","Unsure","Confident"];
const scale=["1","2","3","4","5"];
const ratings=db=>db.skills["skill:domain"].attempts.map(a=>a.confidence);
const shorterDay={date:"2026-12-21",minutes:140};
const dayOff={date:"2026-12-22",minutes:0};
function checkPlan(db,spent=0){
 const l=db.courses[3];
 assert.equal(l.goal,program.goal);
 assert.match(l.goal,/450\/500/);
 assert.equal(l.target,90);
 assert.equal(l.uec.planVersion,2);
 assert.deepEqual(l.uec.todayBudget,shorterDay);
 assert.deepEqual([l.weekday,l.weekend],[60,60]); // user's choice after migration
 assert.deepEqual([db.courses[2].weekday,db.courses[2].weekend],[300,300]);
 assert.equal(db.courses[1].goal,"Momentum");
 // Both imports run in Los Angeles. The override follows the Japanese study day.
 const sameDay=pace(db,Date.parse("2026-12-21T00:30:00+09:00"),l);
 assert.equal(sameDay.minutesToday,140-spent);
 assert.equal(sameDay.remainingMinutes,9000-spent);
 const following=pace(db,Date.parse("2026-12-22T00:30:00+09:00"),l);
 assert.equal(following.minutesToday,60);
 assert.equal(following.remainingMinutes,9000-spent);
}
if(process.argv[2]==="again"){
 const next=receive(readStudy(),load("again"));
 checkPlan(next,12);
 assert.deepEqual(next.courses[2].uec.todayBudget,dayOff);
 assert.deepEqual(ratings(next),[...legacy,...scale]);
 assert.equal(next.courses[1].uec.subjectFocus,"auto");
 assert.equal(next.courses[1].uec.directive,undefined);
 assert.equal(next.courses[3].uec.subjectFocus,"P");
 assert.deepEqual(next.courses[2].uec.oral,{index:0,step:1});
 assert.equal(next.courses[3].uec.directive.unit,"P2");
 assert.equal(next.courses[3].uec.directive.task,motion);
 assert.deepEqual(activeQuickCheck(next.courses[3]),{body:motion,options:acceleration});
 assert.equal(next.courses[3].history.at(-1).text,motion+"\n\nQuick check\nA) 1 m/s²\nB) 2 m/s²\nC) 4 m/s²");
 const ask=requestSchema.parse({action:"Ask",answer:"Could you explain this slope?"});
 const context=JSON.parse(prepare({...next,active:3},ask,1797371524250).text);
 assert.equal(context.currentTask,motion);
 assert.equal(context.planning.subjectFocus,"P");
 assert.ok(context.planning.syllabus.length && context.planning.syllabus.every(unit=>unit.id.startsWith("P")));
 assert.ok(next.courses[3].history.some(m=>m.text==="Earlier algebra prompt"));
 assert.ok(!context.recent.some(m=>m.text==="Earlier algebra prompt"));
 assert.match(next.courses[1].history[0].text,/arrow 5 3 5 6/);
 const copied=transfer(next).book.lessons[3];
 assert.equal(copied.draftPhotos,undefined);
 assert.equal(copied.savedPhotoDrafts[0][0].tag,"Earlier algebra");
 assert.equal(next.courses[3].history.at(-1).timerChoice,"dismissed");
 assert.equal(next.courses[3].history.at(-1).atMs,1797371523250);
 assert.equal(next.courses[1].timer.runs[0].targetMinutes,8);
 assert.equal(next.courses[3].uec.coverage.M3.passes,2);
 assert.equal(next.courses[3].uec.coverage.M3.at,1797371523250);
 assert.equal(next.courses[1].timer.runs[0].elapsed,60000);
 assert.equal(next.courses[1].timer.runs[0].ended,1797285258250);
 assert.equal(next.courses[1].exams[0].items[1].photos[0].tag,"Q2 only");
 assert.equal(next.work.length,3+scale.length);assert.equal(next.tools.length,2);
 assert.deepEqual(next.work.map(w=>w.seconds),[421,...scale.map(()=>12),92,480]);
 assert.equal(next.courses[3].timer.runs[0].elapsed,720000);
 assert.equal(next.courses[1].exams[0].items[1].seconds,55);
 assert.equal(receive(next,load("again")),next);
 console.log("Second Android import verified the flexible plan, subject focus and current and legacy ratings");
}else{
 for(const invalid of ["Nope","I"]){
  const bad=load("out");
  bad.book.lessons[3].course.uec.subjectFocus=invalid;
  assert.throws(()=>receive(initial(),bad));
 }
 for(const budget of [{date:"2026-02-30",minutes:140},{...shorterDay,minutes:-1},{...shorterDay,minutes:721}]){
  const bad=load("out");
  bad.book.lessons[3].course.uec.todayBudget=budget;
  assert.throws(()=>receive(initial(),bad));
 }
 // Older iPad transfers have no plan marker. Preserve the identity of the
 // open question so the local answer and its page references are still usable.
 const out=load("out"),prior=out.book.lessons[3];
 const draftKey=practiceKey(receive(initial(),out).courses[3]);
 prior.goal="UEC 私費外国人留学生選抜 · 390/500 · Math 150, Physics 75, Informatics 85, Japanese 80";
 delete prior.course.uec.planVersion;
 delete prior.course.uec.todayBudget;
 Object.assign(prior.course.settings,{target:78,weekday:60,weekend:60});
 const upgraded=receive(initial(),out);
 const migrated=upgraded.courses[3];
 assert.deepEqual([migrated.uec.planVersion,migrated.target,migrated.weekday,migrated.weekend],[2,90,300,300]);
 assert.equal(migrated.goal,program.goal);
 assert.equal(migrated.uec.todayBudget,undefined);
 assert.equal(practiceKey(migrated),draftKey);
 assert.deepEqual(migrated.uec.checked,[0]);
 assert.equal(migrated.uec.coverage.M3.passes,1);
 assert.equal(migrated.uec.directive.unit,"M3");
 const exported=transfer(upgraded).book.lessons[3];
 assert.equal(exported.thoughts,prior.thoughts);
 assert.deepEqual(exported.draftPhotos,prior.draftPhotos);
 assert.deepEqual(exported.pages,prior.pages);
 prior.goal="My own target for entrance interviews";
 Object.assign(prior.course.settings,{weekday:135,weekend:210});
 const personal=receive(initial(),out).courses[3];
 assert.equal(personal.goal,prior.goal);
 assert.deepEqual([personal.weekday,personal.weekend],[135,210]);
 // A retired automatic Japanese assignment remains readable and gradable.
 prior.course.uec.subjectFocus="auto";
 prior.course.uec.directive.unit="J2";
 prior.course.uec.directive.task="理由を説明してください。";
 prior.course.uec.coverage.J1={...prior.course.uec.coverage.M3,evidence:"Justified the inference."};
 const manual=receive(initial(),out).courses[3].uec;
 assert.deepEqual(manual.directive,prior.course.uec.directive);
 assert.deepEqual(manual.coverage.J1,prior.course.uec.coverage.J1);
 const a=receive(initial(),load("out"),true);assert.ok(saveStudy(a,true));
 checkPlan(a);
 assert.deepEqual(activeQuickCheck(a.courses[0]),{body:"2³ = ?",options:["6","8","9"]});
 a.courses[2].uec.todayBudget=dayOff;
 const adaptive=a.courses[3];
 assert.equal(a.courses[1].uec.subjectFocus,"auto");
 assert.equal(adaptive.uec.subjectFocus,"M");
 assert.deepEqual(ratings(a),legacy);
 assert.equal(adaptive.uec.directive.unit,"M3");
 assert.equal(adaptive.uec.coverage.M3.at,1797285123250);
 for(const [i,confidence] of scale.entries()){
  const at=1797285150000+i*15000;
  const answer=requestSchema.parse({action:"Check my work",answer:"x cannot be zero",confidence});
  assess(a,adaptive,[{name:"Domain",result:"independent",dimensions:["meaning"],evidence:answer.answer}],
    at,answer.confidence,{start:at-12000,review:false,targets:[],help:false,method:"Check"});
 }
 recordUnits(adaptive.uec,[{unit:"M3",result:"independent",evidence:"Changed graph, preserved hole"}],false,1797371523250);
 const active=a.active;
 a.active=3;
 const request=requestSchema.parse({action:"Continue",subjectFocus:"P"});
 const reply={timerMinutes:7,choices:acceleration,directive:{unit:"P2",reason:"Apply slope in motion",minutes:12,task:motion}};
 applyReply(a,request,[],JSON.stringify(reply),1797371523000,1797371523250);
 assert.equal(adaptive.uec.subjectFocus,"P");
 a.active=active;
 const c=a.courses[a.active],exam=c.exams[0];
 assert.deepEqual(a.courses[2].uec.oral,{index:0,step:1});
 assert.equal(c.uec.index,14);c.uec.checked.push(14);assert.equal(c.deadline,"2027-02-14");assert.equal(c.files[0].images.length,2);
 assert.equal(c.timer.runs[0].marks[0].label,"Q1 · 力");
 assert.equal(c.history[0].photos[0].data,"/9j/");
 assert.equal(c.history[0].origin,"coach");
 assert.equal(c.history[0].atMs,1797285123250);
 assert.equal(c.history[0].timerChoice,"started");
 assert.deepEqual(c.history[0].studyTopics,["Impulse"]);
 assert.equal(exam.items[0].photos[0].tag,"Q1 diagram");
 exam.items[1].photos=[{tag:"Q2 only",data:"/9j/"}];
 changeTimer(c,{mode:"mark",label:"Q2 · proof"},1797285163250,"");
 changeTimer(c,{mode:"pause"},1797285178250,"");
 assert.equal(left(exam,1797285223250),1700);
 assert.equal(exam.items[1].answer,"partial");exam.items[1].answer="done";
 exam.items[1].photo="data:image/jpeg;base64,AQID";move(exam,0,1797285223250);
 a.work.push({at:1797285223250,seconds:92,subject:c.id,review:false});
 assert.ok(saveStudy(a));
 assert.throws(()=>receive(a,load("out")));
 assert.throws(()=>receive(a,{format:"Coach/1"}));
 fs.writeFileSync(d+"/back.json",JSON.stringify(transfer(readStudy(),true)));
}
