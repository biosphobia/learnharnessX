import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { ConfidenceScale, GuidedReply, SubjectPicker, StudyNavigation } from "../components/study-desk.tsx";
import { CoachPanel, diagnosticBlanks } from "../components/study-coach-panel.tsx";
import { QuickCheck, quickDraft } from "../components/study-quick-check.tsx";
import { challenge, launch } from "../src/core/android-study/uec.ts";
import { initial } from "../src/core/android-study/engine.ts";
import { UECBudget, UECCard } from "../components/uec-plan.tsx";
(globalThis as Record<string, unknown>).React = React;

function render(text:string){
	const html = renderToStaticMarkup(<CoachPanel text={text}/>);
	return parseHTML("<html><body>"+html+"</body></html>").document;
}

test("Seven-question assessment and older eight-question notebooks both keep numbered formulas and notes",()=>{
	const current = challenge(0);
	const original = current.replace("Trace s.", "Trace s. 8) 「学習意欲」筆者が因果関係を断定しない理由を述べなさい。").replace("seven probes","eight probes");
	assert.equal(diagnosticBlanks,"1 ?  2 ?  3 ?  4 ?  5 ?  6 ?  7 ?");
	for (const [sourceText, count] of [[current,7], [original,8]] as const) {
		const compact = sourceText.replace(/\s+([1-8]\) )/g," $1");
		const spaced = compact.replace(/ ([1-8]\) )/g,"\n\n$1");
		for (const source of [sourceText,compact,spaced]){
			const doc = render(source);
			const prompts = [...doc.querySelectorAll(".coach-question")];
			assert.equal(prompts.length,count);
			assert.equal(doc.querySelectorAll(".coach-subject").length,count-4);
			assert.deepEqual(prompts.map(x=>x.querySelector(".coach-question-number")?.textContent),Array.from({length:count},(_,i)=>"Q"+(i+1)));
			assert.equal(prompts[0]?.querySelector(".katex")?.getAttribute("data-tex"),String.raw`\dfrac{3}{4} - \dfrac{2}{3}`);
			assert.match(prompts[5]!.textContent!,/constant speed/);
			assert.match(prompts[6]!.textContent!,/\[2,5,4\]/);
			if (count===8) assert.match(prompts[7]!.textContent!,/因果関係/);
			else assert.ok(![...doc.querySelectorAll(".coach-subject")].some(h=>h.textContent==="Japanese"));
			assert.doesNotMatch(prompts.at(-1)!.textContent!,/minutes/);
			assert.match(doc.querySelector(".coach-notes")!.textContent!,/25 minutes/);
			assert.doesNotMatch(doc.querySelector(".coach-copy")!.textContent!,/1\/12|Check only after submitting/);
			assert.equal(doc.querySelector(".katex-error"),null);
		}
	}
});
test("Compact numbered coaching replies and ordinary Markdown preserve their content",()=>{
	const doc = render("## Feedback\n\nNext steps. 1) Draw the forces. 2) Compare their directions.\n\n**Explain** your answer.");
	assert.equal(doc.querySelector("h2")!.textContent,"Feedback");
	assert.equal(doc.querySelectorAll("li").length,2);
	assert.equal(doc.querySelector("strong")!.textContent,"Explain");
	const code = render("Compare $x^2$ with $x$.\n\n`1) literal 2) code`\n\n![blocked](https://example.invalid/bad.jpg)");
	assert.equal(code.querySelectorAll(".katex").length,2);
	assert.equal(code.querySelector("[data-streamdown='inline-code']")?.textContent,"1) literal 2) code");
	assert.equal(code.querySelector("img"),null);
	assert.equal(render("Consider (1, 1) and (3, 2) on this line.").querySelector("ol"),null);
});

const graph = [
	"```visual","graph A slope","range -1 4 -2 10","plot x^2 | y = x²","plot 4*x-4 | Tangent","point 2 4 | P","```",
].join("\n");
const arrows = [
	"``` visual","diagram Forces","range 0 10 0 7","arrow 5 3 5 6 | N","arrow 5 3 5 1 | mg","```",
].join("\n");

test("Coach places labeled local SVGs between explanation steps and keeps equations", () => {
	const d = render(["**Predict** the slope.", graph, "Look at $x=2$.", arrows, "Now justify it."].join("\r\n\r\n"));
	const cards = [...d.querySelectorAll("button.figure-card")];
	assert.deepEqual(cards.map(c => c.getAttribute("aria-label")),["Enlarge A slope","Enlarge Forces"]);
	assert.equal(cards[0]?.getAttribute("type"), "button");
	assert.ok(cards[0]?.querySelector("svg[role=img] path"));
	assert.ok(cards[0]?.querySelector("svg[role=img] circle"));
	assert.ok(cards[1]?.querySelector("svg[role=img]")?.getAttribute("aria-label"));
	assert.equal(d.querySelector("strong")?.textContent, "Predict");
	assert.equal(d.querySelector(".katex")?.getAttribute("data-tex"), "x=2");
	assert.match(d.querySelector(".coach-copy")!.textContent!, /Predict.*A slope.*Tangent.*Look at.*Forces.*Now justify it./s);
	assert.doesNotMatch(d.querySelector(".coach-copy")!.textContent!, /plot x|arrow 5|range -1/);
	assert.equal(d.querySelector("img, iframe, script, canvas"), null);
});

