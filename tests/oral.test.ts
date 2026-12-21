import {test} from "node:test";
import assert from "node:assert/strict";
import {initial,plan,DAY,key} from "../src/core/android-study/engine.ts";
import {launch,program,reveal} from "../src/core/android-study/uec.ts";
import {startOral,stopOral,oralDue} from "../src/core/android-study/oral.ts";
import {prepare,applyReply,requestSchema} from "../src/core/android-study/coach.ts";
import {effortFor} from "../src/core/android-study/effort.ts";
import {transfer,receive} from "../src/server/study-transfer.ts";

const now=Date.UTC(2026,11,16);
const wire=(value:unknown)=>JSON.parse(JSON.stringify(value));
const req=requestSchema.parse({action:"Check my work",answer:"等しい大きさに分けます。",photo:"data:image/jpeg;base64,AQID"});
function start(){
 const db=initial();
 launch(db,undefined,now,"uec");
 const c=db.courses[db.active]!;
 assert.throws(()=>startOral(db,0,now));
 c.quiet=false;
 c.uec!.checked=[0];
 launch(db,14,now,"uec");
 startOral(db,0,now);
 return {db,c};
}
test("71 whiteboard rounds include three fields of study and distinct delayed variants",()=>{
 assert.equal(program.oral.length,71);
 assert.deepEqual(new Set(program.oral.map(t=>t.subject)),new Set(["Math","Physics","Informatics"]));
 assert.equal(new Set(program.oral.map(t=>t.question)).size,71);
 for(const t of program.oral){
  for(const text of [t.question,t.why,t.change,t.retry])assert.match(text,/[ぁ-ん]/);
  assert.notEqual(t.question,t.retry);assert(t.key.length>35);
 }
});
test("one oral assessment survives mid-defense handoff without written credit",()=>{
 const {db,c}=start();
 assert.equal(c.quiet,true);
 assert.throws(()=>startOral(db,0,now));
 assert.throws(()=>launch(db,1,now,"uec"));
 assert.throws(()=>reveal(c));
 assert.throws(()=>prepare(db,{...req,action:"Hint"},now));
 assert.throws(()=>prepare(db,{...req,action:"Mock"},now));
 assert.throws(()=>prepare(db,{...req,answer:"",photo:undefined},now));
 assert.equal(effortFor(c,req),"high");
 assert.equal(JSON.parse(prepare(db,req,now).text).recent.length,1);
 applyReply(db,req,[],JSON.stringify({message:"",scores:[2,2,2,2,2]}),now,now);
 assert.equal(c.history.at(-1)?.text,program.oral[0]!.why);
 assert.equal(db.work.length,0);
 const packet=wire(transfer(db));
 const bad=structuredClone(packet);
 bad.book.lessons[1].course.uec.oral.step=3;
 assert.throws(()=>receive(initial(),bad));
 const next=receive(initial(),packet);
 const current=next.courses[next.active]!;
 assert.equal(current.uec!.oral!.step,1);
 assert.equal(prepare(next,req,now).images.length,2);
 applyReply(next,req,[],JSON.stringify({message:"条件が変わったら？"}),now,now);
 assert.equal(effortFor(current,req),"xhigh");
 assert.equal(JSON.parse(prepare(next,req,now).text).recent.length,5);
 assert.throws(()=>applyReply(next,req,[],JSON.stringify({message:"?",scores:[2,2,2,2,3]}),now,now));
 assert.equal(current.uec!.oral!.step,2);
 assert.equal(next.work.length,0);
 const end=now+480000;
 applyReply(next,req,[],JSON.stringify({message:"Evidence",scores:[2,2,2,2,0]}),end,end);
 assert.deepEqual(wire(current.uec),{index:14,checked:[0],seen:[],planVersion:2});
 assert.equal(next.work[0]?.seconds,480);
 assert.equal(current.quiet,false);
 const s=next.skills[key("Oral 1 · Math")]!;
 assert.equal(s.attempts[0]?.result,"independent");
 assert.deepEqual(oralDue(next,end+DAY),[0]);
 assert.deepEqual(plan(next,end+DAY).due,[]);
 startOral(next,0,end+DAY);
 assert(current.history.at(-1)!.text.includes(program.oral[0]!.retry));
 stopOral(current);
 assert.equal(next.work.length,1);
 assert.equal(current.uec?.oral,undefined);
});
test("weak change of assumptions overrides correct calculation and queues repair",()=>{
 const {db,c}=start();
 for(let i=0;i<3;i++)applyReply(db,req,[],JSON.stringify({message:"理由",scores:[2,2,2,0,2]}),now,now);
 assert.equal(db.skills[key("Oral 1 · Math")]!.attempts[0]?.result,"miss");
 assert.deepEqual(oralDue(db,now+1800000),[0]);
 assert.equal(c.uec?.checked.includes(14),false);
});
test("phone round on iPad notebook preserves old scratch work, opens blank sheet",()=>{
 const {db,c}=start();
 stopOral(c);
 const file=wire(transfer(db));
 const l=file.book.lessons[1];
 l.pages[0].ink="AQID";
 l.thoughts="draft";
 const n=receive(initial(),file);
 startOral(n,1,now);
 const after=transfer(n).book.lessons[1]!;
 assert.equal(after.pages[0]!.ink,"AQID");
 assert.equal(after.pages[1]!.typed,"draft");
 assert.equal(after.thoughts,"");
 assert.equal(after.pages[after.page]!.ink,"");
});
