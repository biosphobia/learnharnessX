"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { forecast, left, level, plan, type Ledger } from "../src/core/android-study/engine.ts";
import { SwitchDevices, ToolView } from "./study-mobile";
import {UECBudget, UECCard} from "./uec-plan";
import {effectiveSubject, focusedSkill} from "../src/core/android-study/adaptive";
import { ChatGPTConnection } from "./settings/chatgpt-connection";
import { useSettingsDialog } from "./settings/settings-dialog";
import {CoachPanel, diagnosticBlanks} from "./study-coach-panel";
import {QuickCheck} from "./study-quick-check";
import {activeQuickCheck} from "../src/core/android-study/quick-checks";
import {PhotoStrip, WorkPhotos} from "./work-photos";
import type {TaggedPhoto} from "../src/core/android-study/photos";
import {StudyStopwatch} from "./study-stopwatch";
import {current as activeRun, pendingOffer} from "../src/core/android-study/stopwatch";
import {StudyProgress} from "./study-progress";

import {ArrowDownUp, ArrowUp, BookOpen, ChevronDown, ListChecks, LoaderCircle, PenLine, Search, Settings, X} from "lucide-react";
import coach from "../src/core/android-study/version.json";
import {ConfidenceScale, DeskTitle, EarlierTurns, GuidedReply, StudyNavigation, SubjectPicker} from "./study-desk";
import { confidenceLabel } from "../src/core/android-study/confidence";
import {usePracticeDraft} from "./use-practice-draft";
import "./study-desk.css";