test("Visual parsing bounds work, preserves ordinary code, and degrades safely", () => {
	const nested = render("````text\n" + graph + "\n````\n" + arrows);
	assert.equal(nested.querySelectorAll(".figure-card").length, 1);
	assert.equal(nested.querySelector(".figure-card")?.getAttribute("aria-label"), "Enlarge Forces");
	const d = render([graph, arrows, graph, arrows, "Explain why."].join("\n"));
	assert.equal(d.querySelectorAll(".figure-card").length, 3);
	assert.match(d.querySelector(".coach-copy")!.textContent!, /first three figures.*Explain why/s);
	for (const invalid of ["```visual\ngraph x\nplot alert(1)\n```","\t```visual\n" + graph.slice(10).padStart(2500),"```visual\nplot unfinished"]) {
		const doc = render("Keep this sentence.\n" + invalid);
		assert.match(doc.querySelector(".coach-copy")!.textContent!, /Keep this sentence.*Figure unavailable/s);
		assert.doesNotMatch(doc.querySelector(".coach-copy")!.textContent!, /plot|visual|alert/);
		assert.equal(doc.querySelector(".figure-card, script, iframe"), null);
	}
	const escaped = render(arrows.replace("Forces", "<img src=x onerror=alert(1)>").replace("| mg","| <script>"));
	assert.equal(escaped.querySelector("script, img, iframe"), null);
});

function screen(element:React.ReactElement) {
	return parseHTML("<html><body>"+renderToStaticMarkup(element)+"</body></html>").document;
}
test("Quick checks select and restore a single option without losing typed work or attached pages",()=>{
	const options=["Increasing","Decreasing","Constant"];
	const notes="I compared the endpoints.\nIs the slope negative?";
	const draft=(text:string)=>quickDraft(options,text);
	assert.equal(draft("").selected,-1);
	assert.equal(draft("").pick(1),"B) Decreasing");
	assert.equal(draft("").pick(3),"?");
	const first=draft(notes).pick(0);
	assert.equal(first,"A) Increasing\n"+notes);
	const change=draft(first).pick(2);
	assert.equal(change,"C) Constant\n"+notes);
	assert.equal(draft(change).pick(2),notes);
	const doc=screen(<QuickCheck options={options} answer={change} type={()=>{}} pages={2}><textarea/></QuickCheck>);
	assert.equal(doc.querySelectorAll("button[aria-pressed=true]").length,1);
	assert.match(doc.querySelector("button[aria-pressed=true]")!.textContent!,/Constant/);
	assert.match(doc.querySelector("details[open] summary")!.textContent!,/Typed reply.*2 photos/);
});
test("Quick checks accept Not sure and render safe math without clickable or embedded markup",()=>{
	const options=[String.raw`$\frac{1}{2}$ m/s`,"$\\badcommand$",'<img src="https://example.invalid/">'];
	const doc=screen(<QuickCheck options={options} answer="?" type={()=>{}} pages={0}><textarea/></QuickCheck>);
	assert.equal(doc.querySelectorAll('[role="group"] button[type="button"]').length,4);
	assert.equal(doc.querySelectorAll("button .katex").length,1);
	assert.match(doc.querySelector("button[aria-pressed=true]")!.textContent!,/Not sure/);
	assert.equal(doc.querySelector("img, a, script, details[open]"),null);
	assert.match(doc.querySelector(".quick-check")!.textContent!,/badcommand/);
});
test("Earlier quick checks remain readable history without active controls",()=>{
	const doc=screen(<GuidedReply text={"What sign?\n\nQuick check\nA) Positive\nB) Negative"}/>);
	assert.match(doc.body.textContent!,/Positive.*Negative/s);
	assert.equal(doc.querySelector(".quick-check, button[aria-pressed]"),null);
});
test("The five confidence buttons reflect saved scores and old drafts without pre-rating an answer",()=>{
	for (const [value,selected] of Object.entries({Low:"1",Medium:"3",High:"5",Unrated:"",1:"1",2:"2",3:"3",4:"4",5:"5"})) {
		const doc=screen(<ConfidenceScale value={value} rate={()=>{}}/>);
		assert.deepEqual([...doc.querySelectorAll("button")].map(b=>b.textContent),["1","2","3","4","5"]);
		assert.deepEqual([...doc.querySelectorAll('[aria-pressed="true"]')].map(b=>b.textContent),selected ? [selected] : []);
	}
});
test("Today shows a single assignment after feedback and keeps the current task tucked away during a question",()=>{
	const directive={unit:"M1",task:"Which term cancels?",reason:"Check your reasoning.",minutes:6};
	const check=screen(<GuidedReply directive={directive} text={"Right sign.\n\n"+directive.task}/>);
	assert.equal(check.querySelector(".next-step")?.textContent,"Your turn");
	assert.equal(check.body.textContent!.split(directive.task).length,2);
	assert.equal(check.querySelector("summary")?.textContent,"Why this task?");
	const ask=screen(<GuidedReply directive={directive} text="Start by checking the units."/>);
	assert.equal(ask.querySelector(".next-step"),null);
	assert.equal(ask.querySelector("summary")?.textContent,"Current task");
	assert.ok(ask.querySelector("details:not([open])")?.textContent?.includes(directive.task));
});
test("Subject control honors a protected draft and the learning map remains under Progress",()=>{
	const doc=screen(<SubjectPicker progress={{index:0,checked:[0],seen:[0],subjectFocus:"P"}} blocked change={()=>{}}/>);
	assert.ok(doc.querySelector('select[aria-label="Study subject"][disabled]'));
	assert.equal(doc.querySelector("option[selected]")?.textContent,"Physics");
	assert.deepEqual([...doc.querySelectorAll("option")].map(o=>o.textContent),["Math","Physics","Informatics","Japanese","Mixed"]);
	const nav=screen(<StudyNavigation tab="Map" oral={false} go={()=>{}}/>);
	assert.equal(nav.querySelector('[aria-pressed="true"]')?.textContent,"Progress");
	assert.equal(nav.querySelectorAll("button").length,5);
});

