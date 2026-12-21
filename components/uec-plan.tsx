"use client";
import {CoachPanel} from "./study-coach-panel";
import {useMemo,useState} from "react";
import {ChevronDown} from "lucide-react";
import {effectiveSubject,pace,units,sealed,papers,subjects} from "../src/core/android-study/adaptive";
import {attempted,oralDue} from "../src/core/android-study/oral";
import {program} from "../src/core/android-study/uec";
import type {Ledger} from "../src/core/android-study/engine";

function duration(minutes:number){
 const h=Math.floor(minutes/60),m=minutes%60;
 return h ? h+"h"+(m?" "+m+"m":"") : m+"m";
}

type BudgetProps={
 db:Ledger;
 now:number;
 send:(body:Record<string,unknown>)=>Promise<boolean|undefined>;
};
export function UECBudget({db,now,send}:BudgetProps){
 const plan=useMemo(()=>pace(db,now),[db,now]);
 if(!plan.days)return null;
 const {plannedToday,usedToday,minutesToday,blocks}=plan;
 return <details className="uec-budget" key={plan.today}>
  <summary>
   <strong>Today · {duration(minutesToday)} left</strong>
   <span>{duration(plan.remainingMinutes)} in plan</span>
   <ChevronDown size={16} aria-hidden/>
  </summary>
  <form onSubmit={async ev=>{
    ev.preventDefault();
    const form=ev.currentTarget;
    const minutes=Number(new FormData(form).get("minutes"));
    if(await send({op:"uecBudget",minutes}))form.closest("details")?.removeAttribute("open");
  }}>
   <div className="line">
    <label>Total minutes today
     <input key={plannedToday} required min="0" max="720" step="1" type="number" name="minutes" inputMode="numeric" defaultValue={plannedToday}/>
    </label>
    <button type="submit" className="go">Set time</button>
   </div>
   <p>You’ve logged {duration(usedToday)} today. Include that time in your total. Set 0 for a day off. Your usual hours resume tomorrow.</p>
  </form>
  {minutesToday>0&&<p>Suggested split · Math {duration(blocks.M)} · Physics {duration(blocks.P)} · Informatics {duration(blocks.I)}. Review and speaking are included. Stay with one subject if time is short.</p>}
 </details>;
}

function Targets(){
 return <dl className="uec-targets" aria-label="Target scores">
  <div><dt>Math</dt><dd>180 / 200</dd></div>
  <div><dt>Physics</dt><dd>90 / 100</dd></div>
  <div><dt>Informatics</dt><dd>90 / 100</dd></div>
  <div><dt>Japanese</dt><dd>90 / 100</dd></div>
 </dl>;
}

