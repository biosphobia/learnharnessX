import { z } from "zod";
import { withQuickCheck } from "./quick-checks.ts";
import {key} from "./engine.ts";
import {duration,suggestion} from "./stopwatch.ts";
import type { Ledger, Course } from "./engine.ts";
import type { UECProgress } from "./uec.ts";
import data from "./uec.json" with {type:"json"};

export const units = new Map(data.syllabus.map(unit => [unit.id, unit]));
export const subjects = {M: "Math", P: "Physics", I: "Informatics", J: "Japanese"};
export const subjectFocus = z.enum(["M", "P", "I", "J", "auto"]);
export type SubjectFocus = z.infer<typeof subjectFocus>;

/** Older notebooks resume the active subject. A new diagnosis leads into Math. */
export function effectiveSubject(u: UECProgress): SubjectFocus {
 const old=u.directive?.unit[0] as keyof typeof subjects | undefined;
 return u.subjectFocus ?? (old==="J"?"auto":old) ?? "M";
}

export function permits(subject: SubjectFocus, id: string) {
 return subject === "auto" || id.startsWith(subject);
}

export const focusActivity = (subject: SubjectFocus) =>
 subject === "auto" ? "Automatic focus" : "Study " + subjects[subject];

// Keep the archive permissive. A saved Mixed lesson can have a Japanese
// task from a previous app version, but Coach must not choose a new one.
export function canAssign(subject:SubjectFocus,id:string) {
 return permits(subject,id) && (subject==="J" || !id.startsWith("J"));
}

const subjectBySkill = new Map([...units.values()].map(x=>[key(x.title),x.id]));
export function focusedSkill(db:Ledger,course:Course,scope:SubjectFocus,id:string) {
 if(!course.uec)return true;
 const skill=db.skills[id];
 if(!skill||!course.route.includes(id))return false;
 const known=subjectBySkill.get(id);
 if(known)return canAssign(scope,known);
 const attempt=skill.attempts.at(-1);
 const unit=attempt?.method.match(/^Coach · ([MPIJ]\d+)$/)?.[1];
 if(unit)return attempt?.subject===course.id && canAssign(scope,unit);
 // An unclassified legacy skill is never a reason to change a locked subject.
 return scope==="auto" && !/小論文|読解|日本語|Japanese (language|composition|reading)/i.test(skill.name);
}

const code = z.string().refine(id => units.has(id));
const note = (max:number) => z.string().trim().min(1).max(max);
const outcome = z.object({result:z.enum(["miss","assisted","independent"]), evidence:note(300)});
export const directive = z.object({unit:code, reason:note(400), minutes:z.number().int().min(1).max(60), task:note(5000)});
export const coverage = z.record(code, outcome.extend({
 at:z.number().finite().nonnegative(), passes:z.number().int().nonnegative()
}).refine(x => (x.result==="independent")===(x.passes>0)));
const observed = outcome.extend({unit:code});
const day=86400000;
export const japanDay = (now:number) => new Date(now + 9*3600000).toISOString().slice(0,10);
export const papers = new Map([55,56,65,66].map(i => [data.rows[i]!.date,i]));
export function sealed(i:number, now:number){
 return (i===65||i===66) && japanDay(now)<data.rows[i]!.date;
}

// Legacy checked[] records that a reference was submitted. It never certifies an outcome.
export function recordUnits(u:UECProgress, checks:unknown, helped:boolean, at:number, scope=effectiveSubject(u)) {
 if(!Array.isArray(checks))return;
 const seen = new Set<string>();
 for (const item of checks.slice(0,8)){
  const parsed=observed.safeParse(item);
  if(!parsed.success)continue;
  const {unit,evidence}=parsed.data;
  const prev=u.coverage?.[unit];
  if(!canAssign(scope,unit)||seen.has(unit)||(prev && prev.at>at))continue;
  seen.add(unit);
  const result=helped && parsed.data.result==="independent" ? "assisted" : parsed.data.result;
  const passes=result!=="independent" ? 0 : !prev?.passes ? 1 :
   prev.passes+Number(at-prev.at>=day && japanDay(at)!==japanDay(prev.at));
  (u.coverage??={})[unit]={result,evidence,passes,at};
 }
 return seen;
}

const startDate="2026-12-21", deadline="2027-02-25";
export const studyMinutes=30*300;

