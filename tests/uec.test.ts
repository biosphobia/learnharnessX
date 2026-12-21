import test from "node:test";
import assert from "node:assert/strict";
import {initial} from "../src/core/android-study/engine.ts";
import {launch,program,reveal} from "../src/core/android-study/uec.ts";
import {prepare,applyReply,requestSchema} from "../src/core/android-study/coach.ts";
import {transfer,receive} from "../src/server/study-transfer.ts";
const now=Date.UTC(2026,11,16);
test("UEC calendar runs continuously up to the day before the exam",()=>{
 assert.equal(program.rows.length,71);
 for(const [i,r] of program.rows.entries()){
 assert.equal(Date.parse(r.date),now+86400000*i);
 for(const field of Object.values(r))assert(field.trim().length);
 }
 assert.equal(program.rows[65]!.date,"2027-02-19");
 assert.equal(program.rows[70]!.date,"2027-02-24");
});
test("UEC assessment, diagnosis, no answer leakage, transfer and recovery",()=>{
 const db=initial();
 db.courses[0]!.goal="My original";
 const original=structuredClone(db.courses[0]);
 launch(db,undefined,now,"course");
 const c=db.courses[1]!;
 assert.equal(c.deadline,"2027-02-25");
 assert.equal(c.target,90);assert.equal(c.weekday,300);
 assert.deepEqual(db.courses[0],original);
 assert.throws(()=>launch(db,1,now,"no"));
 assert.throws(()=>reveal(c));
 assert.equal(c.quiet,true);
 const req=requestSchema.parse({action:"Check my work",answer:"1. 1/12 from common denominator 12. 2–8 ?"});
 const input=prepare(db,req,now);
 assert(input.system.includes("Diagnose now"));
 assert(!input.system.includes(program.rows[0]!.solution));
 assert(input.text.includes("3/4"));
 applyReply(db,req,[],JSON.stringify({message:"Which factors give −5?",checks:[{name:"Fractions",result:"independent",dimensions:["execution"],evidence:"common denominator"}],topics:[{name:"Limits",needs:["Factorization"],weight:5,minutes:25}]}),now+120000,now+122000);
 assert.equal(c.quiet,false);assert.deepEqual(c.uec!.checked,[0]);
 assert.equal(db.work[0]!.seconds,120);
 assert(db.skills["skill:fractions"]!.due);
 reveal(c);
 launch(db,14,now+123000,"no");
 assert.equal(db.courses.length,2);
 assert(c.history.at(-1)!.text.includes("4h")===false);
 const next=receive(initial(),JSON.parse(JSON.stringify(transfer(db))));
 assert.deepEqual(next.courses[1]!.uec,{checked:[0],index:14,seen:[0],planVersion:2});
 assert.equal(next.courses[1]!.deadline,"2027-02-25");
 assert.throws(()=>launch(db,71,now,"no"));
 const bad=JSON.parse(JSON.stringify(transfer(db)));bad.book.lessons[1].course.uec.index=77;
 assert.throws(()=>receive(initial(),bad));
});
test("international route includes Japanese practice and keeps previous work separate",()=>{
 const db=initial();
 launch(db,undefined,now,"course");
 const c=db.courses[1]!;
 assert.match(c.goal,/Informatics 90, Japanese 90/);
 assert.doesNotMatch(c.history[0]!.text,/筆者/);
 assert.doesNotMatch(JSON.stringify(program.rows),/English|17:50/);
 assert.equal(program.rows.filter(x=>x.partner.startsWith("日本語 ·")).length,8);
 for(const i of [59,67]){
  assert.match(program.rows[i]!.question,/小論文/);
  assert.match(program.rows[i]!.partner,/75/);
 }
 c.goal="UEC 前期 · 380+/500 · Math, Physics, Informatics, English";
 c.target=76;
 c.uec={index:59,checked:[0,14,59],seen:[14,59]};
 c.history.push({speaker:"You",text:"old work"});
 const next=receive(initial(),JSON.parse(JSON.stringify(transfer(db))));
 const migrated=next.courses[1]!;
 assert.equal(migrated.goal,program.goal);
 assert.equal(migrated.target,90);
 assert.deepEqual(migrated.uec,{index:59,checked:[0,14],seen:[14],planVersion:2});
 assert(migrated.history.some(m=>m.text==="old work"));
 assert.match(migrated.history.at(-1)!.text,/小論文/);
});
