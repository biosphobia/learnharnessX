"""Generate a standalone oral practice page. No browser data is imported into Coach."""
import json
from datetime import date, timedelta
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def lessons(folder):
    daily = (folder / "uec.tsv").read_text(encoding="utf-8").splitlines()
    oral = (folder / "oral.tsv").read_text(encoding="utf-8").splitlines()
    if len(daily) != 71 or len(oral) != len(daily):
        raise ValueError("Expected 71 aligned days in oral.tsv and uec.tsv")
    for i, (entry, drill) in enumerate(zip(daily, oral)):
        title, lesson, solution, partner = entry.split("|")
        subject, question, why, change, key, retry = drill.split("|")
        if not all(x.strip() for x in drill.split("|")):
            raise ValueError(f"Empty oral field on day {i+1}")
        d = date(2026, 12, 16) + timedelta(i)
        yield dict(day=i+1, date=d.isoformat(), title=title, subject=subject,
                   prompts=[question, why, change], key=key, retry=retry,
                   lesson=lesson, solution=solution, partner=partner)


def plain_card(r):
    """iPad previews and other viewers without script support."""
    q, why, change = map(escape, r["prompts"])
    return f"""<article><strong>Day {r['day']} · {r['date']} · {escape(r['subject'])}</strong>
    <p lang="ja">{q}</p><details><summary>1 · Explain why</summary><p lang="ja">{why}</p></details>
    <details><summary>2 · Change the conditions</summary><p lang="ja">{change}</p></details>
    <details><summary>Check after all three answers</summary><p>{escape(r['key'])}</p></details>
    <details><summary>Later retest</summary><p lang="ja">{escape(r['retry'])}</p></details></article>"""


