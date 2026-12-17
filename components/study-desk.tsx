"use client";

import { useState } from "react";
import { ArrowUp, BookOpen, CalendarDays, ChartNoAxesCombined, ClipboardCheck, History, House, Puzzle, Route } from "lucide-react";
import type { StudyEntry } from "../src/core/android-study/engine";
import { CoachPanel } from "./study-coach-panel";
import { PhotoStrip } from "./work-photos";

const tabs = [
	["Today", House], ["Progress", ChartNoAxesCombined], ["Map", Route],
	["Exam", ClipboardCheck], ["Plugins", Puzzle], ["Plan", CalendarDays],
] as const;
export function StudyNavigation({tab, oral, go}: {tab: string; oral: boolean; go: (name: string) => void}) {
	return (
		<nav aria-label="Study">
			{tabs.filter(([title]) => !oral || title === "Today" || title === "Plan").map(([name,Icon]) => (
				<button type="button" key={name} aria-pressed={tab===name} onClick={()=>go(name)}>
					<Icon aria-hidden size={20} strokeWidth={tab===name?2.3:1.8} />
					{name}
				</button>
			))}
		</nav>
	);
}

// Rendering an entire semester of Markdown and notebook pages on every
// keystroke can exhaust a mobile WebView. Only mount the visible history.
export function ExchangeHistory({history}: {history: StudyEntry[]}) {
	const [expanded, expand] = useState(false);
	const [count, show] = useState(8);
	const end = history.length - 1;
	const start = Math.max(0, end-count);
	if (end < 1) return null;
	return (
		<details className="exchanges" onToggle={e=>expand(e.currentTarget.open)}>
			<summary><History aria-hidden size={17}/>Previous exchanges <span>{end}</span></summary>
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
