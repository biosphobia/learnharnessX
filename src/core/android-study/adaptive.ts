import { z } from "zod";
import {suggestion} from "./stopwatch.ts";
import type { Ledger, Course } from "./engine.ts";
import type { UECProgress } from "./uec.ts";
import data from "./uec.json" with {type:"json"};

export const units = new Map(data.syllabus.map(unit => [unit.id, unit]));
export const subjects = {M: "Math", P: "Physics", I: "Informatics", J: "Japanese"};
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
export const papers = new Map([55,56,59,65,66,67].map(i => [data.rows[i]!.date,i]));
export function sealed(i:number, now:number){
 return (i===65||i===66) && japanDay(now)<data.rows[i]!.date;
}

// Legacy checked[] records that a reference was submitted. It never certifies an outcome.
export function recordUnits(u:UECProgress, checks:unknown, helped:boolean, at:number) {
 if(!Array.isArray(checks))return;
 const seen = new Set<string>();
 for (const item of checks.slice(0,8)){
  const parsed=observed.safeParse(item);
  if(!parsed.success)continue;
  const {unit,evidence}=parsed.data;
  const prev=u.coverage?.[unit];
  if(seen.has(unit)||(prev && prev.at>at))continue;
  seen.add(unit);
  const result=helped && parsed.data.result==="independent" ? "assisted" : parsed.data.result;
  const passes=result!=="independent" ? 0 : !prev?.passes ? 1 :
   prev.passes+Number(at-prev.at>=day && japanDay(at)!==japanDay(prev.at));
  (u.coverage??={})[unit]={result,evidence,passes,at};
 }
 return seen;
}

export function pace(db:Ledger, now:number, c=db.courses[db.active]!) {
 const today=japanDay(now);
 const days=Math.max(0,Math.round((Date.parse("2027-02-25")-Date.parse(today))/day));
 const used=Math.floor(db.work.reduce((n,w)=>n+(japanDay(w.at)===today?w.seconds:0),0)/60);
 let minutesToday=0, available=0, ordinaryDays=0;
 for(let i=0;i<days;i++){
  const d=new Date(Date.parse(today)+day*i);
  const date=d.toISOString().slice(0,10);
  const budget=d.getUTCDay()%6===0?c.weekend:c.weekday;
  const paper=papers.get(date);
  const reserved=paper===undefined?0:paper===59||paper===67?75:120;
  if(i===0)minutesToday=Math.max(0,budget-used);
  if(date==="2027-02-24")continue;
  const free=Math.max(0,budget-reserved-(i===0?used:0));
  if(!reserved)ordinaryDays++;
  available+=free;
 }
 const capacity=Math.floor(available*7/10);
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
 const remaining=bySubject.reduce((sum,x)=>sum+x.remaining,0);
 const extra=ordinaryDays ? Math.ceil(Math.max(0,remaining-capacity)/0.7/ordinaryDays) : null;
 // Only warn once there has been an opportunity to collect evidence. Calendar
 // dates are in Japan even when the notebook was last checked on another device.
 const first = db.work.filter(w=>w.subject===c.id).reduce((a,w)=>Math.min(a,w.at),now);
 const cutoff = japanDay(now-4*day);
 const neglected = bySubject.filter(s=>s.remaining>0 && (s.lastChecked??japanDay(first))<=cutoff).map(s=>s.name);
 const paper=papers.get(today);
 return {today,days,neglected,minutesToday,capacity,remaining,extra,bySubject,deadline:"2027-02-25",
  rehearsal:paper===undefined?undefined:data.rows[paper]!.title};
}

export function routeContext(db:Ledger, now:number, choosing:boolean) {
 const c=db.courses[db.active]!,u=c.uec!;
 return {
  mode:choosing?"CHOOSE":"CHECK", current:u.directive,
  syllabus:data.syllabus.map(({id,title,needs,minutes})=>choosing?{id,title,needs,minutes}:{id,title}),
  progress:u.coverage??{},
  ...(choosing ? {today:japanDay(now),previousReferenceAttempts:u.checked.map(i=>data.rows[i]!.title)}:{})
 };
}

export function choose(c:Course,raw:unknown,now:number,requestedAt=now) {
 const u=c.uec!;
 if(!u.checked.includes(0)||c.quiet||u.oral)throw Error("Finish the current independent attempt first.");
 const {directive:next,timerMinutes}=z.object({directive,timerMinutes:z.unknown().optional()}).parse(raw);
 u.directive=next;
 c.exercise={start:now,review:!!u.coverage?.[next.unit]?.passes,help:false,targets:[],method:"Coach · "+next.unit};
 const activity="Coach, choose next";
 c.history.push(
  {speaker:"You",origin:"action",atMs:requestedAt,activity,text:activity},
  {speaker:"Coach",origin:"coach",atMs:now,activity,text:next.task,studyTopics:[units.get(next.unit)!.title],
   timerMinutes:suggestion(c,"Continue",timerMinutes,next.minutes)}
 );
}