export function UECCard({db,send,blocked,now}:{db:Ledger;now:number;send:(body:Record<string,unknown>,dest?:string)=>unknown;blocked:boolean}){
 const c=db.courses[db.active]!,u=c.uec;
 const [preview,choose]=useState<number>();
 const resume=db.courses.some(x=>x.uec);
 if(!u)return <section><small>UEC · 25 FEB 2027</small><h2>Goal 450 / 500 · 私費外国人留学生選抜</h2>
 <p>{resume?"Resume your exam course.":"Start with seven questions in 25 minutes. Coach focuses on math and physics, checks informatics gaps and leaves Japanese to you unless you ask."}</p>
 {!resume&&<><Targets/><p>Aim for 30 days of 5 hours each, or spread the same 150 hours over shorter sessions.</p></>}
 <button className="go" disabled={blocked} onClick={()=>send({op:"uec"},"Today")}>{resume?"Resume UEC":"Start UEC assessment"}</button>
 {!resume&&<p><small>Already started on iPad? Use Sync first.</small></p>}</section>;
 const i=u.index,row=program.rows[i]!,check=u.checked.includes(i);
 const ref=u.directive?units.get(u.directive.unit)!.row:i;
 const focus=effectiveSubject(u);
 const selected=preview??ref;
 const chosen=program.rows[selected]!;
 const oral=u.oral;
 const forecast=pace(db,now);
 const minutes=forecast.plannedToday;
 const limit=minutes>=120?20:minutes>=90?15:8;
 const start=(index:number)=>send({op:"oral",index},"Today");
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
 const paper=papers.get(forecast.today);
 const diag=u.checked.includes(0);
 const required=forecast.bySubject.filter(s=>s.prefix!=="J");
 const total=required.reduce((n,s)=>n+s.total,0);
 const signed=required.reduce((n,s)=>n+s.independent,0);
 const later=required.reduce((n,s)=>n+s.delayed,0);
 const gap=forecast.remaining-forecast.capacity;
 const canSwitch=diag&&!c.quiet;
 const challenge=u.directive;
 const restricted=sealed(selected,now);
 // A practice-bank row can pair a math reference with a physics oral. Keep
 // recommendations inside the current subject; manual selection is separate.
 const eligible=(i:number)=>focus==="auto"||program.oral[i]?.subject===subjects[focus];
 const due=oralDue(db,now).filter(eligible);
 const suggested=program.oral.map((_,i)=>i).filter(eligible)
  .sort((a,b)=>Math.abs(a-ref)-Math.abs(b-ref))[0];
 return <section className="route">
  <small>UEC · 25 FEB 2027 · {forecast.days} DAYS LEFT</small>
  <h2>Target {c.target*5} / 500</h2>
  {c.target===90&&<Targets/>}
  <div className="uec-hours">
   <strong>{duration(forecast.loggedMinutes)} logged</strong><span>150h planned</span>
   <progress aria-label="UEC study minutes logged" value={Math.min(9000,forecast.loggedMinutes)} max={9000}/>
  </div>
  <details>
   <summary>Time plan · {duration(forecast.remainingMinutes)} left</summary>
   <p>{program.budget}</p>
   <p>Choose Japanese in Today for a language lesson. Math and physics still include Japanese exam explanations.</p>
   <p>Since Dec 21, each day in Japan counts the larger of your checked work time or stopwatch time. That avoids counting the same work twice. Adjust your daily total in Today.</p>
  </details>
  {!diag?<><h2>Exam preparation</h2><p>Use ? for gaps. Submit your steps or notebook photos with Check my work.</p></>:
   <>
    {challenge?<><h2>Coach’s lesson · {challenge.minutes} min</h2>
      <details><summary>Why this task?</summary>
       <p><b>{units.get(challenge.unit)?.title}</b></p><CoachPanel text={challenge.reason}/>
       {!c.history.at(-1)?.text.includes(challenge.task)&&<CoachPanel text={challenge.task}/>}
      </details></>:i===0?<h2>Diagnosis complete</h2>:<h2>{row.title}</h2>}
    {paper!==undefined&&(challenge||i!==paper)&&<p>Reserved today · <button disabled={blocked||!canSwitch} onClick={()=>open(paper)}>{program.rows[paper]!.title}</button></p>}
    {c.quiet&&<p>Check your independent attempt first.</p>}
    {forecast.days===0?<p>UEC exam date reached. Continue for extra practice.</p>:gap>0&&<p className="shortfall">First passes need about {duration(gap)} more than planned.{forecast.extra?" Aim for "+forecast.extra+" extra min per study day.":""}</p>}
    {forecast.days>0&&forecast.neglected.length>0&&<p className="shortfall">No recent syllabus check · {forecast.neglected.join(", ")}</p>}
    <div className="uec-evidence" aria-label="Syllabus progress">
     <div>Independent <strong>{signed} / {total}</strong></div>
     <div>Passed again <strong>{later} / {total}</strong></div>
    </div>
    <details>
     <summary>Syllabus &amp; retention</summary>
     <p>{duration(forecast.remaining)} estimated for first passes · {duration(forecast.capacity)} available after review, oral practice and rehearsal time.</p>
     <p>“Passed again” means a second independent success at least 24 hours later. Keep testing unfamiliar variants and explaining why each step works. Japanese is outside the totals.</p>
     {forecast.bySubject.map(s=><details key={s.prefix}>
      <summary>{s.name} · {s.prefix==="J"?"Self-study":s.independent+"/"+s.total+" independent · "+s.delayed+" passed again"}</summary>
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
 {canSwitch&&suggested!==undefined&&<div className="board-start">
   <small>WHITEBOARD EXAM · {limit} MIN · 日本語</small>
   <p>{forecast.today==="2027-02-24"?"Light recall only today.": paper!==undefined?"Optional after the timed paper.":"One problem, two follow-ups, then feedback in English."}</p>
   <div className="line">
    {due[0]!==undefined&&<button className="go" disabled={blocked} onClick={()=>start(due[0]!)}>Due · {program.oral[due[0]]!.subject} · #{due[0]+1}</button>}
    {due[0]!==suggested&&<button className={due.length?"":"go"} disabled={blocked} onClick={()=>start(suggested)}>{attempted(db,suggested)?"Retry":"Start"} · {program.oral[suggested]!.subject} · #{suggested+1}</button>}
   </div>
   <details><summary>How to practise · {due.length} due</summary>
    <p>Use one slot. Prioritize a weak retest. Protect new learning by alternating successful reviews with fresh rounds. For a longer session, add a second subject.</p>
    <p>Start with a blank board. State the goal, name the principle, justify each step, then check an edge case. If stuck, say where or enter ?. Close the feedback and reconstruct your weakest line.</p>
    <p>To practise a different subject, use the practice bank. Oral grades are separate from written work.</p>
   </details>
 </div>}
 <details><summary>Practice bank &amp; timed papers</summary>
 <p>Choose a reference to practise manually. Dates are optional except for sealed papers. A checkmark records an attempt.</p>
 <select aria-label="UEC lesson" value={selected} onChange={ev=>choose(+ev.target.value)}>
 {program.rows.map((r,n)=><option key={r.date} value={n}>{u.checked.includes(n)?"✓ ":""}{r.date.slice(5)} {r.title}</option>)}</select>
 {restricted?<p>Sealed until {program.rows[selected]!.date} in Japan.</p>:<>
 <p>{chosen.question}</p>
 {(focus==="J"||!chosen.partner.startsWith("日本語 ·"))&&<p>{chosen.partner}</p>}
 {canSwitch&&selected!==suggested&&preview!==undefined&&<button disabled={blocked} onClick={()=>start(selected)}>Whiteboard · {program.oral[selected]!.subject} · #{selected+1}</button>}
 {(challenge||selected!==i)&&<button disabled={blocked||!canSwitch} onClick={()=>open(selected)}>Study this reference</button>}
 </>}
 <p>Use your own PDFs for math and science rehearsals. The two Japanese sets are optional.</p>
 </details>
 {check&&!challenge&&<details><summary>Review the original problem</summary><p>{row.question}</p>
 {u.seen.includes(i)?<p>{row.solution}</p>:<button disabled={blocked} onClick={()=>send({op:"uecKey"})}>Show solution notes</button>}</details>}
 </section>
}
