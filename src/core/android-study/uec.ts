import {current as activeTimer} from "./stopwatch.ts";
import {directive,coverage,sealed,subjectFocus,effectiveSubject,permits,subjects,type SubjectFocus} from "./adaptive.ts";
import {course,type Ledger,type Course} from "./engine.ts";
import data from "./uec.json" with {type:"json"};
import {z} from "zod";
export const program=data;
const index=z.number().int().min(0).max(data.rows.length-1);
export const progress=z.object({
 planVersion:z.number().int().min(1).max(2).optional(),
 todayBudget:z.object({date:z.iso.date(),minutes:z.number().int().min(0).max(720)}).optional(),
 index,subjectFocus:subjectFocus.optional(),directive:directive.optional(),coverage:coverage.optional(),checked:z.array(index).max(71),seen:z.array(index).max(71),
 oral:z.object({index,step:z.number().int().min(0).max(2)}).optional()
}).refine(u=>(!u.oral&&!u.directive)||u.checked.includes(0))
  .refine(u=>!u.subjectFocus || !u.directive || permits(u.subjectFocus,u.directive.unit));
export type UECProgress=z.infer<typeof progress>;
export const challenge=(i:number,subject?:SubjectFocus)=>{
 const row=data.rows[i]!;
 return [`UEC · ${row.date} · ${row.title}`,row.question,subject!=="J"&&row.partner.startsWith("日本語 ·")?"":row.partner,i===0?"Submit numbered steps with Check my work for Coach’s diagnosis. A photo is fine.":"Write your reasoning. Ask Coach for a first explanation if needed."].filter(Boolean).join("\n\n");
};
export function launch(db:Ledger,requested:unknown,at:number,id:string){
 const current=db.courses[db.active]!;
 const existing=db.courses.findIndex(c=>c.uec);
 const c=existing<0?course(id,data.goal):db.courses[existing]!;
 for(const item of [current,c]){
 const exam=item.exams.at(-1);
 if(exam&&exam.percent===undefined)throw Error("Finish the current exam first.");
 }
 if(existing<0){
 c.deadline="2027-02-25";c.target=90;c.weekday=300;c.weekend=300;
 c.uec={index:0,checked:[],seen:[],planVersion:2};
 db.active=db.courses.push(c)-1;
 }else{
 db.active=existing;
 if(requested===undefined)return;
 }
 if(c.uec?.oral)throw Error("End the whiteboard exam before changing lessons.");
 if(c.quiet&&c.uec?.checked.includes(0))throw Error("Finish your independent attempt first.");
 const i=existing<0?0:index.parse(requested);
 const u=c.uec!;
 if(i!==0&&!u.checked.includes(0))throw Error("Submit the starting assessment first.");
 if(sealed(i,at))throw Error("This paper is reserved for "+program.rows[i]!.date+".");
 if(existing>=0&&i===u.index&&!u.directive)return;
 // An older notebook may only have the active directive to identify its subject.
 if(u.directive && !u.subjectFocus)u.subjectFocus=effectiveSubject(u);
 delete u.directive;
 u.index=i;
 c.quiet=i===0&&!u.checked.includes(0);
 c.exercise={start:at,help:u.seen.includes(i),review:false,targets:[],method:"UEC "+(i+1)};
 c.history.push({speaker:"Coach",text:challenge(i,effectiveSubject(u)),origin:"prompt",atMs:at,
  activity:i===0?"UEC assessment":"UEC practice",studyTopics:[data.rows[i]!.title],
  timerMinutes:i===0&&c.quiet&&!activeTimer(c.timer)?25:undefined});
}
export function reveal(c:Course){
 const u=c.uec;
 if(!u||u.directive||u.oral||!u.checked.includes(u.index))throw Error("Check your attempt first.");
 if(!u.seen.includes(u.index))u.seen.push(u.index);
 if(c.exercise)c.exercise.help=true;
}
const subjectNotes = {
 M: "UEC mathematics covers all of 数学Ⅰ・Ⅱ・Ⅲ・A, B 数列 only, C ベクトル and 平面上の曲線と複素数平面 only. Build a path from secant slopes to limits and calculus where needed. Include proof, graphs and unfamiliar combinations. Do not teach B statistical inference.",
 P: "Cover 物理基礎 and 物理. Build from the physical setup and a prediction to a diagram, equation, units and limiting cases. Support a needed algebra step inside the problem.",
 I: "Cover 情報Ⅰ. Practise algorithms with short traces and boundary cases, explain data and assumptions, and test variants that need reasoning.",
 J: "Use original Japanese texts for reading comprehension and 小論文. Ask for textual evidence before opinions. Check thesis, evidence, reasoning, counterargument, structure, register and particles. Request a rewrite of one costly issue before showing a model.",
};
const decisionRules = "Use the evidence, remaining time, prerequisites and due work to choose one small next step. Repair the first blocking misconception before advancing. Challenge confident mistakes with a prediction. For a novice, work one simpler example and have the learner finish a changed case. Skip routine drill after transfer, then retest after a delay. Keep earlier skills alive inside the current subject. Skip unsupported assumptions about mastery. Never leak reserved tasks. Keep Feb 24 light. If time is up, leave a brief optional task for the next sitting.";

