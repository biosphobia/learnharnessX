import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { CoachPanel } from "../components/study-coach-panel.tsx";
import { challenge } from "../src/core/android-study/uec.ts";
(globalThis as Record<string, unknown>).React = React;

function render(text:string){
	const html = renderToStaticMarkup(<CoachPanel text={text}/>);
	return parseHTML("<html><body>"+html+"</body></html>").document;
}

test("Coach lays out original and spaced UEC prompts without adding answers",()=>{
	const current = challenge(0);
	const compact = current.replace(/\s+([1-8]\) )/g," $1");
	const spaced = compact.replace(/ ([1-8]\) )/g,"\n\n$1");
	for (const source of [current,compact,spaced]){
		const doc = render(source);
		const prompts = [...doc.querySelectorAll(".coach-question")];
		assert.equal(prompts.length,8);
		assert.equal(doc.querySelectorAll(".coach-subject").length,4);
		assert.deepEqual(prompts.map(x=>x.querySelector(".coach-question-number")?.textContent),["Q1","Q2","Q3","Q4","Q5","Q6","Q7","Q8"]);
		assert.equal(prompts[0]?.querySelector(".katex")?.getAttribute("data-tex"),String.raw`\dfrac{3}{4} - \dfrac{2}{3}`);
		assert.match(prompts[5]!.textContent!,/constant speed/);
		assert.match(prompts[6]!.textContent!,/\[2,5,4\]/);
		assert.match(prompts[7]!.textContent!,/因果関係/);
		assert.doesNotMatch(prompts[7]!.textContent!,/minutes/);
		assert.match(doc.querySelector(".coach-notes")!.textContent!,/25 minutes/);
		assert.doesNotMatch(doc.querySelector(".coach-copy")!.textContent!,/1\/12|Check only after submitting/);
		assert.equal(doc.querySelector(".katex-error"),null);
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
