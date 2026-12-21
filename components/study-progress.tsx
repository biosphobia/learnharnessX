"use client";

import { useMemo, useState } from "react";
import {CoachPanel} from "./study-coach-panel";
import {PhotoStrip} from "./work-photos";
import type { Ledger } from "../src/core/android-study/engine";
import { dayDate, studyProgress, type Period, type StudyDay } from "../src/core/android-study/progress";

const periods = [[1, "Today"], [7, "7 days"], [28, "28 days"], ["all", "All time"]] as const;
const calendar = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const full = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });
const label = (day: number) => full.format(dayDate(day));
const stamp = (day: number) => calendar.format(dayDate(day));
const ratio = (n: number, d: number) => d ? Math.round(n * 100 / d) + "%" : "—";
function clock(seconds: number) {
	const m = Math.floor(seconds / 60);
	if (m >= 60) return Math.floor(m / 60) + "h " + m % 60 + "m";
	if (m) return m + "m " + Math.floor(seconds % 60) + "s";
	return Math.floor(seconds) + "s";
}
function count(value: number, singular: string, plural = singular + "s") {
	return value + " " + (value === 1 ? singular : plural);
}

const timeOfDay = new Intl.DateTimeFormat(undefined,{hour:"numeric",minute:"2-digit"});
function JournalMessage({item}:{item:StudyDay["messages"][number]}) {
    const [open,show] = useState(false);
    const h = item.entry;
    const who = {coach:"Coach",learner:"You",prompt:"Lesson prompt",action:"Request",system:"Notice"};
    return <details onToggle={e=>show(e.currentTarget.open)}>
        <summary>{timeOfDay.format(h.atMs)} · {h.origin?who[h.origin]:h.speaker}
            <span>{[item.course,h.activity].filter(Boolean).join(" · ")}</span>
        </summary>
        {open && <>
            {h.studyTopics?.length ? <b>{h.studyTopics.join(" · ")}</b> : null}
            {h.speaker==="Coach"?<CoachPanel text={h.text}/>:<p>{h.text}</p>}
            {h.timerMinutes && <small>{h.timerMinutes} min · {h.timerChoice??"offered"}</small>}
            {h.photo && <img alt="Paper working" src={h.photo}/>}
            <PhotoStrip photos={h.photos}/>
        </>}
    </details>;
}

function DayLog({ d }: { d: StudyDay }) {
	const outcomes = { independent: "Independent", assisted: "With help", miss: "Revisit" };
	return <>
		<small>{[...d.courses].join(" · ")}</small>
		<div className="progress-sub">{clock(d.seconds)} study · {clock(d.review)} review · {count(d.coach, "Coach reply", "Coach replies")} · {count(d.learner, "message")}</div>
		{d.studyTopics.size > 0 && <p><strong>Focus</strong> · {[...d.studyTopics].join(" · ")}</p>}
		{d.actions.size > 0 && <p>{[...d.actions].map(([s, n]) => n > 1 ? s + " ×" + n : s).join(" · ")}</p>}
		{d.photos > 0 && <p>{count(d.photos, "photo")}</p>}
		{d.sessions.map(({run,course,ms})=><details key={run.id}>
            <summary>{clock(ms/1000)} on the stopwatch · {count(run.marks.length,"mark")}
                <span>{timeOfDay.format(run.started)} · {course}{run.targetMinutes?" · "+run.targetMinutes+" min target":""}</span>
            </summary>
            {run.marks.map((mark,i)=><p key={i}>{mark.label} · {clock((mark.elapsed-(run.marks[i-1]?.elapsed??0))/1000)} split · {clock(mark.elapsed/1000)} elapsed</p>)}
        </details>)}
		{d.exams.map((e, i) => <p key={i}>{e.name} · {e.percent === undefined ? "Awaiting marks" : e.percent + "%"}</p>)}
		{d.checks.slice().sort((a, b) => b.attempt.at - a.attempt.at).map(({ attempt: a }, i) =>
			<details key={i}>
				<summary>{a.name}<span>{outcomes[a.result]}{a.delayed ? " · Delayed" : ""}</span></summary>
				<div className="progress-sub">{a.method} · {a.dimensions.join(" · ")}</div>
				{a.evidence.includes("```") ? <CoachPanel text={a.evidence}/> : <p>{a.evidence}</p>}
				{a.error && <p><strong>Gap</strong> · {a.error}</p>}
				{a.repair && <p><strong>Try next</strong> · {a.repair}</p>}
			</details>
		)}
        {!!d.messages.length&&<details>
            <summary>Review conversation · {d.messages.length}</summary>
            {d.messages.slice().sort((a,b)=>b.entry.atMs!-a.entry.atMs!).map((item,i)=><JournalMessage key={i} item={item}/>)}
        </details>}
    </>;
}