export function guidance(c:Course, action:string, subject?:SubjectFocus){
 const u=c.uec;
 if(!u)return "";
 const focus=subject??effectiveSubject(u);
 const choosing=action==="Continue", checking=action==="Check my work", asking=action==="Ask";
 const diagnostic=!u.checked.includes(0);
 const reference=!choosing&&!u.directive&&u.index!==0;
 const parts=[
  data.intensive,
  "Use the current plan and remaining time over old calendar instructions. Treat dueForRetrieval as candidates for a short cold test. Choose by demonstrated errors and prerequisite value. A delayed pass alone does not establish the ability to solve a novel exam problem. If time today is zero, offer a stopping point and make the next task optional for the next sitting.",
  diagnostic || focus==="auto" ? data.coach :
   "UEC 電気通信大学 私費外国人留学生選抜 · 25 February 2027. "+subjectNotes[focus]+
   " Use plain English coaching, Japanese exam wording and short, logically justified Japanese exam answers. Separate language from conceptual errors. Check your solution first. Use blank lines between questions and show one equation per line. Respect deferred questions. Treat uncertain handwriting as a reason to clarify. Do not invent scores, source text or official rubrics.",
 ];
 if(diagnostic)parts.push("Initial assessment. Diagnose now on Check. Assess only submitted work from the seven probes. Leave skipped questions untested. Ignore the Japanese language item on an older assessment unless explicitly requested.");
 else if(reference)parts.push("This is an explicitly selected practice reference. Check submitted parts of this reference before returning to the selected subject. Do not assign its paired subject unless requested.\n"+challenge(u.index,focus));
 else if(!choosing)parts.push("The diagnostic is complete. Use the current task and most recent unresolved step. Do not restart the assessment.");
 if(focus==="auto")parts.push("Only M, P and I units are eligible for new work in Mixed. Use a short cold test of Information I outside routine coding. Never initiate a Japanese language lesson.");
 if(focus==="J")parts.push("The learner explicitly selected Japanese language practice.");
 if(focus!=="auto")parts.push(
  "Subject focus: "+subjects[focus]+". Keep the lesson in this subject even if the question mentions another field. A brief analogy is fine, then return to the same problem. Never rotate subjects, start another subject’s review or let past messages, files or deadlines change the subject. Only the subject picker changes it. Every new directive must use a "+focus+" unit from planning.syllabus."
 );
 if(choosing||checking||asking){
  const example=(focus==="auto"?"M":focus)+"1";
  const schema='"directive":{"unit":"'+example+'","reason":"Why now, based on evidence or a specific gap","minutes":12,"task":"A self-contained step ending in one precise request"}';
  if(choosing){
   parts.push(focus==="auto"?data.adaptive:'Return only {'+schema+'}. Use an existing unit in the chosen subject. Do not grade or rerun the diagnostic.');
  } else if(checking){
   parts.push(data.unitCheck.replace(" Omit directive.","").replace('"M1"','"'+example+'"'),
    'In the SAME JSON object include '+schema+'. Keep message for feedback and the explanation only. Put the next problem or correction only in directive.task. It will appear immediately below your feedback. Do not tell the learner to press Continue, choose another task or select a menu. Assess only submitted reasoning. Never give credit for your proposed next step.');
  } else {
   parts.push('Answer the question directly, then reconnect to the unresolved step. Do not grade, replace the task or interrupt it for a related example. Only when the learner explicitly asks to change topic or move on, include "redirect":true and '+schema+' alongside message. Put the requested task only in directive.task.');
  }
  if(choosing||checking)parts.push(decisionRules);
  parts.push("A directive requires a positive whole number of minutes up to 60 within the available budget, reason up to 400 characters and task up to 5000. Keep it brief.");
 } else if(action==="Hint")parts.push("Give the smallest useful hint for this step only. No assessment or new task.");
 parts.push("Active mode: "+(choosing?"CHOOSE":checking?"CHECK":action));
 return "\n"+parts.join("\n");
}

// No history edits for the 390-point course. The original question and its
// timestamp form part of an unsent Android draft's storage key.
export function upgradeUEC(c:Course){
 const u=c.uec;
 if(!u)return;
 const english=c.goal==="UEC 前期 · 380+/500 · Math, Physics, Informatics, English";
 const earlier=c.goal==="UEC 私費外国人留学生選抜 · 390/500 · Math 150, Physics 75, Informatics 85, Japanese 80";
 if(u.planVersion===2&&!english&&!earlier)return;
 if(english||earlier)c.goal=data.goal;
 if(c.weekday===60 && c.weekend===60)c.weekday=c.weekend=300;
 c.target=90;
 u.planVersion=2;
 if(!english)return;
 const mocks=[59,67];
 const previous=u.checked.filter(i=>mocks.includes(i));
 if(previous.length){
  c.history.push({speaker:"Coach",origin:"system",activity:"Course update",text:"Previous language practice checked on "+previous.map(i=>data.rows[i]!.date).join(", ")+". The new Japanese mocks need separate attempts."});
 }
 u.checked=u.checked.filter(i=>!mocks.includes(i));
 u.seen=u.seen.filter(i=>!mocks.includes(i));
 if((u.index===0&&!u.checked.includes(0))||mocks.includes(u.index))
  c.history.push({speaker:"Coach",origin:"prompt",activity:"UEC practice",text:challenge(u.index)});
}
