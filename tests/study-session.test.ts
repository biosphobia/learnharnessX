import {test} from "node:test";
import assert from "node:assert/strict";
import {initial,grade} from "../src/core/android-study/engine.ts";
import {requestSchema,applyReply,prepare} from "../src/core/android-study/coach.ts";
import {changeTimer,timerContext,duration,timerSchema} from "../src/core/android-study/stopwatch.ts";
import {launch} from "../src/core/android-study/uec.ts";
import {startOral} from "../src/core/android-study/oral.ts";
import {transfer,receive} from "../src/server/study-transfer.ts";
const now=Date.parse("2026-12-17T12:00:00+09:00");
const wire=(data:unknown)=>JSON.parse(JSON.stringify(data));
const id="7300be4f-eabc-4e9a-b2e1-ce215e389749";
const photos=Array.from({length:8},(_,i)=>({data:Buffer.from([255,216,i,32]).toString("base64"),tag:i===7?"図 8":"Q"+(i+1)}));
const req=requestSchema.parse({action:"Check my work",photos});

test("8 ordered, tagged diagnostic pages reach Coach as images without base64 in instructions",()=>{
 const db=initial();
 launch(db,undefined,now,"uec");
 const c=db.courses[db.active]!;
 const p=prepare(db,req,now);
 assert.equal(p.images.length,8);
 for(const [i,page] of photos.entries()){
  assert.deepEqual(JSON.parse(p.text).pages[i],{image:i+1,tag:page.tag});
  assert.equal(p.images[i],"data:image/jpeg;base64,"+page.data);
  assert(!p.text.includes(page.data));
 }
 applyReply(db,req,[],JSON.stringify({message:"Slope?",unitChecks:[{unit:"M1",result:"independent",evidence:"fraction reasoning"}]}),now,now);
 assert.equal(c.uec!.coverage!.M1?.passes,1);
 assert.deepEqual(c.history.at(-2)?.photos,photos);
 const back=receive(initial(),wire(transfer(db)));
 assert.deepEqual(back.courses[back.active]!.history.at(-2)?.photos,photos);
 const next=prepare(back,requestSchema.parse({action:"Continue"}),now);
 assert.equal(next.images.length,0);
 assert(!next.text.includes(photos[0]!.data));
});
test("Oversized tags, invalid image data and ninth page rejected",()=>{
 for(const invalid of [[...photos,photos[0]],[{tag:"a".repeat(61),data:"AQID"}],[{tag:"",data:"<html>"}],[{tag:"",data:"A".repeat(1000004)}]]){
  assert.throws(()=>requestSchema.parse({...req,photos:invalid}));
 }
});
test("Oral follow-ups preserve the order, question labels and prior page references",()=>{
 const db=initial();
 launch(db,undefined,now,"uec");
 const c=db.courses[db.active]!;
 c.quiet=false;c.uec!.checked=[0];
 startOral(db,0,now);
 applyReply(db,req,[],JSON.stringify({message:"どうして？"}),now,now);
 const p=prepare(db,{...req,photos:photos.slice(1,3)},now);
 assert.equal(p.images.length,10);
 assert.deepEqual(JSON.parse(p.text).recent[1].pages[7],{image:8,tag:"図 8"});
 assert.deepEqual(JSON.parse(p.text).pages[0],{image:9,tag:"Q2"});
});
test("Mock grading accepts photo-only answers and never sends image bytes in text",()=>{
 const db=initial(),c=db.courses[0]!;
 c.goal="Exam";
 c.exams=[{title:"Test",items:[{question:"slope?",marks:5,rubric:"...",answer:"",photos,seconds:3}],minutes:5,start:now,end:now+3000,touched:now,index:0}];
 const p=prepare(db,requestSchema.parse({action:"Mark"}),now+3100);
 assert.equal(p.images.length,8);
 assert.equal(JSON.parse(p.text).items[0].pages.length,8);
 assert(!p.text.includes(photos[2]!.data));
 grade(c.exams[0]!,[{number:1,score:4,category:"Calculation",feedback:"Check signs."}]);
 assert.equal(c.exams[0]!.percent,80);
});
test("Optional timer excludes pauses, keeps splits on transfer and never doubles study credit",()=>{
 const db=initial(),c=db.courses[0]!;
 c.goal="Limits";
 assert.equal(timerContext(c,now),undefined);
 changeTimer(c,{mode:"start"},now,id);
 changeTimer(c,{mode:"mark"},now+10000,id);
 changeTimer(c,{mode:"pause"},now+15000,id);
 assert.throws(()=>changeTimer(c,{mode:"mark"},now+16000,id));
 const next=receive(initial(),wire(transfer(db)));
 const course=next.courses[0]!;
 changeTimer(course,{mode:"resume"},now+65000,id);
 changeTimer(course,{mode:"mark",label:"Q2 · 式"},now+77000,id);
 changeTimer(course,{mode:"finish"},now+85000,id);
 assert.equal(next.work.length,0);
 assert.equal(duration(course.timer!.runs[0]!,now+100000),35000);
 const p=prepare(next,req,now+100000);
 const t=JSON.parse(p.text).stopwatch;
 assert.equal(t.totalSeconds,35);
 assert.deepEqual(t.recent[0].marks.map((m:{label:string;secondsSincePrevious:number})=>[m.label,m.secondsSincePrevious]),[["Q1",10],["Q2 · 式",17]]);
 const invalid=wire(course.timer);
 invalid.runs[0].marks[0].elapsed=36000;
 assert(!timerSchema.safeParse(invalid).success);
});