PAGE = r'''<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark">
<title>Coach · Whiteboard practice</title>
<style>
:root{color-scheme:dark;--ink:#f1f7f6;--soft:#afc8cd;--accent:#75efd1;--line:#335159;--surface:#16292f}
*{box-sizing:border-box}
body{background:#0e1a1f;color:var(--ink);margin:0;font:16px/1.55 system-ui,sans-serif}
main{width:min(100%,1000px);margin:auto;padding:22px clamp(14px,4vw,42px) 50px;overflow-wrap:anywhere}
header,.row,.split{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header,.split{justify-content:space-between}
header{border-bottom:1px solid var(--line);padding-bottom:16px}
header strong{font-size:20px;letter-spacing:-.5px}
sup,small,label,.kicker{font-size:13px;color:var(--soft);font-weight:600}
.kicker{letter-spacing:.11em;text-transform:uppercase;color:var(--accent)}
h1{font-size:clamp(25px,4vw,36px);letter-spacing:-1px;line-height:1.18;margin:21px 0 6px}
h2{font-size:18px;margin:0 0 10px}
p{margin:8px 0}strong{font-weight:650}footer,.muted{color:var(--soft);font-size:14px}
button,select{color:inherit;font:600 15px/1.35 system-ui;border-radius:12px;padding:11px 13px;min-height:46px;max-width:100%;border:1px solid var(--line);background:#1b353d;cursor:pointer}
button:disabled{opacity:.5;cursor:default}
:focus-visible{outline:3px solid #ffda8e;outline-offset:3px}
button:not(:disabled):hover,select:hover{border-color:var(--accent)}
.primary{background:var(--accent);color:#0c2a27;border-color:var(--accent)}
#due{padding:6px 11px;font-size:14px}
#filters{display:grid;grid-template-columns:1fr 2.2fr;gap:8px;margin:14px 0}
label{display:grid;gap:4px;min-width:0}
select{width:100%;min-width:0;color:var(--ink);font-size:16px;text-overflow:ellipsis;padding-inline:8px}
#columns{display:grid;grid-template-columns:minmax(0,1.85fr) minmax(0,1fr);gap:14px;align-items:start}
article,aside{border:1px solid var(--line);border-radius:18px;padding:clamp(15px,2.6vw,26px);background:var(--surface);margin-bottom:14px}
#board{background:linear-gradient(150deg,#17423f,#142b32 72%);border-color:#3e6566}
#rail{display:flex;gap:5px;margin:16px 0 22px}
#rail span{height:4px;border-radius:6px;flex:1;background:#446366}
#rail span.lit{background:var(--accent)}
#prompt{font-family:"Hiragino Kaku Gothic ProN","Yu Gothic",sans-serif;font-size:clamp(21px,2.65vw,29px);line-height:1.65;font-weight:550;letter-spacing:.01em;line-break:strict;margin:12px 0 22px}
#cue{margin:0 0 20px;color:#cde4e2}
#advance{flex:auto}
#clock{font-variant-numeric:tabular-nums;font-weight:650}
#timer{font-size:14px;background:transparent}
#sketch{width:28px;height:28px;vertical-align:middle;color:var(--accent);margin-right:8px}
details{border-top:1px solid var(--line);margin-top:12px;padding:2px 0}
summary{font-weight:600;cursor:pointer;padding:10px 0;font-size:15px}
ol{padding-left:21px;margin:4px 0}
li{margin:6px 0}
li::marker{color:var(--accent);font-weight:700}
#key{color:#ffdfa3}
#score label{display:flex;justify-content:space-between;align-items:center;margin:8px 0;color:var(--ink);font-size:15px}
#score select{max-width:54%}
#reviewList button{margin:5px 6px 0 0;font-size:14px}
#saved{color:var(--accent);font-weight:600}
#nav{margin-bottom:16px}
#routine{font-size:15px}
#routine label{margin:4px 0 12px}
#routine strong{color:var(--accent)}
#recall{margin-top:14px}
#recall p{font-size:18px}
#previous p{font-size:16px;color:#cfe2e5}
footer{padding-top:13px;border-top:1px solid var(--line)}
[hidden]{display:none!important}
@media(max-width:770px){#columns{grid-template-columns:100%}main{padding-top:14px}#filters{grid-template-columns:minmax(0,1fr) minmax(0,1.52fr)}}
@media(max-width:430px){#filters{grid-template-columns:100%}#filters label{display:flex;align-items:center;justify-content:space-between}#filters select{width:calc(100% - 63px)}#clock{font-size:14px}#timer{padding-inline:9px}#nav button{font-size:14px;padding-inline:10px}}
</style>
</head><body><main>
<header><strong><svg id="sketch" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><rect x="2" y="4" width="28" height="20" rx="4"/><path d="M8 18l6-7 5 5 5-5M12 25l-2 4m10-4 2 4"/></svg>Coach</strong>
<button id="due" hidden>Reviews</button></header>
<h1>Whiteboard practice</h1>
<p class="muted">Solve on paper or a board. Explain each step aloud in Japanese before you reveal the next question.</p>
<div id="practice" hidden>
<section id="reviewList" hidden><h2>Due for another explanation</h2><div id="reviewButtons"></div></section>
<div id="filters"><label>Subject<select id="subject"></select></label><label>Session<select id="day"></select></label></div>
<div id="columns">
<div>
<article id="board">
<div class="split"><span class="kicker" id="tag"></span><button id="timer"><span id="verb">Start</span> · <span id="clock">00:00</span></button></div>
<div id="rail" aria-hidden="true"><span></span><span></span><span></span></div>
<div aria-live="polite"><small id="stage"></small><p id="prompt" lang="ja"></p><p id="cue"></p></div>
<div class="row"><button id="back">Back</button><button id="advance" class="primary">First follow-up →</button></div>
<details id="previous"><summary>Earlier questions</summary><div id="earlier"></div></details>
</article>
<article id="score" hidden>
<h2>English check</h2><p id="key"></p>
<p>Rate your first attempt. Give 2 for independent and correct, 1 for partial or prompted, 0 for missing or wrong. The first four set the review date. Track Japanese separately.</p>
<div id="rates"></div>
<button id="save" class="primary" disabled>Schedule review</button><p role="status" id="saved"></p>
<details id="recall"><summary>Later retest · keep covered until review</summary><p id="variant" lang="ja"></p><small>Explain why your method applies again. Verify the new result independently. The English key covers the original questions.</small></details>
</article>
<p class="muted" id="scheduled"></p>
<div class="split" id="nav"><button id="prev">← Earlier</button><button id="reset">Restart</button><button id="next">Later →</button></div>
</div>
<div>
<aside id="routine">
<h2>Study budget · 150 hours</h2>
<p class="muted">Aim for 450/500. Spread the hours across any number of sessions before 25 February. References are optional.</p>
<div id="title"></div>
<label>Study time<select id="minutes"><option value="60">60 minutes</option><option value="90">90 minutes</option><option value="120">120 minutes</option><option value="180">180 minutes</option><option value="240">240 minutes</option><option value="300" selected>300 minutes</option></select></label>
<p id="budget"></p><p class="muted" id="pace"></p>
<details id="lessonWrap"><summary>Written task</summary><p id="lesson"></p><details id="solutionWrap"><summary>Check written task</summary><p id="solution"></p></details></details>
<details id="partnerWrap"><summary id="partnerTitle">Companion task</summary><p id="partner"></p></details>
<details><summary>When you get stuck</summary><p>Circle the first step you cannot justify. Work through one simpler case. Close the notes and reconstruct the missing step aloud. Use your next recall block for a changed problem.</p></details>
</aside>
<aside>
<h2>Board layout</h2>
<ol><li>Draw the setup. Label what you know and what you need.</li><li>State the rule, then justify why it applies here.</li><li>Work in short lines. Keep the diagram visible.</li><li>Check a boundary case, units or a second method.</li></ol>
<details><summary>Japanese sentence starters</summary>
<p lang="ja">求めたいのは…です。</p><p lang="ja">…という条件から、…が使えます。</p><p lang="ja">この一行が成り立つ理由は…です。</p><p lang="ja">条件を変えると、…が成り立たなくなります。</p><p lang="ja">別の方法で確かめます。</p></details>
</aside>
</div>
</div>
<footer><span id="privacy"></span> This offline practice file does not sync with the app. Questions and ratings are for training. Use Coach for personalized diagnosis and follow-ups.</footer>
</div>
<noscript><p>Open the follow-ups in order. Record weak steps on paper and try a changed problem after a day. Include this practice within your subject time. Give timed papers priority.</p>__PLAIN__</noscript>
<script>
"use strict";
const rows=__DATA__;
const $=id=>document.getElementById(id);
const ns="coach-uec-board-2027-v1";
const stages=["Solve and explain","Defend a step","Change the conditions"];
const cues=["Show your assumptions and name the principle you use.","Point to the exact line that needs justification.","Predict what changes, then check your prediction."];
const axes=["Concept","Method","Accuracy","Transfer","Japanese clarity"];
const stamp=()=>new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Tokyo"});
function when(n){return new Date(n).toLocaleString("en-GB",{timeZone:"Asia/Tokyo",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"})+" JST"}
let attempts={}, today=stamp(), current=rows.find(r=>r.date===today)||rows[0], page=0, range=rows, began=0, elapsed=0, retest=false;
function privacy(ok){$("privacy").textContent=ok?"Review dates and ratings stay in this browser when storage is available.":"Storage unavailable. Keep this page open or copy your review dates."}
try{attempts=JSON.parse(localStorage.getItem(ns)||"{}")||{};privacy(true)}catch{privacy(false)}
function remember(){try{localStorage.setItem(ns,JSON.stringify(attempts))}catch{privacy(false)}}
function time(){
 const sec=Math.floor((elapsed+(began?Date.now()-began:0))/1000);
 $("clock").textContent=[Math.floor(sec/60),sec%60].map(s=>String(s).padStart(2,"0")).join(":");
 $("verb").textContent=began?"Pause":elapsed?"Resume":"Start";
}
function pause(){if(began){elapsed+=Date.now()-began;began=0}time()}
$("timer").onclick=()=>{if(began)pause();else {began=Date.now();time()}};
setInterval(()=>{if(began)time()},1000);
setInterval(reviews,30000);
function reviews(){
 const pending=rows.filter(r=>attempts[r.day]?.due<=Date.now()).sort((a,b)=>Number(attempts[a.day].clean)-Number(attempts[b.day].clean)||attempts[a.day].due-attempts[b.day].due);
 $("due").hidden=false;$("due").textContent=pending.length+" due";$("due").disabled=!pending.length;
 if(!pending.length)$("reviewList").hidden=true;
 $("reviewButtons").replaceChildren();
 for(const r of pending){
  const b=document.createElement("button");b.textContent="Day "+r.day+" · "+r.subject+" · "+(attempts[r.day].focus||"Recall");
  b.onclick=()=>{$("reviewList").hidden=true;$("subject").value="All";filter(r,true)};
  $("reviewButtons").append(b)
 }
}
$("due").onclick=()=>{$("reviewList").hidden=!$("reviewList").hidden};
const ratings=axes.map(axis=>{
 const label=document.createElement("label");label.textContent=axis;
 const select=document.createElement("select");
 for(const [i,v] of ["Choose","0 · Missing","1 · Partial","2 · Clear"].entries())select.add(new Option(v,i===0?"":String(i-1)));
 select.onchange=()=>{$("save").disabled=ratings.some(s=>s.value==="");$("saved").textContent=""};
 label.append(select);$("rates").append(label);return select
});
$("save").onclick=()=>{
 const scores=ratings.map(s=>Number(s.value)), min=Math.min(...scores.slice(0,4)), prior=attempts[current.day];
 const now=Date.now(), day=86400000, age=prior?(now-prior.at)/day:0;
 const span=min===0?1/48:min===1?1/6:prior?.clean&&age>=1?Math.min(180,Math.max(1,Math.min(age,prior.span))*2.6):1;
 const focus=min===2?(scores[4]===2?"Recall":axes[4]):axes[scores.indexOf(min)];
 const due=now+span*day;
 attempts[current.day]={due,at:now,focus,span,scores,clean:min===2};
 remember();reviews();$("save").disabled=true;$("scheduled").textContent="";
 $("saved").textContent="Revisit "+when(due)+" · "+focus+". "+(min===2?"Try a different example without notes.":"Rebuild the weakest step before moving on.");
};
function budget(){
 const m=Number($("minutes").value), math=m*3/5, physics=m/3;
 $("budget").replaceChildren();
 for(const [name,n] of [["Math",math],["Physics",physics],["Informatics",m-math-physics]]){
  const line=document.createElement("div"),v=document.createElement("strong");line.className="split";line.textContent=name;v.textContent=n+" min";line.append(v);$("budget").append(line)
 }
 const special=[56,57,66,67].includes(current.day);
 const oral=m>=120?20:m>=90?15:8;
 $("pace").textContent=current.day===71?"Light recall only. Stop early and rest.":special?"A timed rehearsal replaces regular work. Keep 120 uninterrupted minutes for a full attempt.":`Include recall and up to ${oral} minutes of oral work within the subject blocks. Short sessions can focus on just one subject. Use a due retest or defend a fresh problem.`;
}
$("minutes").onchange=budget;
function show(){
 const r=current, round=retest?[r.retry]:r.prompts, count=round.length, done=page===count;
 $("tag").textContent="Day "+r.day+" · "+r.subject;
 $("stage").textContent=done?"Reflection":retest?"Retest · changed example":(page+1)+" of 3 · "+stages[page];
 $("prompt").textContent=done?"":round[page];
 $("cue").textContent=done?(retest?"Check the result with a second method or a boundary case. Reconsider the original follow-ups for the new conditions.":"Compare your own reasoning with the key below."):(retest?"State the rule again, solve the variation and explain how it differs.":cues[page]);
 $("back").disabled=page===0;
 $("advance").textContent=done?"Restart":retest?"Self-assess →":["First follow-up →","Second follow-up →","Reveal English key"][page];
 $("score").hidden=!done;
 $("key").textContent=done?(retest?"The original key does not grade this variant. If unsure, mark the step for review and ask Coach.":r.key):"";
 $("score").querySelector("h2").textContent=retest?"Retest reflection":"English check";
 $("recall").hidden=retest;$("variant").textContent=done?r.retry:"";
 $("timer").disabled=done;
 $("previous").open=false;$("previous").hidden=page===0&&!retest;$("earlier").replaceChildren();
 for(const q of [...(retest?[r.prompts[0]]:[]),...round.slice(0,page)]){
  const p=document.createElement("p");p.lang="ja";p.textContent=q;$("earlier").append(p)
 }
 [...$("rail").children].forEach((s,i)=>{s.hidden=i>=count;s.className=i<=page?"lit":""});
 if(done)pause();
}
function load(r,retry=false){
 pause();elapsed=0;time();current=r;page=0;retest=retry;
 $("day").value=r.day;
 $("scheduled").textContent=attempts[r.day]?"Last self-check · "+attempts[r.day].scores.join(" / ")+" · "+attempts[r.day].focus+" · revisit "+when(attempts[r.day].due):"";
 const restricted=[66,67].includes(r.day)&&stamp()<r.date;
 const language=r.title.startsWith("日本語");
 $("title").textContent=language?"Optional Japanese self-study":r.title;
 $("lessonWrap").open=false;$("solutionWrap").open=false;$("partnerWrap").open=false;
 $("lesson").textContent=restricted?"Sealed until "+r.date+" in Japan.":r.lesson;
 $("solutionWrap").hidden=restricted;$("solution").textContent=restricted?"":r.solution;
 $("partnerWrap").hidden=restricted;
 $("partnerTitle").textContent=language||r.partner.startsWith("日本語")?"Optional Japanese self-study":"Companion task";
 $("partner").textContent=restricted?"":r.partner;
 $("prev").disabled=r===range[0];$("next").disabled=r===range[range.length-1];
 ratings.forEach(s=>s.value="");$("save").disabled=true;$("saved").textContent="";$("recall").open=false;
 budget();show()
}
function filter(r,retry=false){
 const subject=$("subject").value;
 range=rows.filter(d=>subject==="All"||subject===d.subject);
 $("day").replaceChildren();
 for(const d of range)$("day").add(new Option(d.day+" · "+d.date.slice(5)+" · "+d.subject,d.day));
 load(range.includes(r)?r:range.find(d=>d.day>=r.day)||range[0],retry);
}
for(const s of ["All",...new Set(rows.map(r=>r.subject))])$("subject").add(new Option(s,s));
$("subject").onchange=()=>filter(current);
$("day").onchange=()=>load(rows[Number($("day").value)-1]);
$("advance").onclick=()=>{if(!$("score").hidden)load(current,retest);else {page++;show()}};
$("back").onclick=()=>{if(page>0){page--;show()}};
$("reset").onclick=()=>load(current,retest);
$("prev").onclick=()=>load(range[range.indexOf(current)-1]);
$("next").onclick=()=>load(range[range.indexOf(current)+1]);
filter(current);reviews();$("practice").hidden=false;
</script></main></body></html>'''


def build(folder=ROOT, output=ROOT.parent.parent / "Coach-Whiteboard.html"):
    rows = list(lessons(folder))
    raw = json.dumps(rows, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    plain = "".join(plain_card(row) for row in rows)
    output.write_text(PAGE.replace("__PLAIN__", plain).replace("__DATA__", raw), encoding="utf-8")


if __name__ == "__main__":
    build()