test("UEC targets and time are distinct from assessed retention, and Japanese is on request",()=>{
	const db=initial(), now=Date.parse("2026-12-21T13:00:00+09:00");
	const renderMap=()=>screen(<UECCard db={db} now={now} send={()=>{}} blocked={false}/>);
	const welcome=renderMap();
	assert.match(welcome.querySelector("h2")!.textContent!,/450 \/ 500/);
	assert.deepEqual([...welcome.querySelectorAll(".uec-targets dd")].map(n=>n.textContent),["180 / 200","90 / 100","90 / 100","90 / 100"]);
	launch(db,undefined,now,"exam");
	const c=db.courses[db.active]!,u=c.uec!;
	c.quiet=false;
	u.checked.push(0);
	u.index=4;
	u.subjectFocus="M";
	const good={result:"independent",evidence:"Correct",at:now,passes:1} as const;
	u.coverage={M1:good,P1:{...good,passes:2},J1:{...good,passes:2}};
	const map=renderMap();
	assert.deepEqual([...map.querySelectorAll(".uec-evidence strong")].map(n=>n.textContent),["2 / 74","1 / 74"]);
	assert.equal(map.querySelector(".uec-hours progress")?.getAttribute("value"),"0");
	assert.doesNotMatch(map.body.textContent!,/電子化で資料/);
	assert.match(map.querySelector(".board-start button")!.textContent!,/Math/);
	u.subjectFocus="J";
	const japanese=renderMap();
	assert.match(japanese.body.textContent!,/電子化で資料/);
	assert.equal(japanese.querySelector(".board-start"),null);
});

test("Today keeps the flexible 150-hour schedule closed until asked and respects shorter days",()=>{
	const db=initial(), now=Date.parse("2026-12-21T16:00:00+09:00");
	launch(db,undefined,now,"exam");
	const plan=(time=now)=>screen(<UECBudget db={db} now={time} send={async()=>true}/>);
	assert.ok(plan().querySelector("details.uec-budget:not([open])"));
	assert.equal(plan().querySelector("input[name='minutes']")?.getAttribute("value"),"300");
	assert.match(plan().body.textContent!,/Math 3h · Physics 1h 40m · Informatics 20m/);
	const c=db.courses[db.active]!;
	c.weekday=90;
	db.work.push({seconds:1200,at:now,subject:c.id,review:false});
	const shorter=plan();
	assert.match(shorter.querySelector("summary")!.textContent!,/1h 10m left/);
	assert.match(shorter.querySelector("summary")!.textContent!,/149h 40m in plan/);
	assert.equal(shorter.querySelector("input[name='minutes']")?.getAttribute("min"),"0");
	assert.equal(plan(Date.parse("2027-02-25T10:00:00+09:00")).querySelector("details"),null);
});
