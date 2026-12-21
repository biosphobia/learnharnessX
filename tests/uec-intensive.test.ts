import test from "node:test";
import assert from "node:assert/strict";
import {DAY, initial} from "../src/core/android-study/engine.ts";
import {applyReply,prepare,requestSchema} from "../src/core/android-study/coach.ts";
import {dueUnits,pace,recordUnits,routeContext,setBudgetToday} from "../src/core/android-study/adaptive.ts";
import {launch,program,progress,upgradeUEC} from "../src/core/android-study/uec.ts";
import {practiceKey} from "../src/store/practice-draft.ts";

const now=Date.parse("2026-12-21T10:00:00+09:00");
function setup(){
 const db=initial();
 launch(db,undefined,now,"uec");
 const c=db.courses[db.active]!,u=c.uec!;
 return {db,c,u};
}
const task=(unit:string)=>({unit,reason:"Test assumptions.",minutes:15,task:"Explain the conditions."});
const answer=requestSchema.parse({action:"Check my work",answer:"The force is zero since velocity is constant."});

test("An existing UEC lesson adopts 450 once, without replacing the learner's evidence or open draft",()=>{
 const {db,c,u}=setup();
 c.goal="UEC 私費外国人留学生選抜 · 390/500 · Math 150, Physics 75, Informatics 85, Japanese 80";
 c.target=78;c.weekday=60;c.weekend=60;
 delete u.planVersion;
 u.checked=[0,10,59];u.seen=[10];u.subjectFocus="P";u.directive=task("P3");
 u.coverage={P3:{at:now-DAY,passes:1,result:"independent",evidence:"Derived the balanced forces."}};
 c.history.push({speaker:"Coach",text:u.directive.task,atMs:now-DAY});
 db.work.push({at:now-DAY,subject:c.id,review:false,seconds:560});
 const before=structuredClone(c),key=practiceKey(c);
 upgradeUEC(c);
 assert.deepEqual(c,{...before,goal:program.goal,target:90,weekday:300,weekend:300,uec:{...before.uec,planVersion:2}});
 assert.equal(practiceKey(c),key);
 assert.equal(db.work.length,1);
 c.weekday=c.weekend=60;
 upgradeUEC(c);
 assert.equal(c.weekend,60);
 assert.equal(pace(db,now).loggedMinutes,0);
});

test("Flexible study days charge only elapsed UEC time and keep automatic work inside the 150-hour estimate",()=>{
 const {db,c}=setup();
 const p=pace(db,now);
 assert.equal(p.days,66);
 assert.equal(p.remainingMinutes,9000);
 assert.equal(p.reserved,480);
 assert.equal(p.capacity,5964);
 assert.deepEqual(p.blocks,{M:180,P:100,I:20});
 assert.equal(Object.values(p.targets).reduce((a,b)=>a+b,0),450);
 db.work.push({subject:c.id,at:now,seconds:7200,review:false},{subject:"other",at:now,seconds:3600,review:true});
 c.timer={runs:[{id:"d0966bf2-7cea-4470-9da7-0383dc8e901b",started:now-9000000,elapsed:7500000,marks:[],since:now-300000}]};
 setBudgetToday(c,155,now);
 const current=pace(db,now);
 assert.equal(current.usedToday,130);
 assert.equal(current.minutesToday,25);
 assert.equal(current.remainingMinutes,8870);
 assert.equal(current.studyDays,1);
 c.timer.runs[0]!.elapsed=7800000;
 delete c.timer.runs[0]!.since;
 setBudgetToday(c,0,now);
 assert.equal(pace(db,now).minutesToday,0);
 const later=pace(db,now+6*DAY);
 assert.equal(later.plannedToday,300);
 assert.equal(later.remainingMinutes,8870);
 assert.equal(later.loggedMinutes,130);
 assert.equal(later.studyDays,1);
 assert.throws(()=>setBudgetToday(c,721,now));
 assert.throws(()=>setBudgetToday(c,-1,now));
 assert.throws(()=>setBudgetToday(db.courses[0]!,30,now));
 for(const date of ["bad","2026-12-40"])assert.equal(progress.safeParse({...c.uec,todayBudget:{minutes:75,date}}).success,false);
 const end=pace(db,Date.parse("2027-02-24T10:00:00+09:00"));
 assert.equal(end.capacity,0);
 assert.equal(end.reserved,0);
 assert.equal(pace(db,Date.parse("2027-02-25T00:00:00+09:00")).minutesToday,0);
});

test("Mixed assignments reject Japanese study. Legacy tasks and an explicit lesson remain available",()=>{
 const {db,c,u}=setup();
 u.checked=[0];c.quiet=false;u.subjectFocus="auto";
 const mixed=prepare(db,answer,now);
 assert.match(mixed.system,/450\/500/);
 assert.match(mixed.system,/unseen/);
 assert.match(mixed.system,/Japanese/);
 const ctx=JSON.parse(mixed.text);
 assert.deepEqual(ctx.course.bySubject.map((x:{prefix:string})=>x.prefix),["M","P","I"]);
 assert.equal(ctx.planning.syllabus.length,74);
 applyReply(db,answer,[],JSON.stringify({message:"Well justified.",directive:task("J1")}),now,now);
 assert.equal(u.directive,undefined);
 u.directive=task("J1");delete u.subjectFocus;
 assert.equal(progress.safeParse(u).success,true);
 applyReply(db,answer,[],JSON.stringify({message:"Good.",directive:task("J2")}),now,now);
 assert.equal(u.directive.unit,"J1");
 const select=requestSchema.parse({action:"Continue",subjectFocus:"J"});
 const manual=prepare(db,select,now);
 assert.equal(JSON.parse(manual.text).planning.syllabus.length,5);
 applyReply(db,select,[],JSON.stringify({directive:task("J3")}),now,now);
 assert.equal(u.directive.unit,"J3");
 assert.equal(u.subjectFocus,"J");
 const mock=prepare(db,requestSchema.parse({action:"Mock"}),now);
 assert.match(mock.system,/Japanese \(explicitly chosen\)/);
});

test("Coach receives delayed cold retests and unmet prerequisites after a gap, with no inferred mastery",()=>{
 const {db,u}=setup();
 const evidence=(unit:string,result:string)=>({unit,result,evidence:"Identified the relevant definition"});
 recordUnits(u,[evidence("M1","independent"),evidence("M3","miss"),evidence("M6","assisted")],false,now);
 assert.deepEqual(dueUnits(u,"M",now+1799999),[]);
 assert.deepEqual(dueUnits(u,"M",now+1800000).map(x=>x.id),["M3"]);
 assert.deepEqual(dueUnits(u,"M",now+4*3600000).map(x=>x.id),["M3","M6"]);
 const plan=routeContext(db,now+DAY,true);
 assert.ok(plan.dueForRetrieval.some(x=>x.id==="M1"&&x.task.includes("justify")));
 assert.ok(plan.upcomingBlockers.includes("M3"));
 assert.ok(!plan.upcomingBlockers.includes("M5"));
 assert.deepEqual(dueUnits(u,"P",now+DAY),[]);
 recordUnits(u,[evidence("M1","independent")],false,now+DAY);
 assert.equal(u.coverage?.M1?.passes,2);
 assert.ok(!dueUnits(u,"M",now+4*DAY-1).some(x=>x.id==="M1"));
 assert.ok(dueUnits(u,"M",now+4*DAY).some(x=>x.id==="M1"));
 assert.equal(u.coverage?.M3?.passes,0);
});