function Compare({ name, value, prior }: { name: string; value: string | number; prior?: string | number }) {
	return <div className="progress-row"><div>{name}</div><b>{value}</b>{prior !== undefined && <span>{prior}</span>}</div>;
}

export function StudyProgress({ db, now }: { db: Ledger; now: number }) {
	const [period, choose] = useState<Period>(7);
	const [currentOnly, toggle] = useState(false);
	const [picked, select] = useState<number>();
	const subject = currentOnly ? db.courses[db.active]!.id : undefined;
	const report = useMemo(() => studyProgress(db, now, period, subject), [db, now, period, subject]);
	const { today, start, current: c, prior: p, best, streak, undated } = report;
	const selected = picked ?? c.days[0]?.day ?? today;
	const day = c.days.find(d => d.day === selected);
	const gridStart = Math.max(start, today - 27);
	const grid = Array.from({ length: today - gridStart + 1 }, (_, i) => {
		const day = gridStart + i;
		const record = c.days.find(d => d.day === day);
		return { day, seconds: record?.seconds ?? 0, record };
	});
	const peak = Math.max(1, ...grid.map(item => item.seconds));
	const win = c.days.flatMap(d => d.checks).find(({ attempt: a }) => a.delayed && a.result === "independent");
	const change = c.seconds - (p?.seconds ?? 0);
	const comparison = period === 1 ? "yesterday" : "the previous " + period + " days";
	const old = undated.coachSide + undated.learnerSide;
	return <div className="study-progress" data-testid="progress">
		<style>{styles}</style>
		<div className="progress-head">
			<h1>Progress</h1>
			<select aria-label="Courses in progress" value={currentOnly ? "current" : "all"} onChange={e => { toggle(e.target.value === "current"); select(undefined); }}>
				<option value="all">All courses</option>
				<option value="current">This course</option>
			</select>
		</div>
		<div className="progress-periods" role="group" aria-label="Time period">
			{periods.map(([v, title]) => <button type="button" key={v} aria-pressed={period === v} onClick={() => { choose(v); select(undefined); }}>{title}</button>)}
		</div>
		<section className="progress-lead">
			<small>ELAPSED STUDY · {start === today ? label(today) : stamp(start) + " – " + label(today)}</small>
			<div className="progress-time">{clock(c.seconds)}</div>
			{p && <div className="progress-sub">{change ? clock(Math.abs(change)) + (change > 0 ? " more than " : " less than ") : "Same time as "}{comparison}</div>}
			<div className="progress-wins">
				<div><b>{c.active}</b>Active days</div><div><b>{streak}</b>Day streak</div><div><b>{best}</b>Best streak</div>
			</div>
			<p>{c.recovered.length ? <>You solved <b>{c.recovered[0]}</b> independently after an earlier struggle.</> :
                    win ? <>You recalled <b>{win.attempt.name}</b> independently on a later day.</> :
				c.passes ? <>You completed {count(c.passes, "skill check")} independently.</> :
				c.checks ? "Every attempt gives Coach more evidence for your next lesson." :
				"Check an answer with Coach to see which ideas you can explain on your own."}</p>
		</section>
		<section className="progress-journal">
			<h2>Study log</h2>
			{grid.length > 1 && <>
				<div className="progress-sub">{period === "all" && start < gridStart ? "Latest 28 days. " : ""}Tap a day to see your work.</div>
				<div className="progress-chart">
					{grid.map(({ day: d, seconds, record }) => <button type="button" key={d} data-day={d}
						aria-label={label(d) + " · " + clock(seconds) + " · " + count(record?.checks.length ?? 0, "skill check")}
						aria-pressed={selected === d} onClick={() => select(d)}>
						{grid.length <= 7 && <span>{weekday.format(dayDate(d))}</span>}
						<i><b style={{ height: seconds ? Math.max(2, Math.round(seconds / peak * 100)) + "%" : record ? "2px" : "0" }} /></i>
						<span>{dayDate(d).getUTCDate()}</span>
					</button>)}
				</div>
			</>}
			{c.days.length > 1 || selected < gridStart ?
				<select aria-label="Study date" value={selected} onChange={e => select(Number(e.target.value))}>
					{!day && <option value={selected}>{label(selected)}</option>}
					{c.days.map(d => <option key={d.day} value={d.day}>{label(d.day)} · {clock(d.seconds)}</option>)}
				</select> : <h3>{label(selected)}</h3>}
			{day ? <DayLog d={day} key={day.day}/> : <p className="progress-sub">No recorded work on this day.</p>}
		</section>
		<section className={p ? "progress-compare" : ""}>
			<h2>Learning evidence</h2>
			{p && <div className="progress-sub">Compared with {comparison} · {stamp(start - (today - start + 1))} – {stamp(start - 1)}</div>}
			<div className="progress-row progress-sub"><div>Measure</div><span>Selected</span>{p && <span>Prior</span>}</div>
			<Compare name="Study time" value={clock(c.seconds)} prior={p && clock(p.seconds)}/>
			<Compare name="Of which review" value={clock(c.review)} prior={p && clock(p.review)}/>
			<Compare name="Active days" value={c.active} prior={p?.active}/>
			<Compare name="Concepts checked" value={c.topics.size} prior={p?.topics.size}/>
			<Compare name="Of which mastered" value={c.mastered} prior={p?.mastered}/>
			{c.recovered.length>0&&<details><summary>Now solving independently · {c.recovered.length}</summary>
                <p>{c.recovered.join(" · ")}</p>
                <p className="progress-sub">Your latest check was independent after a miss or assisted attempt on an earlier day.</p></details>}
            <Compare name="Skill checks" value={c.checks} prior={p?.checks}/>
			<Compare name="Independent" value={ratio(c.passes, c.checks)} prior={p && ratio(p.passes, p.checks)}/>
			<Compare name="With help" value={c.assisted} prior={p?.assisted}/>
			<Compare name="To revisit" value={c.checks - c.assisted - c.passes} prior={p && p.checks - p.assisted - p.passes}/>
			<Compare name="Delayed recall" value={c.delayed ? c.retained + "/" + c.delayed : "—"} prior={p && (p.delayed ? p.retained + "/" + p.delayed : "—")}/>
			<p className="progress-sub">Delayed recall counts independent passes on later checks. A dash means there isn’t a sample yet.</p>
			<h2>With Coach</h2>
			<Compare name="Coach replies" value={c.coach} prior={p?.coach}/>
			<Compare name="Your messages" value={c.learner} prior={p?.learner}/>
			{c.coach>0&&<details><summary>Replies by activity</summary>
                {Array.from(c.days.flatMap(d=>d.messages).reduce((totals,{entry})=>{
                    if(entry.origin==="coach"){
                        const key=entry.activity||"Other";
                        totals.set(key,(totals.get(key)??0)+1);
                    }
                    return totals;
                },new Map<string,number>()),([activity,n])=><p key={activity}>{activity} · {n}</p>)}
            </details>}
            <Compare name="Photos submitted" value={c.photos} prior={p?.photos}/>
			<Compare name="Mocks finished" value={c.exams.length} prior={p?.exams.length}/>
			{c.exams.length > 0 && <details><summary>Mock scores</summary>{c.exams.map((e, i) => <p key={i}>{label(e.day)} · {e.course} · {e.name} · {e.percent === undefined ? "Pending" : e.percent + "%"}</p>)}</details>}
			<h2>Stopwatch</h2>
			<Compare name="Timed separately" value={clock(c.timerMs / 1000)} prior={p && clock(p.timerMs / 1000)}/>
			<Compare name="Sessions" value={c.timers} prior={p?.timers}/>
			<Compare name="Marks" value={c.marks} prior={p?.marks}/>
			<Compare name="Offers accepted" value={c.offers?c.accepted + "/" + c.offers:"—"} prior={p && (p.offers?p.accepted + "/" + p.offers:"—")}/>
		</section>
		{old > 0 && <p className="progress-sub">Earlier notebook · {undated.coachSide} Coach entries (including prompts), {undated.learnerSide} learner entries and {undated.photos} photos lack dates. These stay separate from dated totals.</p>}
		<details><summary>How the numbers work</summary>
			<p>Study time uses recorded exercise durations, including time away during an open exercise. Checking several skills in one answer counts its time once. Stopwatch time stays separate, on the date the timer started.</p>
			{db.courses.some(c=>c.uec)&&<p>The UEC time plan uses the larger of checked work time or stopwatch time for each day in Japan. See Learning map for the 150-hour total.</p>}
			<p>An active day includes recorded work, a check, a submitted message, a finished mock or stopwatch activity. Streaks use all available local dates for the selected courses. Yesterday’s streak continues through today.</p>
			<p>Coach replies exclude fixed prompts and system notices. Mastery uses shared evidence through the end of each period for the concepts checked in it.</p>
		</details>
	</div>;
}

