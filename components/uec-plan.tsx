"use client";
import {CoachPanel} from "./study-coach-panel";
import {useState} from "react";
import {pace,units,sealed,papers} from "../src/core/android-study/adaptive";
import {attempted,oralDue} from "../src/core/android-study/oral";
import {program} from "../src/core/android-study/uec";
import type {Ledger} from "../src/core/android-study/engine";
export function UECCard({db,send,blocked,now,suggest}:{db:Ledger;suggest:boolean;now:number;send:(body:Record<string,unknown>,dest?:string)=>unknown;blocked:boolean}){
 const c=db.courses[db.active]!,u=c.uec;
 const [preview,choose]=useState<number>();
 const resume=db.courses.some(x=>x.uec);
 if(!u)return <section><small>UEC · 25 FEB 2027</small><h2>390 / 500 · 私費外国人留学生選抜</h2>
 <p>{resume?"Resume your exam course.":"Start with a 25-minute diagnostic. Math first, then physics, informatics and Japanese."}</p>
 <button className="go" disabled={blocked} onClick={()=>send({op:"uec"},"Today")}>{resume?"Resume UEC":"Start UEC assessment"}</button>
 {!resume&&<p><small>Already started on iPad? Use Sync first.</small></p>}</section>;
 const i=u.index,row=program.rows[i]!,check=u.checked.includes(i);
 const ref=u.directive?units.get(u.directive.unit)!.row:i;
 const selected=preview??ref;
 const oral=u.oral;
 const due=oralDue(db,now);
 const minutes=(new Date(now).getDay()%6===0?c.weekend:c.weekday);
 const limit=minutes>=120?20:minutes>=90?15:8;
 const start=(index:number)=>send({op:"oral",index},"Today");
 const task=program.oral[ref]!;
 if(oral){
   const seconds=Math.max(0,Math.floor((now-(c.exercise?.start??now))/1000));
   return <section className="summary">
     <small>口頭試問 · {program.oral[oral.index]!.subject} · {oral.step+1} / 3</small>
     <h2>{["Explain the solution","Defend your reasoning","Adapt to a change"][oral.step]}</h2>
     <div className="round-progress" aria-hidden>{[0,1,2].map(n=><span key={n} className={n<=oral.step?"active":""}/>)}</div>
     <p>{c.exercise?.review?"Answer the 再挑戦 prompt. ":""}Speak in Japanese. Use keyboard dictation or type what you said. Add a board photo if useful.</p>
     <div className="line">
       <small>{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,"0")} elapsed · aim {limit} min</small>
       <button disabled={blocked} onClick={()=>{if(confirm("End without a grade? Submitted answers stay in history."))send({op:"oralStop"},"Today")}}>End round</button>
     </div>
   </section>;
 }
 const open=(index:number)=>{choose(undefined);send({op:"uec",index},"Today")};
 const forecast=pace(db,now);
 const paper=papers.get(forecast.today);
 const diag=u.checked.includes(0);
 const signed=forecast.bySubject.reduce((n,s)=>n+s.independent,0);
 const later=forecast.bySubject.reduce((n,s)=>n+s.delayed,0);
 const gap=forecast.remaining-forecast.capacity;
 const canSwitch=diag&&!c.quiet;
 const challenge=u.directive;
 const restricted=sealed(selected,now);
 return <section className="route">
  <small>UEC · {forecast.days} DAYS LEFT · {forecast.minutesToday} MIN TODAY</small>
  {!diag?<><h2>Exam preparation</h2><p>Use ? for gaps. Submit your steps or notebook photos with Check my work.</p></>:
   <>
    {challenge?<><h2>Coach’s lesson · {challenge.minutes} min</h2>
      <details><summary>Why this task?</summary>
       <p><b>{units.get(challenge.unit)?.title}</b></p><CoachPanel text={challenge.reason}/>
       {c.history.at(-1)?.text!==challenge.task&&<CoachPanel text={challenge.task}/>}
      </details></>:i===0?<h2>Diagnosis complete</h2>:<h2>{row.title}</h2>}
    {paper!==undefined&&(challenge||i!==paper)&&<p>Reserved today · <button disabled={blocked||!canSwitch} onClick={()=>open(paper)}>{program.rows[paper]!.title}</button></p>}
    {canSwitch&&<button className="go" disabled={blocked} onClick={()=>send({op:"turn",action:"Continue",suggest},"Today")}>Coach, choose next</button>}
    {c.quiet&&<p>Check your independent attempt first.</p>}
    {forecast.days===0?<p>UEC exam date reached. Continue for extra practice.</p>:gap>0&&<p className="shortfall">Coverage at risk · {gap} focused min short.{forecast.extra?" Consider about "+forecast.extra+" extra min per regular day.":""}</p>}
    {forecast.days>0&&forecast.neglected.length>0&&<p className="shortfall">No recent syllabus check · {forecast.neglected.join(", ")}</p>}
    <details>
     <summary>Syllabus · {signed}/{program.syllabus.length} independent · {later} retested</summary>
     <p>{forecast.remaining} min estimated for first passes · {forecast.capacity} focused min available. Reserves timed papers, Feb 24 and 30% for review and speaking. Adjust daily time in Plan.</p>
     <p>A retest here means a second independent success at least 24 hours later. Earlier lessons remain in history. Only assessed evidence counts.</p>
     {forecast.bySubject.map(s=><details key={s.prefix}>
      <summary>{s.name} · {s.independent}/{s.total} independent · {s.untested} untested</summary>
      {program.syllabus.filter(t=>t.id.startsWith(s.prefix)).map(t=>{
       const v=u.coverage?.[t.id];
       return <div className="outcome" key={t.id}>
        <small>{!v?"Untested":v.passes>=2?"Passed again":v.passes?"Independent":v.result==="miss"?"Gap":"Partial / helped"}</small>
        <div>{t.id} · {t.title}</div>
        {v&&<p>{v.evidence}</p>}
        {!!t.needs.length&&<span>Builds on {t.needs.join(", ")}</span>}
       </div>;
      })}
     </details>)}
    </details>
   </>}
 {u.checked.includes(0)&&!c.quiet&&<div className="board-start">
   <small>WHITEBOARD EXAM · {limit} MIN · 日本語</small>
   <p>{forecast.today==="2027-02-24"?"Light recall only today.": paper!==undefined?"Optional after the timed paper.":"One problem, two follow-ups, then feedback in English."}</p>
   <div className="line">
    {due[0]!==undefined&&<button className="go" disabled={blocked} onClick={()=>start(due[0]!)}>Due · {program.oral[due[0]]!.subject} · #{due[0]+1}</button>}
    {due[0]!==ref&&<button className={due.length?"":"go"} disabled={blocked} onClick={()=>start(ref)}>{attempted(db,ref)?"Retry":"Start"} · {task.subject} · #{ref+1}</button>}
   </div>
   <details><summary>How to practise · {due.length} due</summary>
    <p>Use one slot. Prioritize a weak retest. Protect new learning by alternating successful reviews with fresh rounds. For a longer session, add a second subject.</p>
    <p>Start with a blank board. State the goal, name the principle, justify each step, then check an edge case. If stuck, say where or enter ?. Close the feedback and reconstruct your weakest line.</p>
    <p>To practise a different subject, use the practice bank. Oral grades are separate from written work.</p>
   </details>
 </div>}
 <details><summary>Practice bank & timed papers · 390 / 500</summary>
 <p>Math 150/200 · Physics 75 · Informatics 85 · Japanese 80. Minimum 380, aim 390.</p>
 <p>{program.budget}</p>
 <p>Choose a reference to practise manually. Dates are optional except for sealed papers. A checkmark records an attempt.</p>
 <select aria-label="UEC lesson" value={selected} onChange={ev=>choose(+ev.target.value)}>
 {program.rows.map((r,n)=><option key={r.date} value={n}>{u.checked.includes(n)?"✓ ":""}{r.date.slice(5)} {r.title}</option>)}</select>
 {restricted?<p>Sealed until {program.rows[selected]!.date} in Japan.</p>:<>
 <p>{program.rows[selected]!.question}</p><p>{program.rows[selected]!.partner}</p>
 {canSwitch&&selected!==ref&&<button disabled={blocked} onClick={()=>start(selected)}>Whiteboard · {program.oral[selected]!.subject} · #{selected+1}</button>}
 {(challenge||selected!==i)&&<button disabled={blocked||!canSwitch} onClick={()=>open(selected)}>Study this reference</button>}
 </>}
 <p>Use your own PDFs on rehearsal days. Japanese · 読解と小論文 · 16:20–17:35. Two original practice sets included.</p>
 </details>
 {check&&!challenge&&<details><summary>Review the original problem</summary><p>{row.question}</p>
 {u.seen.includes(i)?<p>{row.solution}</p>:<button disabled={blocked} onClick={()=>send({op:"uecKey"})}>Show solution notes</button>}</details>}
 </section>
}
