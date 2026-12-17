"use client";
import {Timer} from "lucide-react";
import {useState,useEffect} from "react";
import {current,duration,type StudyTimer} from "../src/core/android-study/stopwatch";

function time(ms:number){
 const s=Math.max(0,Math.floor(ms/1000));
 return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(n=>String(n).padStart(2,"0")).join(":");
}
export function StudyStopwatch({timer,send,busy,question}:{question?:number;timer?:StudyTimer;busy:boolean;send:(body:Record<string,unknown>)=>Promise<boolean|undefined>}){
 const [label,edit]=useState("");
 const [now,tick]=useState(Date.now);
 const active=current(timer);
 const running=active?.since!==undefined;
 useEffect(()=>{
  tick(Date.now());
  if(!running)return;
  const id=setInterval(()=>tick(Date.now()),500);
  return ()=>clearInterval(id);
 },[running,timer]);
 const runs=timer?.runs??[];
 const ix=active?.marks.length??0;
 const fallback="Q"+(question??(ix+1));
 const total=runs.reduce((sum,r)=>sum+duration(r,now),0);
 const elapsed=active?duration(active,now):0;
 const target=active?.targetMinutes;
 const over=target!==undefined&&elapsed>=target*60000;
 const act=async(mode:string)=>{
  const saved=await send({op:"timer",mode,label:mode==="mark"?(label.trim()||fallback):undefined});
  if(saved&&["finish","mark","start"].includes(mode))edit("");
 };
 const button=(name:string,mode:string,primary=false)=><button type="button" disabled={busy} className={primary?"go":""} onClick={()=>void act(mode)}>{name}</button>;
 return <div className={active?"chrono timing":"chrono"}>
  <style>{`
  .study .chrono{border-block:1px solid #28454e;margin:6px 0;color:#e5faf8;font-variant-numeric:tabular-nums}
  @media (min-height:690px){.study .timing:not(:has(details[open])){position:sticky;top:0;z-index:1;background:#0e1a1f}
  .study .chrono.timing:not(:has(details[open])){top:0;background:var(--base);z-index:3}}
  .study .chrono details{margin:0;padding:0;border:none;background:none}
  .study .chrono summary{padding:10px 0}
  .study .chrono summary span{float:right;color:#bad9da}
  .study .chrono .face{font-size:21px;font-weight:650;flex:1;letter-spacing:.01em}
  .study .chrono .line{padding:6px 0}
  .study .chrono .line input{width:105px;flex:1;margin:0}
  .study .chrono .line button{padding:8px 11px}
  .study .chrono .splits{display:grid;grid-template-columns:minmax(60px,1fr) auto auto;column-gap:12px;row-gap:6px;font-size:14px}
  .study .chrono .splits span{color:#b4d4d6}
  .study .chrono .log{border-top:1px solid #28454e;padding:5px 0 12px}
  `}</style>
  {active&&<>
   <div className="line">
    <div className="face">{time(elapsed)}<small style={{display:"block"}}>{running?"Running":"Paused"} · {time(elapsed-(active.marks.at(-1)?.elapsed??0))} split</small></div>
    {running?button("Pause","pause"):button("Resume","resume",true)}
    {button("Finish","finish")}
   </div>
   {target!==undefined&&<div style={{fontSize:13,color:over?"#ffd6a6":"#b4d4d6",marginBottom:4}}>
    {over?"Target reached · keep going or finish":time(target*60000-elapsed)+" left"} · {target} min target
   </div>}
   {running&&<div className="line">
    <input aria-label="Optional mark name" placeholder={fallback+" · optional label"} maxLength={60} value={label} disabled={busy}
     onChange={ev=>edit(ev.target.value)} onKeyDown={ev=>{if(ev.key==="Enter"&&!ev.nativeEvent.isComposing){ev.preventDefault();void act("mark")}}}/>
    {button("Mark "+(label.trim()?"":fallback),"mark",true)}
   </div>}
   {ix>0&&<small>Last mark · {active.marks.at(-1)?.label} · +{time(active.marks[ix-1]!.elapsed-(active.marks[ix-2]?.elapsed??0))}</small>}
  </>}
  <details key={active?"history":"start"}>
   <summary>{!active&&<Timer size={17} aria-hidden/>}{active?"Marks & history":"Study timer"} <span>{runs.length?time(total)+" total":"Optional"}</span></summary>
   {!active&&button("Start timer","start",true)}
   <p>Mark each finished question. Coach can see your last three sessions and recent marks. Pauses don’t count. This timer is separate from recorded study time and mock limits.</p>
   {runs.slice().reverse().map(r=><div className="log" key={r.id}>
    <p><small>{new Date(r.started).toLocaleString()} · {time(duration(r,now))}{r.targetMinutes?" · "+r.targetMinutes+" min target":""}</small></p>
    {r.marks.length>0&&<div className="splits">
     <span>Mark</span><span>Split</span><span>Elapsed</span>
     {r.marks.flatMap((m,i)=>[<b key={"l"+i}>{m.label}</b>,<div key={"s"+i}>{time(m.elapsed-(r.marks[i-1]?.elapsed??0))}</div>,<div key={"e"+i}>{time(m.elapsed)}</div>])}
    </div>}
   </div>)}
  </details>
 </div>
}
