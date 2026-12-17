import { figureRules } from "./figure-rules.ts";
import {pageRefs,imageRules} from "./photos.ts";
import {timerContext,timingRules} from "./stopwatch.ts";
import { z } from "zod";
import { assess, key, type Ledger, type Course } from "./engine.ts";
import { program } from "./uec.ts";
import type { RequestData } from "./coach.ts";

const name = (i:number) => "Oral "+(i+1)+" · "+program.oral[i]!.subject;
const skill = (db:Ledger,i:number) => db.skills[key(name(i))];
export const attempted = (db:Ledger,i:number) => !!skill(db,i)?.attempts.length;
export function oralDue(db:Ledger, now:number) {
 return program.oral.map((_,i)=>({i,s:skill(db,i)}))
  .filter(({s})=>s?.due!==undefined && s.due<=now)
  .sort((a,b)=> Number(a.s!.attempts.at(-1)?.result==="independent")-Number(b.s!.attempts.at(-1)?.result==="independent") || a.s!.due!-b.s!.due!)
  .map(x=>x.i);
}

export function startOral(db:Ledger, requested:unknown, now:number) {
 const c=db.courses[db.active]!,u=c.uec,exam=c.exams.at(-1);
 if(!u?.checked.includes(0)) throw Error("Submit the UEC diagnostic first.");
 if(c.quiet || u.oral || (exam && exam.percent===undefined)) throw Error("Finish your current independent task first.");
 const i=z.number().int().min(0).max(program.oral.length-1).parse(requested);
 const t=program.oral[i]!,review=attempted(db,i);
 u.oral={index:i,step:0};
 c.quiet=true;
 c.exercise={start:now,review,help:false,targets:[],method:"Oral "+(i+1)};
 c.history.push({speaker:"Coach",origin:"prompt",activity:"Oral exam",studyTopics:[name(i)],atMs:now,text:t.question+(review?"\n\n再挑戦 · "+t.retry:"")});
}
export function stopOral(c:Course,now=Date.now()) {
 if(!c.uec?.oral) throw Error("No oral round is active.");
 delete c.uec.oral;
 delete c.exercise;
 c.quiet=false;
 c.history.push({speaker:"Coach",origin:"system",activity:"Oral exam",atMs:now,text:"Stopped without grading. Your submitted work remains in Previous exchanges. Open the calendar for the written prompt."});
}

export function oralInput(c:Course,r:RequestData,now=Date.now()) {
 const {step,index}=c.uec!.oral!;
 if(r.action!=="Check my work") throw Error("Answer or end the whiteboard exam first.");
 if(!r.answer.trim()&&!r.photo&&!r.photos?.length) throw Error("Explain your steps in Japanese or attach your board. Enter ? if stuck.");
 const t=program.oral[index]!;
 const images:string[]=[];
 const recent=c.history.slice(-(2*step+1)).map(({speaker,text,photo,photos})=>({
  speaker:speaker==="Coach"?"Examiner":"Student",text,image:photo?images.push(photo):undefined,pages:pageRefs(photos,images)
 }));
 const review=!!c.exercise?.review;
 const text=JSON.stringify({step,subject:t.subject,question:review?t.question+"\n再挑戦 · "+t.retry:t.question,
  review,why:t.why,change:t.change,key:t.key,recent,answer:r.answer,image:r.photo?images.push(r.photo):undefined,pages:pageRefs(r.photos,images),stopwatch:timerContext(c,now)});
 return {text,images,ids:[] as string[],system:program.examiner+imageRules+(step===2?figureRules("message"):"")+(c.timer?timingRules:"")};
}

const feedback=z.object({message:z.string().trim().max(12000),scores:z.array(z.number().int().min(0).max(2)).length(5).optional()});
const labels=["Concept","Method","Accuracy","Transfer","Japanese clarity"];
export function acceptOral(db:Ledger,r:RequestData,data:unknown,at:number,now=at) {
 const c=db.courses[db.active]!,u=c.uec!,round=u.oral!;
 const reply=feedback.parse(data);
 let message=reply.message;
 const task=program.oral[round.index]!;
 if(round.step<2){
  if(!message||message==="SILENT")message=round.step===0?task.why:task.change;
  round.step++;
 } else {
  if(!reply.scores||!message||message==="SILENT")throw Error("Incomplete oral grade.");
  const core=reply.scores.slice(0,4);
  const marks=reply.scores.map((n,i)=>labels[i]+" "+n+"/2").join(" · ");
  message=marks+"\n\n"+message;
  const result=core.includes(0)?"miss":core.includes(1)?"assisted":"independent";
  assess(db,c,[{name:name(round.index),result,dimensions:["meaning","execution","transfer"],evidence:message}],at,r.confidence);
  const s=skill(db,round.index);
  if(s)s.minutes=8;
  delete u.oral;
  delete c.exercise;
  c.quiet=false;
 }
 c.history.push(
  {speaker:"You",origin:"learner",activity:"Oral check",atMs:at,text:r.answer,photo:r.photo,photos:r.photos},
  {speaker:"Coach",origin:!reply.message||reply.message==="SILENT"?"prompt":"coach",activity:u.oral?"Oral follow-up":"Oral grade",
   atMs:now,studyTopics:[name(round.index)],text:message}
 );
}