// Count only this UEC notebook. Timers often cover the same work as multiple
// checked answers, so take the larger duration per Tokyo day, never their sum.
// Count timer sessions on their start day. The original logs stay intact.
export function budgetUse(db:Ledger,c:Course,now:number) {
 const today=japanDay(now);
 const days=new Map<string,{assessed:number;timed:number}>();
 function add(at:number,type:"assessed"|"timed",seconds:number) {
  if(at>now||!Number.isFinite(seconds)||seconds<=0)return;
  const date=japanDay(at);
  if(date<startDate||date>=deadline)return;
  const item=days.get(date)??{assessed:0,timed:0};
  item[type]+=seconds;
  days.set(date,item);
 }
 for(const w of db.work)if(w.subject===c.id)add(w.at,"assessed",w.seconds);
 for(const run of c.timer?.runs??[])add(run.started,"timed",duration(run,Math.min(now,Date.parse(deadline+"T00:00:00+09:00")))/1000);
 let total=0,usedToday=0;
 for(const [date,t] of days) {
  const seconds=Math.min(86400,Math.max(t.assessed,t.timed));
  total+=seconds;
  if(date===today)usedToday=Math.floor(seconds/60);
 }
 const loggedMinutes=Math.floor(total/60);
 return {usedToday,loggedMinutes,studyDays:days.size,remainingMinutes:Math.max(0,studyMinutes-loggedMinutes)};
}

export function setBudgetToday(c:Course,minutes:unknown,now:number) {
 if(!c.uec)throw Error("Open UEC preparation first.");
 c.uec.todayBudget={date:japanDay(now),minutes:z.number().int().min(0).max(720).parse(minutes)};
}

export function pace(db:Ledger, now:number, c=db.courses[db.active]!) {
 const today=japanDay(now);
 const days=Math.max(0,Math.round((Date.parse(deadline)-Date.parse(today))/day));
 const usage=budgetUse(db,c,now);
 const {usedToday,remainingMinutes}=usage;
 let minutesToday=0, plannedToday=0, calendar=0,reserved=0,ordinaryDays=0;
 // A free calendar day does not spend five hours. The finite pool and the
 // calendar are separate upper bounds. Rehearsals come out of the same pool.
 for(let i=0;i<Math.min(days,3650);i++){
  const d=new Date(Date.parse(today)+day*i);
  const date=d.toISOString().slice(0,10);
  const custom=c.uec?.todayBudget;
  const budget=i===0&&custom?.date===today?custom.minutes:d.getUTCDay()%6===0?c.weekend:c.weekday;
  const free=Math.max(0,budget-(i===0?usedToday:0));
  if(i===0){plannedToday=budget;minutesToday=free;}
  if(date==="2027-02-24"||date<startDate)continue;
  calendar+=free;
  if(papers.has(date))reserved+=Math.min(free,120);
  else if(free>0)ordinaryDays++;
 }
 const available=Math.max(0,Math.min(calendar,remainingMinutes)-reserved);
 const capacity=Math.floor(available*7/10);
 const M=Math.round(minutesToday*0.6), I=Math.round(minutesToday/15);
 const blocks={M,P:minutesToday-M-I,I};
 const bySubject=Object.entries(subjects).map(([prefix,name])=>{
  const group=data.syllabus.filter(x=>x.id.startsWith(prefix));
  let remaining=0,independent=0,delayed=0,untested=0,last=0;
  for(const x of group){
   const review=c.uec?.coverage?.[x.id];
   last=Math.max(last,review?.at??0);
   if(!review)untested++;
   if(review?.passes)independent++;
   else remaining+=review?.result==="assisted"?Math.ceil(x.minutes/2):x.minutes;
   if((review?.passes??0)>=2)delayed++;
  }
  return {name,prefix,total:group.length,remaining,independent,untested,delayed,lastChecked:last?japanDay(last):null};
 });
 const remaining=bySubject.filter(x=>x.prefix!=="J").reduce((sum,x)=>sum+x.remaining,0);
 const sessions=Math.min(ordinaryDays,Math.ceil(available/300));
 const extra=sessions ? Math.ceil(Math.max(0,remaining-capacity)/0.7/sessions) : null;
 // Only warn once there has been an opportunity to collect evidence. Calendar
 // dates are in Japan even when the notebook was last checked on another device.
 const first = db.work.filter(w=>w.subject===c.id).reduce((a,w)=>Math.min(a,w.at),now);
 const cutoff = japanDay(now-4*day);
 const neglected = bySubject.filter(s=>s.prefix!=="J" && s.remaining>0 && (s.lastChecked??japanDay(first))<=cutoff).map(s=>s.name);
 const paper=papers.get(today);
 return {today,days,neglected,minutesToday,capacity,remaining,extra,bySubject,deadline,
  ...usage,plannedToday,blocks,totalMinutes:studyMinutes,reserved,calendar,
  targets:{M:180,P:90,I:90,J:90},
  rehearsal:paper===undefined?undefined:data.rows[paper]!.title};
}

