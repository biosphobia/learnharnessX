"use client";

import { useState } from "react";
import { ArrowUp, BookOpen, CalendarDays, ChartNoAxesCombined, ClipboardCheck, History, House, Puzzle, Calculator, Atom, Braces, Languages, Shuffle, ChevronDown } from "lucide-react";
import type { StudyEntry } from "../src/core/android-study/engine";
import { CoachPanel } from "./study-coach-panel";
import { PhotoStrip } from "./work-photos";

import { effectiveSubject, units, type SubjectFocus } from "../src/core/android-study/adaptive";
import type { UECProgress } from "../src/core/android-study/uec";
import { ratings, numericConfidence } from "../src/core/android-study/confidence";

const tabs = [
	["Today", House], ["Progress", ChartNoAxesCombined],
	["Exam", ClipboardCheck], ["Plugins", Puzzle], ["Plan", CalendarDays],
] as const;
export function StudyNavigation({tab, oral, go}: {tab: string; oral: boolean; go: (name: string) => void}) {
	return (
		<nav aria-label="Study">
			{tabs.filter(([title]) => !oral || title === "Today" || title === "Plan").map(([name,Icon]) => (
				<button type="button" key={name} aria-pressed={tab===name || (tab==="Map" && name==="Progress")} onClick={()=>go(name)}>
					<Icon aria-hidden size={20} strokeWidth={tab===name?2.3:1.8} />
					{name}
				</button>
			))}
		</nav>
	);
}

// Rendering an entire semester of Markdown and notebook pages on every
// keystroke can exhaust a mobile WebView. Only mount the visible history.
function ExchangeHistory({history,end}: {history: StudyEntry[];end:number}) {
	const [expanded, expand] = useState(false);
	const [count, show] = useState(8);
	const start = Math.max(0, end-count);
	if (end < 1) return null;
	return (
		<details className="exchanges" onToggle={e=>expand(e.currentTarget.open)}>
			<summary><History aria-hidden size={17}/>Earlier messages <span>{end}</span></summary>
			{expanded && <>
				{start>0 && <button onClick={()=>show(count+8)}><ArrowUp size={16}/> Earlier messages</button>}
				{history.slice(start,end).map((h,i) => (
					<div className="exchange" key={i+start}>
						<small>{h.speaker}{h.atMs!=null?" · "+new Date(h.atMs).toLocaleString():""}</small>
						{h.speaker==="Coach"?<CoachPanel text={h.text}/>:<p>{h.text}</p>}
						{h.photo && <img loading="lazy" alt="Paper working" src={h.photo} />}
						<PhotoStrip photos={h.photos}/>
					</div>
				))}
			</>}
		</details>
	);
}

export function DeskTitle({version}:{version:string}) {
	return <strong><span className="desk-logo"><BookOpen aria-hidden size={19} strokeWidth={2.1}/></span>Coach<small className="version">{version}</small></strong>;
}

const focusOptions = [
	["M", "Math", Calculator], ["P", "Physics", Atom], ["I", "Informatics", Braces],
	["J", "Japanese", Languages], ["auto", "Mixed", Shuffle],
] as const;

export function SubjectPicker({progress, blocked, change}: {
	progress: UECProgress;
	blocked: boolean;
	change: (code: SubjectFocus) => void;
}) {
	const value = effectiveSubject(progress);
	const [,label,Icon] = focusOptions.find(([code])=>code===value)!;
	return <label className="focus-picker">
		<Icon size={18} aria-hidden/>
		<span>{label}</span><ChevronDown size={17} aria-hidden/>
		<select value={value} disabled={blocked} aria-label="Study subject"
			onChange={ev=>change(ev.target.value as SubjectFocus)}>
			{focusOptions.map(([code, name])=><option key={code} value={code}>{name}</option>)}
		</select>
	</label>;
}

const certainty = ["Guessing", "Unsure", "Somewhat sure", "Fairly sure", "Certain"];
export function ConfidenceScale({value, rate}: {value:string; rate:(value:string)=>void}) {
	const selected = numericConfidence(value);
	return <div className="confidence" role="group" aria-label="Confidence from 1 to 5">
		<div className="confidence-title">
			<span>Confidence</span>
			<span aria-live="polite">{selected ? certainty[Number(selected)-1] : "Optional"}</span>
		</div>
		<div className="confidence-options">
			{ratings.map((n,i)=><button type="button" key={n} aria-pressed={selected===n}
				aria-label={n+" of 5, "+certainty[i]} onClick={()=>rate(selected===n ? "Unrated" : n)}>{n}</button>)}
		</div>
	</div>;
}

export function GuidedReply({text, directive}: {text:string; directive?: UECProgress["directive"]}) {
	if (!directive) return <CoachPanel text={text}/>;
	const {task,unit,reason} = directive;
	const title = units.get(unit)?.title;
	// Stored messages are plain text on both devices. Only split an exact
	// trailing assignment. Embedded math and figure fences stay together.
	const suffix = "\n\n" + task;
	const separate = text.endsWith(suffix);
	const reminder = !text.includes(task);
	return <>
		{separate && <CoachPanel text={text.slice(0,-suffix.length)}/>}
		{separate && <h3 className="next-step">Your turn</h3>}
		<CoachPanel text={separate ? task : text}/>
		<details className="task-notes" key={unit+task}>
			<summary>{reminder ? "Current task" : "Why this task?"}</summary>
			{title && <strong>{title}</strong>}
			{reminder && <CoachPanel text={task}/>}
			<CoachPanel text={reason}/>
		</details>
	</>;
}

// Keep recent turns in place as the conversation grows. Older images and
// long explanations only mount when explicitly requested.
export function EarlierTurns({history, start}: {history:StudyEntry[]; start:number}) {
	return <>
		<ExchangeHistory history={history} end={start}/>
		{history.slice(start, -1).map((entry,i)=>{
			const key = start+i;
			if (entry.origin==="action") return null;
			if (entry.speaker==="Coach") return <section key={key} className="previous-coach">
				<span className="caption"><BookOpen size={16} aria-hidden/>Coach</span>
				<CoachPanel text={entry.text}/>
			</section>;
			const prefix = entry.activity && entry.activity+" · ";
			const label = prefix && entry.text.startsWith(prefix) ? entry.text.slice(prefix.length) :
				entry.text === entry.activity ? "" : entry.text;
			const count = (entry.photos?.length??0) + Number(!!entry.photo);
			return <div key={key} className="your-message">
				<small>{entry.activity==="Ask" ? "Your question" : "You"}</small>
				{label && (label.length<=300 ? <p>{label}</p> : <details><summary>Read your answer</summary><p>{label}</p></details>)}
				{count>0 && <details><summary>{count} {count===1?"page":"pages"} attached</summary>
					{entry.photo && <img loading="lazy" alt="Paper working" src={entry.photo}/>}
					<PhotoStrip photos={entry.photos}/>
				</details>}
			</div>;
		})}
	</>;
}
