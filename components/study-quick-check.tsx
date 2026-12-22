"use client";

import { memo, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import katex from "katex";
import { choiceAnswer } from "../src/core/android-study/quick-checks";

// Never mount Markdown links, images or other controls inside an answer button.
// Match the lesson's inline equations while keeping ordinary text literal.
const ChoiceText = memo(function ChoiceText({text}:{text:string}) {
	return <span className="choice-text">{text.split(/(\$\$[^$]+\$\$|\$[^$]+\$|\\\(.+?\\\))/g).map((part,i)=>{
		if (i%2===0) return part;
		const n = part.startsWith("$$") || part.startsWith("\\(") ? 2 : 1;
		try {
			const html = katex.renderToString(part.slice(n,-n), {trust:false, maxSize:8, maxExpand:200});
			return <span key={i} dangerouslySetInnerHTML={{__html:html}}/>;
		} catch { return part; }
	})}</span>;
});

// The selection is the first line of the existing draft. Keep any typed
// reasoning underneath it, including when switching or undoing a choice.
export function quickDraft(options:string[],answer:string) {
	const answers = [...options.map((_,i)=>choiceAnswer(options,i)),choiceAnswer(options,-1)];
	const first = answer.split("\n",1)[0]!;
	const selected = answers.indexOf(first);
	const notes = selected<0 ? answer : answer.slice(first.length+1);
	return {
		selected, notes,
		pick:(index:number)=>index===selected ? notes : answers[index]!+(notes ? "\n"+notes : ""),
	};
}

export function QuickCheck({options,answer,type,pages,children}: {
	options:string[];
	answer:string;
	type:(answer:string)=>void;
	pages:number;
	children:ReactNode;
}) {
	const {selected,notes,pick} = quickDraft(options,answer);
	const [expanded,expand] = useState(!!notes || pages>0);
	const extra = [notes && "Typed reply",pages>0 && `${pages} photo${pages===1?"":"s"}`].filter(Boolean).join(" · ");
	const responses = [...options,"Not sure"].map((text,i)=>({text,value:pick(i)}));
	return <>
		<div className="quick-check" role="group" aria-label="Choose one answer">
			{responses.map(({text,value},i)=>{
				const letter = i===options.length ? "?" : String.fromCharCode(65+i);
				return <button type="button" key={letter} disabled={value.length>20000} aria-pressed={i===selected} onClick={()=>type(value)}>
					<span className="choice-letter" aria-hidden={letter==="?"}>{letter}</span>
					<ChoiceText text={text}/>
					{i===selected && <Check aria-hidden size={18}/>}
				</button>;
			})}
		</div>
		{responses.some(({value})=>value.length>20000) && <p className="subtle">Shorten your note to fit all choices.</p>}
		<details className="quick-notes" open={expanded} onToggle={e=>expand(e.currentTarget.open)}>
			<summary>{extra || "Add a note, question or photo"}</summary>
			{children}
		</details>
	</>;
}