// Eligibility, not a fixed queue. Coach can combine a due concept with an
// unfamiliar problem. A miss or an assisted solution reopens the requirement.
export function dueUnits(u:UECProgress,scope:SubjectFocus,now:number) {
 return Object.entries(u.coverage??{}).flatMap(([id,entry])=>{
  if(!canAssign(scope,id))return [];
  const delay=entry.result==="miss"?day/48:entry.result==="assisted"?day/6:
    entry.passes<2?day:entry.passes===2?3*day:entry.passes===3?7*day:14*day;
  const due=entry.at+delay;
  if(now<due)return [];
  return [{id,due,passes:entry.passes,task:!entry.passes?"repair unaided":entry.passes===1?
    "unseen variation and justify the method":"combine with another idea and defend assumptions"}];
 }).sort((a,b)=>Number(!!a.passes)-Number(!!b.passes)||a.due-b.due);
}

export function routeContext(db:Ledger, now:number, choosing:boolean, subject?:SubjectFocus, scope?:SubjectFocus) {
 const u=db.courses[db.active]!.uec!;
 const focus=subject??effectiveSubject(u);
 // The diagnostic assesses three coached subjects. The next assignment stays focused.
 const visible=scope??focus;
 const allowed=(id:string)=>canAssign(visible,id);
 return {
  mode:choosing?"CHOOSE":"CHECK", subjectFocus:focus,
  dueForRetrieval:dueUnits(u,focus,now).slice(0,8),
  upcomingBlockers:data.syllabus.filter(x=>allowed(x.id)&&!u.coverage?.[x.id]?.passes&&
    x.needs.every(n=>!allowed(n)||u.coverage?.[n]?.passes))
    .map(x=>x.id),
  current:u.directive && permits(focus,u.directive.unit) ? u.directive : undefined,
  syllabus:data.syllabus.filter(x=>allowed(x.id)).map(({id,title,needs,minutes})=>({
    id,title,needs:needs.filter(allowed),minutes
  })),
  progress:Object.fromEntries(Object.entries(u.coverage??{}).filter(([id])=>allowed(id))),
  today:japanDay(now),
  previousReferenceAttempts:choosing&&visible==="auto"?u.checked.filter(i=>i!==59&&i!==67).map(i=>data.rows[i]!.title):undefined,
 };
}

export function assign(c:Course, next:z.infer<typeof directive>, now:number) {
 const u=c.uec!;
 u.directive=next;
 c.exercise={start:now,review:!!u.coverage?.[next.unit]?.passes,help:false,targets:[],method:"Coach · "+next.unit};
}

export function choose(c:Course,raw:unknown,now:number,requestedAt=now,subject?:SubjectFocus) {
 const u=c.uec!;
 if(!u.checked.includes(0)||c.quiet||u.oral)throw Error("Finish the current independent attempt first.");
 const {directive:next,timerMinutes,choices}=z.object({directive,timerMinutes:z.unknown().optional(),choices:z.unknown().optional()}).parse(raw);
 const focus=subject??effectiveSubject(u);
 if(!canAssign(focus,next.unit))throw Error("Coach returned a task for a different subject. Retry the switch.");
 // Commit the switch only after validation, leaving the previous task usable on failure.
 if(subject!==undefined)u.subjectFocus=subject;
 assign(c,next,now);
 const activity=focusActivity(focus);
 c.history.push(
  {speaker:"You",origin:"action",atMs:requestedAt,activity,text:activity},
  {speaker:"Coach",origin:"coach",atMs:now,activity,text:withQuickCheck(next.task,choices),studyTopics:[units.get(next.unit)!.title],
   timerMinutes:suggestion(c,"Continue",timerMinutes,next.minutes)}
 );
}
