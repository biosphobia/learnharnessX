"use client";
import { useEffect, useRef, useState } from "react";
import { forecast, left, level, plan, type Ledger } from "../src/core/android-study/engine.ts";
import { SwitchDevices, ToolView } from "./study-mobile";
import {UECCard} from "./uec-plan";
import { ChatGPTConnection } from "./settings/chatgpt-connection";
import { useSettingsDialog } from "./settings/settings-dialog";
import {CoachPanel} from "./study-coach-panel";
import {PhotoStrip, WorkPhotos} from "./work-photos";
import type {TaggedPhoto} from "../src/core/android-study/photos";
import {StudyStopwatch} from "./study-stopwatch";
import {pendingOffer} from "../src/core/android-study/stopwatch";
import {StudyProgress} from "./study-progress";

const style = `
.study{position:absolute;inset:0;overflow:auto;background:#0e1a1f;color:#eff7f7;font:16px/1.5 system-ui;overflow-wrap:anywhere;color-scheme:dark}
.study *{box-sizing:border-box}
.study main{max-width:720px;margin:auto;padding:16px 16px 90px}
.study nav,.study .line{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.study nav{padding:8px 0;position:sticky;top:0;background:#0e1a1f;z-index:1}
.study h1{font:bold 30px/1.14 system-ui;margin:16px 0}
.study h2{font:bold 20px system-ui;margin:10px 0}
.study summary,.study label,.study small{font:600 13px/1.5 system-ui;letter-spacing:.01em}
.study summary{cursor:pointer;padding:10px 0}
.study section,.study details{background:#16272e;border:1px solid #294149;border-radius:16px;margin:10px 0;padding:12px 15px}
.study p{margin:.5em 0;white-space:pre-wrap}
.study button,.study select,.study input,.study textarea{font:inherit;min-width:0;max-width:100%;border-radius:10px;padding:10px;border:1px solid #33515a;background:#16272e;color:#e1f7f3;min-height:44px}
.study label{display:block;margin:10px 0;flex:1;min-width:110px}
.study input,.study select,.study textarea{display:block;font-size:16px;width:100%;margin:4px 0}
.study button{font-size:14px;font-weight:600;cursor:pointer}
.study button:disabled{opacity:.5}
.study nav button{flex:1;padding:3px;font-size:13px}
.study .go,.study button[aria-pressed=true]{color:#092825;background:#69efd1;border-color:#69efd1}
.study .summary{background:#18343b;color:white;border:0;padding:18px}
.study .summary small{color:#b9e9db}
.study .notice{color:#903809;background:#ffebda;padding:12px;border-radius:10px;position:sticky;top:62px;z-index:2}
.study fieldset{padding:0;margin:0;border:0;min-width:0}
.study a{color:inherit;text-decoration:underline}
.study .prose{color:#e9f6f4;--foreground:#e9f6f4;--muted-foreground:#acc1c7}

.study .viewer{position:fixed;inset:0;z-index:10;background:#101c22;padding:12px;display:flex;flex-direction:column;gap:8px}
.study .viewer iframe{border:none;width:100%;flex:1}
.study input[type=checkbox]{display:inline;width:22px;min-height:22px;vertical-align:middle;accent-color:#69efd1}
.study a.go{display:inline-block;padding:11px 16px;text-decoration:none;border-radius:12px;font-weight:650}
.study .metrics{display:flex;gap:10px;margin:10px 0}
.study .metrics div{flex:1;font-weight:700;font-size:22px}
.study .metrics small{display:block;color:#b4d4d6}
.study small,.study summary,.study .mint,.study a{color:#69efd1}
.study .head{display:flex;align-items:center;gap:8px;margin-bottom:10px}
.study .head strong{flex:1;font-size:21px;letter-spacing:-.5px}
.study .head button{color:#69efd1;background:transparent;border:0;padding:6px}
.study nav{gap:2px;flex-wrap:nowrap}
.study nav button{padding:2px;flex:1 0 auto;font-size:clamp(12px,3.4vw,13px)}
@media(max-width:355px){.study nav{overflow-x:auto;scrollbar-width:none}}
.study .clock-offer{display:flex;align-items:center;gap:8px;flex-wrap:wrap;border-block:1px solid #355156;padding:10px 0;margin:8px 0 12px}
.study .clock-offer span{width:100%;font-size:14px;line-height:1.4;color:#c7deda}
.study .clock-offer button{padding:8px 14px}
.study .clock-offer button:last-child{background:transparent;border-color:transparent;color:#c7deda}

.study nav button:not([aria-pressed=true]){background:transparent;border-color:transparent}
.study .summary{padding:12px 16px}
.study h1{font-size:23px;margin:8px 0}
.study input[type=file]{font-size:13px}
.study input::file-selector-button{padding:4px 8px;color:#69efd1}
.study hr{border-color:#33515a}
.study textarea{background:#101c22}
.study .route details{border:0;border-top:1px solid #33515a;border-radius:0;margin:7px 0 0;padding:0}
.study .route summary{padding:8px 0}
.study .route h2{margin:5px 0 10px}
.study .route .shortfall{font-size:14px;color:#ffd6a6}
.study .outcome{margin:6px 0;padding:9px 12px;border-radius:10px;background:#0e1a1f;font-size:14px}
.study .outcome p,.study .outcome span{color:#b4d4d6}
.study .board-start{border-top:1px solid #33515a;margin-top:12px;padding-top:14px}
.study .board-start details{padding:0;margin:3px 0 0;border:0}
.study .round-progress{display:flex;gap:5px;margin:12px 0}
.study .round-progress span{height:4px;flex:1;border-radius:6px;background:#33515a}
.study .round-progress .active{background:#69efd1}
`;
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
	const [photos,setPhotos]=useState<TaggedPhoto[]>([]),
  [examPhotos,setExamPhotos]=useState<TaggedPhoto[]>(),
  [processing,processPhotos]=useState(false),
		[message, note] = useState("");
	const [db, set] = useState<Ledger>(),
		[meta, setMeta] = useState<Meta>({ chats: [], models: [] }),
		[tab, show] = useState("Today"),
		[busy, wait] = useState(false),
		[error, warn] = useState(""),
		[answer, type] = useState(""),
		[confidence, rate] = useState("Unrated"),
		[paper, pick] = useState(""),
		[draft, edit] = useState(""),
		[now, tick] = useState(Date.now);
	const photo=photos.length>0;
 const lock = useRef(false),
		root = useRef<HTMLDivElement>(null);
	const c = db?.courses[db.active],
		e = c?.exams.at(-1),
		running = e && !e.end,
        oral=c?.uec?.oral;
	function go(t: string) {
		show(t);
        tick(Date.now());
		root.current?.scrollTo(0, 0);
	}
	async function send(body?: Body, dest?: string) {
		if (lock.current||processing) return;
		if (
			body &&
			!(body instanceof FormData) &&
			(answer || photo) &&
			(body.op === "new" || (body.op === "turn" && !["Ask", "Hint", "Check my work"].includes(String(body.action)))) &&
			!confirm("Leave your unsent response and start a different task?")
		)
			return;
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
			const result = await res.json();
			if (!res.ok) throw Error(result.error);
			if(result.effort)setLastEffort(result.effort);
			const next: Ledger = result.db,
				active = next.courses[next.active]!,
				exam = active.exams.at(-1);
			if (!body) setMeta({ models: result.models, chats: result.chats });
			if (body && !form && body.op === "tool") {
				describe("");
				change(undefined);
				search("");
				open(result.selected);
				if (answer.trim().toLowerCase().startsWith("/plugin ")) type("");
				propose(undefined);
			}
			if (result.imported || (body && !form && ["turn", "select", "new"].includes(String(body.op))))
				propose(result.offer);
			if (result.imported) {
				setSync(false);
				describe("");
				change(undefined);
				open(undefined);
				type("");
				setPhotos([]);
				pick("");
				rate("Unrated");
				note(
					(result.duplicate ? "Already up to date · " : "Notebook loaded · ") +
						next.courses.length +
						" subjects · " +
						Math.floor(next.work.reduce((n, w) => n + w.seconds, 0) / 60) +
						" min recorded",
				);
				go(exam && exam.percent === undefined ? "Exam" : "Today");
			}
			if(result.imported||!body||exam?.index!==e?.index||exam?.end||(!form&&body.op==="move"&&body.photos!==undefined)){
    // A tag can be edited while an earlier autosave is in flight.
    setExamPhotos(current=>!form&&body?.op==="move"&&!exam?.end&&exam?.index===e?.index&&current!==body.photos?current:undefined);
   }
   if (result.imported || !body || (!form && !["move","timer"].includes(String(body.op))) || exam?.index !== e?.index || exam?.end)
				edit(exam?.items[exam.index]?.answer ?? "");
			if (body && !form && ["new", "select", "turn"].includes(String(body.op))) {
				type("");
				setPhotos([]);
				rate("Unrated");
				pick("");
			}
			set(next);
			tick(Date.now());
			if (exam && !exam.end && tab !== "Exam") go("Exam");
			else if (dest) go(dest);
			else if (!body) go(exam && exam.percent === undefined ? "Exam" : active.goal ? "Today" : "Plan");
   return true;
		} catch (x) {
			warn(x instanceof Error ? x.message : "Could not save.");
		} finally {
			lock.current = false;
			wait(false);
		}
	}
	useEffect(() => {
		toggle(localStorage.getItem("studySuggestions") !== "off");
		void send();
	}, []);
	useEffect(() => {
		const refresh = () => {
			if (document.visibilityState !== "visible") return;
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
		if (!running && !oral) return;
		const id = setInterval(() => tick(Date.now()), 500);
		return () => clearInterval(id);
	}, [running,oral]);
	// At expiry the server refuses further edits. Submit explicitly so that
	// merely opening a device left behind never creates a conflicting revision.
	useEffect(() => {
		if (!running || busy || processing || error || !left(e,Date.now()) || (examPhotos===undefined && draft === e.items[e.index]?.answer)) return;
		const id = setTimeout(() => void move(e.index), 450);
		return () => clearTimeout(id);
	}, [draft, examPhotos, busy, processing, running, error, e]);
	if (!db || !c)
		return (
			<div className="study">
				<style>{style}</style>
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
	const button = (action: string, main = false) => (
		<button key={action} className={main ? "go" : ""} onClick={() => turn(action)}>
			{action}
		</button>
	);
	const paperInput = <WorkPhotos key={running?"mock"+e.index:"practice"+c.id}
   photos={running?(examPhotos??e.items[e.index]!.photos??[]):photos}
   change={running?setExamPhotos:setPhotos}
   disabled={!!(running && !left(e,now))} loading={processing} processing={processPhotos}
   legacy={!!(running&&e.items[e.index]!.photo)}/>;
 const seconds = e ? left(e, now) : 0;
 // Keep the current question and answer field above the written practice controls.
 const written=tab==="Today" && !oral && c.uec?.checked.includes(0);
 const routeCard=!pending && ["Today","Plan","Map"].includes(tab) &&
  <UECCard suggest={suggest} key={c.id} db={db} now={now} blocked={!!answer||!!photo||busy} send={send}/>;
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
								{new Date(a.at).toLocaleDateString()} · {a.result} · {a.confidence} confidence
							</small>
							<p>{a.evidence}</p>
							<p>{a.error}</p>
							<small>{a.dimensions.join(" · ")}</small>
						</section>
					))}
			</details>
		);
	};
	return (
		<div className="study" ref={root}>
			<style>{style}</style>
			<main>
				<header className="head">
					<strong>Coach <small>0.9.8</small></strong>
					<button aria-expanded={sync} onClick={() => setSync(!sync)}>
						⇄ Sync
					</button>
					{!running && <button onClick={() => settings.open("keys")}>Settings</button>}
				</header>
				{sync && (
					<SwitchDevices
						blocked={busy || processing || examPhotos!==undefined || !!(running && draft !== e.items[e.index]!.answer) || !!photo || !!answer}
						load={(f) => void send(f)}
					/>
				)}
				{activeTool && !pending && !c.quiet && <ToolView item={activeTool} close={() => open(undefined)} />}
				{message && <p role="status">{message}</p>}
				<fieldset disabled={processing||(busy && !running)}>
					{!running && (
						<>
							<select
								aria-label="Subject"
								value={db.active}
								disabled={!!answer || !!photo}
								onChange={(ev) => send({ op: "select", index: +ev.target.value }, "Today")}
							>
								{db.courses.map((s, i) => (
									<option value={i} key={s.id}>
										{s.goal || "New subject"}
									</option>
								))}
							</select>
							<nav>
								{(oral?["Today","Plan"]:["Today", "Progress", "Map", "Exam", "Plugins", "Plan"]).map((t) => (
									<button key={t} aria-pressed={t === tab} onClick={() => go(t)}>
										{t}
									</button>
								))}
							</nav>
						</>
					)}
					{error && (
						<div role="alert" className="notice">
							{error}
						</div>
					)}
					{busy && !running && (
						<div className="notice" role="status">
							Working…
						</div>
					)}
					{(tab==="Today"||tab==="Exam")&&<StudyStopwatch question={running?e.index+1:undefined} key={"timer-"+c.id} timer={c.timer} busy={busy||processing} send={send}/>}
     {tab==="Progress"&&<StudyProgress db={db} now={now}/>}
     {!written&&routeCard}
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
									{c.history.length > 1 && (
										<details>
											<summary>Previous exchanges</summary>
											{c.history.slice(0, -1).map((h, i) => (
												<div key={i}><b>{h.speaker}</b>{h.speaker==="Coach"?<CoachPanel text={h.text}/>:<p>{h.text}</p>}
													{h.photo && <img alt="Paper working" src={h.photo} />}
												<PhotoStrip photos={h.photos}/></div>
											))}
										</details>
									)}
									{latest ? (
										<section>
											<small>
												{latest.speaker === "Coach" ? "COACH" : "YOUR LAST MESSAGE"}{" "}
												{c.quiet ? " · INDEPENDENT" : c.exercise?.review ? " · RECALL" : ""}
            {written&&c.uec?.directive?.task===latest.text?" · "+c.uec.directive.minutes+" MIN":""}
											</small>
											{suggestedMinutes!==undefined&&(
             <div className="clock-offer" role="group" aria-label="Optional timer for this question">
              <span>Try this at exam pace? Keep going past the target if you need to.</span>
              <button type="button" className="go" onClick={()=>void send({op:"timer",mode:"accept"})}>Start {suggestedMinutes} min</button>
              <button type="button" onClick={()=>void send({op:"timer",mode:"dismiss"})}>No thanks</button>
             </div>
            )}
            <CoachPanel text={latest.text} />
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
										<>
											<textarea
												rows={4}
												lang={oral?"ja":undefined} placeholder={oral?"日本語で説明してください…":"Show your reasoning…"}
												value={answer}
												onChange={(ev) => type(ev.target.value)}
											/>
											{paperInput}
											<label>
												Confidence
												<select value={confidence} onChange={(ev) => rate(ev.target.value)}>
													{["Unrated", "Low", "Medium", "High"].map((x) => (
														<option key={x}>{x}</option>
													))}
												</select>
											</label>
											<div className="line">
												{oral?<button className="go" disabled={!answer.trim()&&!photo} onClick={()=>turn("Check my work")}>{oral.step===2?"Finish and grade":"Submit explanation"}</button>:button("Check my work", true)}
            {c.uec&&!c.uec.checked.includes(0)&&!answer&&!photo&&<button onClick={()=>type("1 ?  2 ?  3 ?  4 ?  5 ?  6 ?  7 ?  8 ?")}>Fill in gaps</button>}
												{!c.quiet && button("Hint")}
												{!c.quiet && button("Ask")}
											</div>
										</>
									)}
									{!oral&&<>
									{written?routeCard:<hr style={{ margin: "16px 0" }} />}
									<div className="line">
										{!c.uec&&button(c.route.length ? "Continue" : "Begin", true)}
										{p.due.length > 0 && button("Extra review")}
									</div>
									<details>
										<summary>Practice options</summary>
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
							<h1>Learning map</h1>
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
							<h2>Planned recall</h2>
							{p.picks.map(topic)}
							<h2>Current subject</h2>
							{c.route.map(topic)}
						</>
					)}
					{tab === "Plugins" &&
						(pending || c.quiet ? (
							<p>Finish independent work before using plugins.</p>
						) : (
							<>
								<h1>Plugins</h1>
								<input placeholder="Search saved plugins" value={query} onChange={(ev) => search(ev.target.value)} />
								{tools
									.filter((t) =>
										query
											.toLowerCase()
											.split(/\s+/)
											.every((w) =>
												[t.current.title, t.current.summary, t.current.prompt].join(" ").toLowerCase().includes(w),
											),
									)
									.map((t) => (
										<section key={t.id}>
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
											toggle(ev.target.checked);
											localStorage.setItem("studySuggestions", ev.target.checked ? "on" : "off");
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
								<a href="/?sessions=1">All LearnHarness sessions</a>
							</section>
							<h1>Study plan</h1>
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
									Link a session for two-way learning updates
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
									{lastEffort && <strong> Last request · {lastEffort==="xhigh"?"Extra High":lastEffort}</strong>}
								</p>
								<p>
									Coach can record assessed work in linked sessions and receives the last part of your linked session,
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
							<button onClick={() => send({ op: "new" }, "Plan")}>＋ Add subject</button>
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
									{!seconds && <p>Time is up. Tap Submit to lock in saved work and mark it.</p>}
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
										rows={6}
										disabled={!seconds}
										value={draft}
										onChange={(ev) => edit(ev.target.value)}
										placeholder="Your answer"
									/>
									<small>{error?"Check save status":busy || processing || examPhotos!==undefined || draft !== e.items[e.index]!.answer ? "Saving…" : "Saved on device"}</small>
									<div className="line">
										<button disabled={busy || !e.index} onClick={() => move(e.index - 1)}>
											Back
										</button>
										<button disabled={busy || e.index === e.items.length - 1} onClick={() => move(e.index + 1)}>
											Next
										</button>
										<button
											className="go"
											disabled={busy}
											onClick={() => {
												if (!seconds || confirm("Submit all answers for marking?")) void move(e.index, true);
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