function revealSection(id:string) {
 const el=document.getElementById(id);
 if(!el)return;
 const timer=document.querySelector(".study .timing");
 const offset=timer && getComputedStyle(timer).position==="sticky"?timer.getBoundingClientRect().height:0;
 el.closest(".study")?.scrollBy({top:el.getBoundingClientRect().top-offset-12,behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
}
type Body = Record<string, unknown> | FormData;
type Meta = { chats: { id: string; title: string }[]; models: string[] };
export default function AndroidStudy() {
	const settings = useSettingsDialog();
	const [sync, setSync] = useState(false),
		[query, search] = useState(""),
		[brief, describe] = useState(""),
		[target, change] = useState<string>(),
		[opened, open] = useState<string>(),
		[suggest, toggle] = useState(true),
		[offer, propose] = useState<{ pluginPrompt: string; pluginWhy: string }>();
	const [lastEffort,setLastEffort] = useState<string>();
	const [examPhotos,setExamPhotos]=useState<TaggedPhoto[]>(),
  [processing,processPhotos]=useState(false),
		[message, note] = useState("");
	const [db, set] = useState<Ledger>(),
		[meta, setMeta] = useState<Meta>({ chats: [], models: [] }),
		[tab, show] = useState("Today"),
		[busy, wait] = useState(false),
		[error, warn] = useState(""),
		[paper, pick] = useState(""),
		[draft, edit] = useState(""),
		[now, tick] = useState(Date.now);

 const lock = useRef(false),
		root = useRef<HTMLDivElement>(null);
	const c = db?.courses[db.active],
		e = c?.exams.at(-1),
		running = e && !e.end,
        oral=c?.uec?.oral;
 const {answer,type,photos,setPhotos,confidence,rate,status,restore,clear} = usePracticeDraft(c);
 const photo=photos.length>0;
 const hasDraft=!!answer || photo || confidence!=="Unrated";
 const [firstTurn,setFirstTurn]=useState(0);
 // When a reply arrives, keep earlier turns above it. Only follow a new
 // reply if the learner has not scrolled back to read while Coach worked.
 const nextScroll=useRef<number | "reply" | null>(null);
 const savedScroll=useRef(new Map<string,number>());
 useLayoutEffect(()=>{
  const target=nextScroll.current;
  nextScroll.current=null;
  const host=root.current;
  if (!host || target===null)return;
  if (target!=="reply") { host.scrollTop=target; return; }
  const card=document.getElementById("question");
  if (!card)return;
  const timer=host.querySelector(".timing");
  const top=host.getBoundingClientRect().top+
   (timer && getComputedStyle(timer).position==="sticky" ? timer.getBoundingClientRect().height : 0)+10;
  const delta=card.getBoundingClientRect().top-top;
  if(delta < -2 || delta > host.clientHeight*.28) host.scrollTop+=delta;
 },[tab,db]);

	function go(t: string) {
		if (t===tab) return;
		savedScroll.current.set(tab,root.current?.scrollTop??0);
		nextScroll.current=savedScroll.current.get(t)??0;
		show(t);
        tick(Date.now());
        setSync(false);
	}
	async function send(body?: Body, dest?: string) {
		if (lock.current||processing) return;
        if(body)note("");
		if (
			body &&
			!(body instanceof FormData) &&
			(answer || photo) &&
			(body.op === "new" || (body.op === "turn" && !["Ask", "Hint", "Check my work"].includes(String(body.action)))) &&
			!confirm("Leave your unsent response and start a different task?")
		)
			return;
		const scrollAtSend=root.current?.scrollTop??0;
		lock.current = true;
		wait(true);
		warn("");
		try {
			const form = body instanceof FormData;
			const res = await fetch(
				body instanceof FormData && body.get("kind") === "handoff" ? "/api/android-study/import" : "/api/android-study",
				body
					? {
							method: "POST",
							headers: {
								"x-study-revision": String(db?.revision),
								...(form ? {} : { "content-type": "application/json" }),
							},
							body: form ? body : JSON.stringify(body),
						}
					: { cache: "no-store" },
			);
			const result = await res.json().catch(()=>{throw Error(res.status===413?"The upload is too large. Choose fewer pages or crop the paper.":"Coach lost the connection. Your answer is still here. Try again.")});
			if (!res.ok) throw Error(result.error);
			if (result.tested) {
				note("Text reply received from " + result.model + ". No study data sent.");
				return true;
			}
			if(result.effort)setLastEffort(result.effort);
			const next: Ledger = result.db,
				active = next.courses[next.active]!,
				exam = active.exams.at(-1);
			if (!body) {
                setMeta({ models: result.models, chats: result.chats });
                restore(result.draft, active);
                toggle(next.pluginSuggestions ?? (localStorage.getItem("studySuggestions")!=="off"));
            }
            if(body && !form && body.op==="suggestions")toggle(next.pluginSuggestions!==false);
			if (body && !form && body.op === "tool") {
				describe("");
				change(undefined);
				search("");
				open(result.selected);
				if (body.mode==="build" && answer.trim().toLowerCase().startsWith("/plugin ")) type("");
				propose(undefined);
			}
			if (result.imported || (body && !form && ["turn","select","new","uec","oral","oralStop"].includes(String(body.op))))
				propose(result.offer);
			if (result.imported) {
				setSync(false);
				describe("");
				change(undefined);
				open(undefined);
				clear(active);
                pick("");
				note(
					(result.duplicate ? "Already up to date · " : "Notebook loaded · ") +
						next.courses.length +
						" subjects · " +
						Math.floor(next.work.reduce((n, w) => n + w.seconds, 0) / 60) +
						" min recorded",
				);
				show(exam && exam.percent === undefined ? "Exam" : "Today");
			}
			if(result.imported||!body||exam?.index!==e?.index||exam?.end||(!form&&body.op==="move"&&body.photos!==undefined)){
    // A tag can be edited while an earlier autosave is in flight.
    setExamPhotos(current=>!form&&body?.op==="move"&&!exam?.end&&exam?.index===e?.index&&current!==body.photos?current:undefined);
   }
   if (result.imported || !body || (!form && !["move","timer","uecBudget"].includes(String(body.op))) || exam?.index !== e?.index || exam?.end)
				edit(exam?.items[exam.index]?.answer ?? "");
			if (body && !form && ["new","select","turn","uec","oral","oralStop"].includes(String(body.op))) {
                clear(active);
				pick("");
			}
			set(next);
			tick(Date.now());
			if (exam && !exam.end && tab !== "Exam") go("Exam");
            else if (exam && !form && body?.op==="move" && (e?.index!==exam.index || exam.end)) go("Exam");
			else if (dest) go(dest);
			else if (!body) show(exam && exam.percent === undefined ? "Exam" : active.goal ? "Today" : "Plan");
			const last = Math.max(0,active.history.length-1);
			const op = body && !form ? body.op : undefined;
			if (!body || result.imported || !c || active.id!==c.id ||
				["uec","oral","oralStop","select","new"].includes(String(op)) ||
				(body && !form && op==="turn" && (body.subjectFocus || !!c.uec?.oral!==!!active.uec?.oral ||
					(c.uec && !c.uec.checked.includes(0) && active.uec?.checked.includes(0))))) {
				savedScroll.current.clear();
				setFirstTurn(last);
				nextScroll.current=0;
			} else if (op==="turn" && dest==="Today" && last!==c.history.length-1) {
				// Bounded window for long sessions with notebook photos.
				setFirstTurn(start=>Math.max(start,last-8));
				if (tab!=="Today" || (root.current?.scrollTop??0)>=scrollAtSend-90) nextScroll.current="reply";
			}
   return true;
		} catch (x) {
			warn(x instanceof Error ? x.message : "Could not save.");
		} finally {
			lock.current = false;
			wait(false);
		}
	}
	useEffect(() => {

		void send();
	}, []);
	useEffect(() => {
		const refresh = () => {
			if (document.visibilityState !== "visible") return;
			tick(Date.now());
			fetch("/api/android-study?models=1", { cache: "no-store" })
				.then((r) => (r.ok ? r.json() : undefined))
				.then((data) => {
					if (data?.models) setMeta((m) => ({ ...m, models: data.models }));
				})
				.catch(() => {});
		};
		refresh();
		window.addEventListener("focus", refresh);
		window.addEventListener("coach-connected",refresh);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			window.removeEventListener("focus", refresh);
			window.removeEventListener("coach-connected",refresh);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, []);
	function move(index: number, submit = false) {
		return send({ op: "move", index, answer: draft, photos:examPhotos, submit });
	}
	useEffect(() => {
		if (!running && !oral && !c?.uec) return;
		const id = setInterval(() => tick(Date.now()), running || oral ? 500 : 30000);
		return () => clearInterval(id);
	}, [running,oral,c?.uec]);
	// At expiry the server refuses further edits. Submit explicitly so that
	// merely opening a device left behind never creates a conflicting revision.
	useEffect(() => {
		if (!running || busy || processing || error || !left(e,Date.now()) || (examPhotos===undefined && draft === e.items[e.index]?.answer)) return;
		const urgent = left(e,Date.now()) <= 4 || examPhotos!==undefined && examPhotos.length !== (e.items[e.index]?.photos?.length??0);
        const id = setTimeout(() => void move(e.index), urgent?0:300);
		return () => clearTimeout(id);
	}, [draft, examPhotos, busy, processing, running, error, e]);
	if (!db || !c)
		return (
			<div className="study">

				<main>
					<a href="/?sessions=1">← Sessions</a>
					<p>{error || "Opening study plan…"}</p>
				</main>
			</div>
		);
	const p = plan(db, now),
		latest = c.history.at(-1),
        suggestedMinutes = pendingOffer(c),
		pending = e && e.percent === undefined;
	const tools = db.tools ?? [],
		activeTool = tools.find((t) => t.id === opened);
	function tool(mode: string, id?: string, prompt?: string) {
		void send({ op: "tool", mode, id, prompt });
	}
	function turn(action: string, more: Record<string, unknown> = {}) {
		if (
			!pending &&
			!c?.quiet &&
			["Ask", "Check my work"].includes(action) &&
			answer.trim().toLowerCase().startsWith("/plugin ")
		) {
			const request = answer.trim().slice(8);
			describe(request);
			change(undefined);
			go("Plugins");
			tool("build", undefined, request);
			return;
		}
		void send(
			{
				op: "turn",
				suggest,
				action,
				photos: photo && ["Check my work", "Ask", "Hint"].includes(action) ? photos : undefined,
				answer: ["Check my work", "Ask", "Hint"].includes(action) ? answer : "",
				confidence,
				...more,
			},
			["Mock", "Mark"].includes(action) ? "Exam" : "Today",
		);
	}
	const button = (action: string, main = false, label = action) => (
		<button key={action} className={main ? "go" : ""} disabled={["Check my work","Ask"].includes(action)&&!answer.trim()&&!photo} onClick={() => turn(action)}>
			{label}
		</button>
	);
	const paperInput = <WorkPhotos key={running?"mock"+e.index:"practice"+c.id}
   photos={running?(examPhotos??e.items[e.index]!.photos??[]):photos}
   change={running?setExamPhotos:setPhotos}
   disabled={!!(running && !left(e,now))} loading={processing} processing={processPhotos}
   legacy={!!(running&&e.items[e.index]!.photo)}/>;
 const quick = tab==="Today" && !pending ? activeQuickCheck(c) : undefined;
 const replyInput = <>
   <textarea rows={3} maxLength={20000} aria-label="Your answer"
     lang={oral?"ja":undefined}
     placeholder={oral?"日本語で説明してください…":c.quiet?"Show your steps or attach your working.":quick?"Optional working or question":"Show your steps, ask a question or tell Coach where to go next."}
     value={answer} onChange={ev=>type(ev.target.value)}/>
   <div className="reply-tools">
     {paperInput}
     {!c.quiet && !quick && button("Hint")}
   </div>
 </>;
 const seconds = e ? left(e, now) : 0;
 const dirtyExam=!!running && (examPhotos!==undefined || draft!==e.items[e.index]?.answer);
 const expiredDraft=!!running && !seconds && dirtyExam;
 const visibleTools=tools.filter(t=>query.toLowerCase().trim().split(/\s+/).every(w=>
   [t.current.title,t.current.summary,t.current.prompt].join(" ").toLowerCase().includes(w)));
 const written=tab==="Today" && !oral && !!c.uec;
 const diagnosed=!!c.uec?.checked.includes(0);
 const focused=written && diagnosed && !pending;
 const focus=c.uec && effectiveSubject(c.uec);
 const plannedRecall=focus ? p.picks.filter(id=>focusedSkill(db,c,focus,id)) : p.picks;
 const routeCard=!pending && (tab==="Map" || (tab==="Plan" && (!c.uec || oral)) || (tab==="Today" && oral)) &&
  <UECCard key={c.id} db={db} now={now} blocked={hasDraft||busy} send={send}/>;
 const timer=<StudyStopwatch question={running?e.index+1:undefined} key={"timer-"+c.id} timer={c.timer} busy={busy||processing} send={send}/>;
 const ticking=!!activeRun(c.timer);
	const topic = (id: string) => {
		const s = db.skills[id]!,
			last = s.attempts.at(-1);
		return (
			<details key={id}>
				<summary>
					{s.name} · {level(s)}
				</summary>
				<p>{s.needs.length ? "Builds on " + s.needs.map((x) => db.skills[x]?.name).join(", ") : "Foundation"}</p>
				{s.due && <small>Recall · {new Date(s.due).toLocaleString()}</small>}
				{last && <p>{last.repair}</p>}
				{s.attempts
					.slice(-8)
					.reverse()
					.map((a, i) => (
						<section key={i}>
							<small>
								{new Date(a.at).toLocaleDateString()} · {a.result} · {confidenceLabel(a.confidence)}
							</small>
							<CoachPanel text={a.evidence}/>
							<p>{a.error}</p>
							<small>{a.dimensions.join(" · ")}</small>
						</section>
					))}
			</details>
		);
	};
	return (
		<div className={running ? "study" : "study with-navigation"} ref={root}>

			<main>
				<header className="head">
					<DeskTitle version={process.env.NEXT_PUBLIC_COACH_VERSION || coach.version}/>
                    <button aria-expanded={sync} onClick={()=>setSync(!sync)}><ArrowDownUp size={16}/>Sync</button>
                    {!running&&<button aria-label="Settings" className="settings-btn" onClick={()=>settings.open("keys")}><Settings size={20}/></button>}
                </header>
				{sync && (
					<SwitchDevices revision={db.revision}
						blocked={busy || processing || examPhotos!==undefined || !!(running && draft !== e.items[e.index]!.answer) || hasDraft}
						load={(f) => void send(f)}
					/>
				)}
				{activeTool && !pending && !c.quiet && <ToolView item={activeTool} close={() => open(undefined)} />}
				{message && <div className="notice" role="status">{message}<button className="compact" aria-label="Dismiss message" onClick={()=>note("")}><X size={18}/></button></div>}
				<fieldset disabled={processing||(busy && !running)}>
					{!running && (
						<>
							{(!c.uec || tab==="Plan") && <div className="topic-row">
                                <select aria-label="Course" value={db.active} disabled={hasDraft||!!oral}
                                  onChange={ev=>send({op:"select",index:+ev.target.value},"Today")}>
                                    {db.courses.map((s,i)=>(
                                        <option value={i} key={s.id}>{s.uec?"UEC 2027 · "+s.target*5+"/500 target":s.goal||"New subject"}</option>
                                    ))}
                                </select>
                                <ChevronDown size={18} aria-hidden/>
                            </div>}
                            <StudyNavigation tab={tab} oral={!!oral} go={go}/>
						</>
					)}
					{error && (
						<div role="alert" className="notice">
							{error}
                            <button className="compact" aria-label="Dismiss error" onClick={()=>warn("")}><X size={18}/></button>
                        </div>
					)}
					{busy && !running && (
						<div className="notice" role="status">
							<LoaderCircle aria-hidden className="spin" size={18}/> Saving or waiting for Coach…
						</div>
					)}
					{(tab==="Today"||tab==="Exam") && (!focused || ticking) && timer}
					{focused && c.uec && <>
						<div className="lesson-tools">
							<SubjectPicker progress={c.uec} blocked={hasDraft||c.quiet||busy||processing}
								change={subjectFocus=>turn("Continue",{subjectFocus})}/>
							{!ticking && timer}
						</div>
						{hasDraft && !quick && <div className="switch-hint">Send or clear your draft to switch subjects.</div>}
					</>}
					{written && !pending && <UECBudget key={c.id} db={db} now={now} send={send}/>}
					{(tab==="Progress" || tab==="Map") && <div className="progress-tabs" role="group" aria-label="Progress views">
						<button aria-pressed={tab==="Progress"} onClick={()=>go("Progress")}>Activity</button>
						<button aria-pressed={tab==="Map"} onClick={()=>go("Map")}>Learning map</button>
					</div>}
					{tab==="Progress"&&<StudyProgress db={db} now={now}/>}
					{routeCard}
     {tab === "Today" && (
						<>
							{!oral&&!c.uec&&<section className="summary">
								<small>
									{p.days === null ? "SELF-PACED" : p.days > 0 ? p.days + " DAYS LEFT" : "TARGET DATE REACHED"} ·{" "}
									{c.target}% TARGET
								</small>
								<div className="metrics">
									{[
										["Today", p.minutes],
										["Review", p.review],
										["Advance", Math.max(0, p.minutes - p.review)],
									].map(([label, value]) => (
										<div key={label}>
											<small>{label}</small>
											{value} <small style={{ display: "inline" }}>min</small>
										</div>
									))}
								</div>
								<small>
									{p.picks.length} of {p.due.length} due skills fit today’s review
								</small>
								{!pending && p.next[0] && <p>Next · {p.next[0].name}</p>}
							</section>}
							{pending ? (
								<button onClick={() => go("Exam")}>Finish mock</button>
							) : !c.goal ? (
								<button onClick={() => go("Plan")}>Set goal</button>
							) : (
								<>
									{latest && <EarlierTurns key={c.id} history={c.history} start={firstTurn}/>}
									{latest ? (
                                        <section className="lesson-panel" id="question">
                                            <div className="panel-top">
                                              <span className="caption"><BookOpen size={17}/>
                                                {latest.speaker==="Coach"?"Coach":"Your message"}
                                                {c.quiet?" · Independent":c.exercise?.review?" · Recall":""}
                                                {written&&c.uec?.directive&&latest.text.includes(c.uec.directive.task)?" · "+c.uec.directive.minutes+" min":""}
                                              </span>
                                              <button className="compact" onClick={()=>revealSection("answer")}><PenLine size={15}/>Answer</button>
                                            </div>
                                            {suggestedMinutes!==undefined&&(
             <div className="clock-offer" title="You can keep working past the target." role="group" aria-label="Optional timer for this question">
              <span>Try a timed attempt?</span>
              <button type="button" className="go" onClick={()=>void send({op:"timer",mode:"accept"})}>Start {suggestedMinutes} min</button>
              <button type="button" onClick={()=>void send({op:"timer",mode:"dismiss"})}>No thanks</button>
             </div>
            )}
            <GuidedReply text={quick?.body ?? latest.text} directive={written ? c.uec?.directive : undefined}/>
										</section>
									) : (
										<p>Start with a diagnostic. Show the steps you trust and flag anything you’re unsure about.</p>
									)}
									{offer && !c.quiet && suggest && (
										<section>
											<small>INTERACTIVE PRACTICE</small>
											<p>{offer.pluginWhy}</p>
											<button
												onClick={() => {
													describe(offer.pluginPrompt);
													change(undefined);
													go("Plugins");
												}}
											>
												Review suggestion
											</button>{" "}
											<button onClick={() => propose(undefined)}>Dismiss</button>
										</section>
									)}
									{latest && (
                                        <section className="answer-card" id="answer">
                                            {quick ? <>
                                                <div className="reply-top">
                                                    <span className="caption"><ListChecks size={18}/>Quick check</span>
                                                    <button className="compact" onClick={()=>turn("Hint")}>Hint</button>
                                                </div>
                                                <QuickCheck key={c.id+":"+c.history.length} options={quick.options} answer={answer} type={type} pages={photos.length}>
                                                    {replyInput}
                                                </QuickCheck>
                                            </> : <>
                                                <div className="reply-top">
                                                    <span className="caption"><PenLine size={17}/>{c.quiet?"Your answer":"Your reply"}</span>
                                                    <button className="compact" onClick={()=>revealSection("question")}><ArrowUp size={15}/>Question</button>
                                                </div>
                                                {replyInput}
                                            </>}
                                            <ConfidenceScale value={confidence} rate={rate}/>
                                            <div className="line submit-row">
                                                {oral?<button className="go" disabled={!answer.trim()&&!photo} onClick={()=>turn("Check my work")}>{oral.step===2?"Finish and grade":"Submit explanation"}</button>:button("Check my work",true)}
                                                {c.uec&&!c.uec.checked.includes(0)&&!answer&&!photo&&<button onClick={()=>type(diagnosticBlanks)}>Fill in gaps</button>}
                                                {!c.quiet && button("Ask",false,"Ask Coach")}
                                            </div>
                                            {(status||hasDraft)&&<div className="draft-row">
                                                <span role="status">{status}</span>
                                                {hasDraft&&<button className="compact" onClick={()=>{if(confirm("Discard this unsent answer and its photos?"))clear(c)}}>Discard draft</button>}
                                            </div>}
                                        </section>
                                    )}
                                    {!oral && !c.quiet && <>
									{!c.uec && !latest && button("Begin",true)}
									<details className="practice-options">
										<summary>Practice options</summary>
										<div className="line">
											{!c.uec && latest && button("Continue")}
											{!c.uec && p.due.length > 0 && button("Extra review")}
										</div>
										<div className="line">
											{[
												"Teach Coach",
												"Find a counterexample",
												"Compare solutions",
												"Independent problem",
												"Map prerequisites",
											].map((a) => button(a))}
										</div>
									</details>
                                    </>}
								</>
							)}
						</>
					)}
					{tab === "Map" && (
						<>
							{!c.uec && <h1>Learning map</h1>}
							{!c.uec&&<section>
								<h2>
									{!c.route.length
										? "Map your goal"
										: p.capacity === null
											? "Self-paced"
											: p.workload > p.capacity
												? "Time is tight"
												: "Within budget"}
								</h2>
								<p>
									About {p.workload} minutes of learning left
									{p.capacity !== null ? " · " + p.capacity + " available before the deadline" : ""}.
								</p>
								<p>
									Next up ·{" "}
									{p.next
										.slice(0, 3)
										.map((s) => s.name)
										.join(", ") || "No open prerequisites"}
								</p>
								{button("Map prerequisites")}
							</section>}
							<h2>Planned recall</h2>{!plannedRecall.length&&<p className="subtle">No recall scheduled right now.</p>}
							{plannedRecall.map(topic)}
							<h2>{c.uec?"All UEC skills":"Current subject"}</h2>{!c.route.length&&<p className="subtle">Complete a check with Coach to start your skill map.</p>}
							{c.route.map(topic)}
						</>
					)}
					{tab === "Plugins" &&
						(pending || c.quiet ? (
							<p>Finish independent work before using plugins.</p>
						) : (
							<>
								<h1>Plugins</h1>
								<div className="tools-query"><Search aria-hidden size={18}/><input aria-label="Search saved plugins" placeholder="Search saved plugins" value={query} onChange={ev=>search(ev.target.value)}/></div>
                                {!visibleTools.length&&<p className="subtle">No matching tools. Try another search or describe what you need below.</p>}
                                {visibleTools.map(t=>(
                                        <section key={t.id} className="tool-card">
                                            <small>VERSION {t.version}</small>
											<h2>{t.current.title}</h2>
											<p>{t.current.summary}</p>
											<div className="line">
												<button className="go" onClick={() => open(t.id)}>
													Open
												</button>
												<button
													onClick={() => {
														change(t.id);
														describe("");
														document.getElementById("builder")?.scrollIntoView();
													}}
												>
													Edit
												</button>
												{t.previous && <button onClick={() => tool("restore", t.id)}>Restore</button>}
												<button
													onClick={() => {
														if (confirm("Remove " + t.current.title + "?")) tool("remove", t.id);
													}}
												>
													Delete
												</button>
											</div>
										</section>
									))}
								<section id="builder">
									<h2>{target ? "Edit " + tools.find((t) => t.id === target)?.current.title : "Build a plugin"}</h2>
									<textarea
										rows={3}
										maxLength={4000}
										value={brief}
										placeholder="Explore how slope changes as two points move"
										onChange={(e) => describe(e.target.value)}
									/>
									<p>Exact matches reopen for free. Creating or editing uses your selected Coach model.</p>
									<button className="go" disabled={!brief.trim()} onClick={() => tool("build", target, brief)}>
										{target ? "Apply edit" : "Build or reuse"}
									</button>
									{target && (
										<button
											onClick={() => {
												change(undefined);
												describe("");
											}}
										>
											Cancel edit
										</button>
									)}
								</section>
								<label>
									<input
										type="checkbox"
										checked={suggest}
										onChange={(ev) => {
											void send({op:"suggestions",enabled:ev.target.checked});
											propose(undefined);
										}}
									/>{" "}
									Let Coach suggest a plugin when it helps
								</label>
							</>
						))}
					{tab === "Plan" && (
						<>
							{!c.goal && !sync && (
								<section>
									<small>CONTINUE FROM IPAD</small>
									<p>Import your notebook before creating a separate plan.</p>
									<button
										onClick={() => {
											setSync(true);
											root.current?.scrollTo(0, 0);
										}}
									>
										Import notebook
									</button>
								</section>
							)}
							<section>
								<ChatGPTConnection labelClassName="mint" />
								<button type="button" onClick={() => void send({ op: "testCoach" })}>Test Coach</button>
								<small>One short text request to {db.model || "gpt-6.3-astra"}. Uses plan allowance. No photos or study history.</small>
								<a href="/?sessions=1">All LearnHarness sessions</a>
							</section>
							<h1>Study plan</h1>
							{c.uec&&<p className="subtle">Set your usual study minutes here. For a shorter or longer day, adjust the time at the top of Today. Days off use none of the 150 hours.</p>}
							<form
								key={c.id + ":" + db.revision}
								onSubmit={(ev) => {
									ev.preventDefault();
									const data = new FormData(ev.currentTarget);
									void send(
										{
											op: "settings",
											...Object.fromEntries(data),
											...Object.fromEntries(
												["target", "weekday", "weekend", "share"].map((k) => [k, Number(data.get(k))]),
											),
										},
										"Today",
									);
								}}
							>
								<label>
									Goal
									<textarea
										required
										maxLength={2000}
										name="goal"
										placeholder="Physics · solve unfamiliar mechanics problems"
										defaultValue={c.goal}
									/>
								</label>
								<label>
									{c.uec?"Personal target date · UEC coverage uses Feb 25":"Exam date"}
									<input type="date" name="deadline" defaultValue={c.deadline} />
								</label>
								<div className="line">
									{(["weekday", "weekend", "target", "share"] as const).map((k, i) => (
										<label key={k}>
											{["Weekday min", "Weekend min", "Target %", "Recall %"][i]}
											<input
												required
												name={k}
												type="number"
												min={[0, 0, 1, 10][i]}
												max={[720, 720, 100, 40][i]}
												defaultValue={c[k]}
											/>
										</label>
									))}
								</div>
								<label>
									Use a previous session for context
									<select name="chat" defaultValue={c.chat || ""}>
										<option value="">None</option>
										{meta.chats.map((s) => (
											<option key={s.id} value={s.id}>
												{s.title}
											</option>
										))}
									</select>
								</label>
								<label>
									Coach style · all subjects
									<textarea name="tone" defaultValue={db.tone} />
								</label>
								<label>
									ChatGPT model · all subjects
									<select name="model" defaultValue={db.model || "gpt-6.3-astra"}>
										{Array.from(
											new Set(["gpt-6.3-astra", ...meta.models, db.model].filter((s): s is string => !!s)),
										).map((id) => (
											<option key={id} value={id}>
												{id}
												{meta.models.includes(id) ? "" : " · unavailable"}
											</option>
										))}
									</select>
								</label>
								<p>
									Adaptive reasoning · Medium for quick help, High for teaching and checks, Extra High for complex work and exams. Availability depends on the model.
									{lastEffort && <strong> Last request · {lastEffort==="xhigh"?"Extra High":lastEffort==="off"?"Model default":lastEffort}</strong>}
								</p>
								<p>
									Coach reads recent messages from the linked session,
									practice files and relevant progress when you study.
								</p>
								<button className="go">Save plan</button>
							</form>
							<section>
								<h2>Study files</h2>
								<small>
									PDF text, TXT, CSV, MD, PNG or JPEG. Use images for diagrams. Reserved papers open only for mocks.
									Matching keys go to marking only.
								</small>
								<form
									onSubmit={(ev) => {
										ev.preventDefault();
										void send(new FormData(ev.currentTarget));
									}}
								>
									<select name="kind" aria-label="File use">
										<option value="guide">Syllabus or notes</option>
										<option value="sample">Example paper</option>
										<option value="reserved">Reserved paper</option>
										<option value="key">Answer key</option>
									</select>
									<input name="file" required type="file" accept=".pdf,.txt,.csv,.md,.png,.jpg,.jpeg" />
									<button>Add file</button>
								</form>
								{c.files.map((f) => (
									<p key={f.id}>
										{f.kind} · {f.name} <button onClick={() => send({ op: "remove", id: f.id })}>Remove</button>
									</p>
								))}
							</section>
							<button disabled={hasDraft||!!oral} onClick={() => send({ op: "new" }, "Plan")}>＋ Add course</button>
						</>
					)}
					{tab === "Exam" && (
						<>
							{running ? (
								<>
									<section className="summary">
										<small>
											QUESTION {e.index + 1} OF {e.items.length} · {e.items[e.index]!.marks} MARKS
										</small>
										<h1>
											{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
										</h1>
									</section>
									{!seconds && <p>{expiredDraft?"Time expired before the last edit was saved. Submit uses the last saved version.":"Time is up. Submit the saved work for marking."}</p>}
									{e.paper && (
										<details>
											<summary>Original exam pages</summary>
											{db.paperPages?.map((src, i) => (
												<img src={src} key={i} alt={"Exam page " + (i + 1)} />
											))}
										</details>
									)}
									<CoachPanel text={e.items[e.index]!.question} />
									{e.items[e.index]!.preview && <img alt="Pencil work" src={e.items[e.index]!.preview} />}
									{e.items[e.index]!.photo && <img alt="Paper work" src={e.items[e.index]!.photo} />}
									{paperInput}
									<textarea
										rows={6} maxLength={20000}
										disabled={!seconds}
										value={draft}
										onChange={(ev) => edit(ev.target.value)}
										placeholder="Your answer"
									/>
									<small>{expiredDraft?"Last edit outside the exam time":error?"Check save status":busy||processing||dirtyExam?"Saving…":"Saved on device"}</small>
									<div className="line">
										<button disabled={busy || !e.index || !seconds} onClick={() => move(e.index - 1)}>
											Back
										</button>
										<button disabled={busy || !seconds || e.index === e.items.length - 1} onClick={() => move(e.index + 1)}>
											Next
										</button>
										<button
											className="go"
											disabled={busy}
											onClick={() => {
												if (expiredDraft?confirm("The last edit missed the deadline. Submit only the saved work?"):!seconds||confirm("Submit all answers for marking?")) void move(e.index,true);
											}}
										>
											Submit
										</button>
									</div>
								</>
							) : pending ? (
								<>
									<h1>Answers locked</h1>
									{button("Mark", true)}
								</>
							) : (
								<>
									<h1>Timed mock</h1>
									<form
										onSubmit={(ev) => {
											ev.preventDefault();
											const data = new FormData(ev.currentTarget);
											turn("Mock", { minutes: Number(data.get("minutes")), paper, key: data.get("key") || "" });
										}}
									>
										<label>
											Minutes
											<input required name="minutes" type="number" defaultValue={30} min={1} max={300} />
										</label>
										<select aria-label="Question source" value={paper} onChange={(ev) => pick(ev.target.value)}>
											<option value="">Fresh questions</option>
											{c.files
												.filter((f) => f.kind === "reserved")
												.map((f) => (
													<option key={f.id} value={f.id}>
														{f.name}
													</option>
												))}
										</select>
										{paper && (
											<select key={paper} name="key" aria-label="Marking key">
												<option value="">Coach rubric</option>
												{c.files
													.filter((f) => f.kind === "key")
													.map((f) => (
														<option key={f.id} value={f.id}>
															{f.name}
														</option>
													))}
											</select>
										)}
										<p>The clock keeps running if you leave.</p>
										<button className="go">Start mock</button>
									</form>
									<h2>Progress toward {c.target}%</h2>
									<p>{forecast(c, p.days)}</p>
									{c.exams
										.slice()
										.reverse()
										.map((x) => (
											<details key={x.start}>
												<summary>
													{x.percent}% · {x.title} · {new Date(x.start).toLocaleDateString()}
												</summary>
												{x.items.map((q, i) => (
													<section key={i}>
														<small>
															{q.score}/{q.marks} · {q.seconds}s · {q.category}
														</small>
														<CoachPanel text={q.question} />
														<p>{q.answer}</p>
														{q.photo && <img alt="Paper answer" src={q.photo} />}<PhotoStrip photos={q.photos}/>
														{q.preview && <img alt="Pencil answer" src={q.preview} />}
														<CoachPanel text={q.feedback || ""} />
													</section>
												))}
											</details>
										))}
								</>
							)}
						</>
					)}
				</fieldset>
			</main>
		</div>
	);
}
