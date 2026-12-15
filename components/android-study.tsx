"use client";
import { useEffect, useRef, useState } from "react";
import { forecast, left, level, plan, type Ledger } from "../src/core/android-study/engine.ts";
import { HostMarkdown } from "./host-markdown";

const style = `
.study{position:absolute;inset:0;overflow:auto;background:#f6f5ef;color:#193a37;font:16px/1.5 system-ui;overflow-wrap:anywhere;color-scheme:light}
.study *{box-sizing:border-box}
.study main{max-width:720px;margin:auto;padding:16px 16px 90px}
.study nav,.study .line{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.study nav{padding:8px 0;position:sticky;top:0;background:#f6f5ef;z-index:1}
.study h1{font:bold 30px/1.14 Georgia;margin:16px 0}
.study h2{font:bold 20px Georgia;margin:10px 0}
.study summary,.study label,.study small{font:600 13px/1.5 system-ui;letter-spacing:.01em}
.study summary{cursor:pointer;padding:10px 0}
.study section,.study details{background:white;border:1px solid #dfe4dc;border-radius:16px;margin:10px 0;padding:12px 15px}
.study p{margin:.5em 0;white-space:pre-wrap}
.study button,.study select,.study input,.study textarea{font:inherit;min-width:0;max-width:100%;border-radius:10px;padding:10px;border:1px solid #ccdad1;background:white;color:#163733;min-height:44px}
.study label{display:block;margin:10px 0;flex:1;min-width:110px}
.study input,.study select,.study textarea{display:block;font-size:16px;width:100%;margin:4px 0}
.study button{font-size:14px;font-weight:600;cursor:pointer}
.study button:disabled{opacity:.5}
.study nav button{flex:1;padding:6px}
.study .go,.study button[aria-pressed=true]{color:white;background:#086458;border-color:#086458}
.study .summary{background:#153e3b;color:white;border:0;padding:18px}
.study .summary small{color:#b9e9db}
.study .notice{color:#903809;background:#ffebda;padding:12px;border-radius:10px;position:sticky;top:62px;z-index:2}
.study fieldset{padding:0;margin:0;border:0;min-width:0}
.study a{color:inherit;text-decoration:underline}
.study .prose{color:#183633;--foreground:#183633;--muted-foreground:#365552}
`;
type Body = Record<string, unknown> | FormData;
type Meta = { chats: { id: string; title: string }[]; models: string[] };
async function photograph(file: File) {
	const source = await createImageBitmap(file);
	try {
		const canvas = document.createElement("canvas"),
			scale = Math.min(1, 1800 / Math.max(source.width, source.height));
		canvas.width = Math.round(scale * source.width);
		canvas.height = Math.round(scale * source.height);
		const ctx = canvas.getContext("2d")!;
		ctx.fillStyle = "white";
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
		return canvas.toDataURL("image/jpeg", 0.85);
	} finally {
		source.close();
	}
}
export default function AndroidStudy() {
	const [photo, setPhoto] = useState<string>(),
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
	const lock = useRef(false),
		root = useRef<HTMLDivElement>(null);
	const c = db?.courses[db.active],
		e = c?.exams.at(-1),
		running = e && !e.end;
	function go(t: string) {
		show(t);
		root.current?.scrollTo(0, 0);
	}
	async function send(body?: Body, dest?: string) {
		if (lock.current) return;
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
			const next: Ledger = result.db,
				active = next.courses[next.active]!,
				exam = active.exams.at(-1);
			if (!body) setMeta(result);
			if (result.imported) {
				if (root.current) root.current.querySelector("details")?.removeAttribute("open");
				type("");
				setPhoto(undefined);
				pick("");
				rate("Unrated");
				note(
					"Notebook loaded · " +
						next.courses.length +
						" subjects · " +
						Math.floor(next.work.reduce((n, w) => n + w.seconds, 0) / 60) +
						" min recorded",
				);
				go(exam && exam.percent === undefined ? "Exam" : "Today");
			}
			if (result.imported || !body || (!form && body.op !== "move") || exam?.index !== e?.index || exam?.end)
				edit(exam?.items[exam.index]?.answer ?? "");
			if (body && !form && ["new", "select", "turn"].includes(String(body.op))) {
				type("");
				setPhoto(undefined);
				rate("Unrated");
				pick("");
			}
			set(next);
			tick(Date.now());
			if (exam && !exam.end && tab !== "Exam") go("Exam");
			else if (dest) go(dest);
			else if (!body) go(exam && exam.percent === undefined ? "Exam" : active.goal ? "Today" : "Plan");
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
	function move(index: number, submit = false) {
		return send({ op: "move", index, answer: draft, submit });
	}
	useEffect(() => {
		if (!running) return;
		const id = setInterval(() => tick(Date.now()), 500);
		return () => clearInterval(id);
	}, [running]);
	// At expiry the server refuses further edits. Submit explicitly so that
	// merely opening a device left behind never creates a conflicting revision.
	useEffect(() => {
		if (!running || busy || error || draft === e.items[e.index]?.answer) return;
		const id = setTimeout(() => void move(e.index), 450);
		return () => clearTimeout(id);
	}, [draft, busy, running, error, e]);
	if (!db || !c)
		return (
			<div className="study">
				<main>
					<a href="/">← Sessions</a>
					<p>{error || "Opening study plan…"}</p>
				</main>
			</div>
		);
	const p = plan(db, now),
		latest = c.history.at(-1),
		pending = e && e.percent === undefined;
	function turn(action: string, more: Record<string, unknown> = {}) {
		void send(
			{
				op: "turn",
				action,
				photo: ["Check my work", "Ask", "Hint"].includes(action) ? photo : undefined,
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
	const paperInput = (
		<label>
			Photograph your working
			<input
				type="file"
				accept="image/*"
				disabled={busy || (running && !left(e, now))}
				onChange={async (ev) => {
					const file = ev.target.files?.[0];
					ev.target.value = "";
					if (!file) return;
					try {
						const image = await photograph(file);
						if (running) {
							if (lock.current) throw Error("Wait for the current save and reselect your photo.");
							await send({ op: "move", answer: draft, index: e.index, photo: image });
						} else setPhoto(image);
					} catch {
						warn("Could not attach the image. Wait for saving to finish, then choose a JPEG.");
					}
				}}
			/>
		</label>
	);
	const seconds = e ? left(e, now) : 0;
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
				<div className="line">
					<a href="/">← Sessions</a>
					<small style={{ marginLeft: "auto" }}>COACH / STUDY</small>
				</div>
				<details>
					<summary>Switch devices · iPad / Android</summary>
					<p>
						Save a private copy in Downloads, then open it on the other device. Use one device at a time. The exam clock
						keeps running.
					</p>
					<p>Includes work, photos, papers and keys. Keep this file private. Submit unsent practice drafts first.</p>
					{busy || (running && draft !== e.items[e.index]!.answer) ? (
						<p>Wait for saving to finish.</p>
					) : (
						<a href="/api/android-study?export=1" download={"Coach-" + Date.now() + ".json"}>
							Export notebook
						</a>
					)}
					<form
						onSubmit={(ev) => {
							ev.preventDefault();
							if (confirm("Load the selected notebook? A local backup is kept. Conflicting versions are refused."))
								void send(new FormData(ev.currentTarget));
						}}
					>
						<input type="hidden" name="kind" value="handoff" />
						<input aria-label="Coach notebook" type="file" name="file" accept=".json,application/json" required />
						<button disabled={busy || (running && draft !== e.items[e.index]!.answer) || !!photo || !!answer}>
							Import notebook
						</button>
					</form>
				</details>
				{message && <p role="status">{message}</p>}
				<fieldset disabled={busy && !running}>
					{!running && (
						<>
							<select
								aria-label="Subject"
								value={db.active}
								onChange={(ev) => send({ op: "select", index: +ev.target.value }, "Today")}
							>
								{db.courses.map((s, i) => (
									<option value={i} key={s.id}>
										{s.goal || "New subject"}
									</option>
								))}
							</select>
							<nav>
								{["Today", "Map", "Exam", "Plan"].map((t) => (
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
					{tab === "Today" && (
						<>
							<section className="summary">
								<small>
									{p.days === null ? "SELF-PACED" : p.days > 0 ? p.days + " DAYS LEFT" : "TARGET DATE REACHED"} ·{" "}
									{c.target}% TARGET
								</small>
								<h1>{c.goal || "Choose a goal"}</h1>
								<p>
									{p.minutes} min left today · {p.review} min planned recall
								</p>
								<small>
									{p.picks.length} selected from {p.due.length} due across subjects
								</small>
							</section>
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
												<p key={i}>
													<b>{h.speaker}</b> {h.text}
													{h.photo && <img alt="Paper working" src={h.photo} />}
												</p>
											))}
										</details>
									)}
									{latest ? (
										<section>
											<small>COACH {c.quiet ? " · INDEPENDENT" : c.exercise?.review ? " · RECALL" : ""}</small>
											<HostMarkdown text={latest.text} />
										</section>
									) : (
										<p>Start with a diagnostic. Show the steps you trust and flag anything you’re unsure about.</p>
									)}
									{latest && (
										<>
											<textarea
												rows={4}
												placeholder="Show your reasoning…"
												value={answer}
												onChange={(ev) => type(ev.target.value)}
											/>
											{paperInput}
											{photo && (
												<>
													<img alt="Attached working" src={photo} />
													<button onClick={() => setPhoto(undefined)}>Remove photo</button>
												</>
											)}
											<label>
												Confidence
												<select value={confidence} onChange={(ev) => rate(ev.target.value)}>
													{["Unrated", "Low", "Medium", "High"].map((x) => (
														<option key={x}>{x}</option>
													))}
												</select>
											</label>
											<div className="line">
												{button("Check my work", true)}
												{!c.quiet && button("Hint")}
												{!c.quiet && button("Ask")}
											</div>
										</>
									)}
									<hr style={{ margin: "16px 0" }} />
									<div className="line">
										{button(c.route.length ? "Continue" : "Begin", true)}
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
								</>
							)}
						</>
					)}
					{tab === "Map" && (
						<>
							<h1>Learning map</h1>
							<section>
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
							</section>
							<h2>Planned recall</h2>
							{p.picks.map(topic)}
							<h2>Current subject</h2>
							{c.route.map(topic)}
						</>
					)}
					{tab === "Plan" && (
						<>
							<h1>Study plan</h1>
							<form
								key={c.id}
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
									Exam date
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
									<HostMarkdown text={e.items[e.index]!.question} />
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
									<small>{busy || draft !== e.items[e.index]!.answer ? "Saving…" : "Saved on device"}</small>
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
														<HostMarkdown text={q.question} />
														<p>{q.answer}</p>
														{q.photo && <img alt="Paper answer" src={q.photo} />}
														{q.preview && <img alt="Pencil answer" src={q.preview} />}
														<HostMarkdown text={q.feedback || ""} />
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