const styles = `
.study .study-progress{font-variant-numeric:tabular-nums}
.study .study-progress img{max-width:100%}
.study .progress-head,.study .progress-periods{display:flex;gap:5px;justify-content:space-between;align-items:center}
.study .progress-head select{width:auto;font-size:14px}
.study .progress-periods button{flex:1;padding:6px 1px;font-size:13px}
.study .progress-lead{background:linear-gradient(120deg,#183e40,#142d36);border:1px solid #296158;padding:16px}
.study .progress-time{font-weight:650;font-size:36px;line-height:1.25;margin:3px 0}
.study .progress-wins{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;border-block:1px solid #36565a;padding:12px 0;margin:12px 0;color:#bddbd9;font-size:13px}
.study .progress-wins b{display:block;color:#eff7f7;font-size:21px}
.study .progress-sub{font-size:14px;color:#b8d1d6;line-height:1.5}
.study .study-progress h2{font-size:18px;margin:18px 0 8px}
.study .study-progress h2:first-child{margin-top:0}
.study .study-progress h3{font-size:16px;margin:12px 0 4px}
.study .study-progress p{font-size:15px;margin:8px 0}
.study .progress-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,32%);border-bottom:1px solid #284149;gap:5px;font-size:14px;padding:8px 0;align-items:center}
.study .progress-compare .progress-row{grid-template-columns:minmax(0,1fr) repeat(2,minmax(0,25%))}
.study .progress-row b,.study .progress-row span{text-align:right}
.study .progress-row span{color:#b8d1d6}
.study .progress-chart{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));margin:12px 0;gap:6px 3px}
.study .progress-chart button{display:flex;flex-direction:column;align-items:stretch;justify-content:flex-end;background:#0f1e25;border-color:transparent;border-radius:8px;padding:3px;gap:4px;height:62px;font-size:12px}
.study .progress-chart button:has(span:first-child){height:106px}
.study .progress-chart button span:first-child{margin-bottom:auto}
.study .progress-chart button i{display:flex;align-items:flex-end;flex:1;min-height:0}
.study .progress-chart button b{width:100%;background:#70e6cb;border-radius:3px}
.study .progress-chart button[aria-pressed=true]{background:#264b4e;border-color:#73efd5;color:white}
.study .progress-chart button span{overflow:hidden;white-space:nowrap;flex-shrink:0;text-overflow:ellipsis}
.study .study-progress section details{padding:0;border:0;border-top:1px solid #365059;border-radius:0;margin:4px 0}
.study .study-progress section summary{font-size:15px}
.study .study-progress section summary span{display:block;color:#c2d9de;font-size:13px;padding-left:17px}
`;
