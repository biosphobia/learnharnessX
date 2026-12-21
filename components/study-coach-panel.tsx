"use client";

import { memo, type ReactNode } from "react";
import { CoachFigure } from "./coach-figure";
import { HostMarkdown } from "./host-markdown";

// Display only. Keep the original prompt intact for grading, speech and transfers.
const subjects: Record<number, string> = { 1: "Mathematics", 6: "Physics", 7: "Informatics", 8: "Japanese" };
const expressions = new Map([
	["3/4 − 2/3.", String.raw`$\dfrac{3}{4} - \dfrac{2}{3}$`],
	["Factor x²−5x+6.", "Factor $x^2 - 5x + 6$."],
	["Solve 2x−3≤7.", String.raw`Solve $2x - 3 \le 7$.`],
	["For y=x² find the slope between x=2 and x=3. What would slope at just 2 mean?",
		"For $y=x^2$ find the slope between $x=2$ and $x=3$. What would slope at just 2 mean?"],
	["s starts at 0. For x in [2,5,4], add x only if x is even. Trace s.",
		"$s$ starts at 0. For $x$ in `[2,5,4]`, add $x$ only if $x$ is even. Trace $s$."],
]);

function assessment(body: string) {
	// Both the old one-paragraph prompt and the newer spaced version can be in a notebook.
	const markers = [...body.matchAll(/(?:^|\s)([1-8])\)\s+/g)];
	if (![7,8].includes(markers.length) || markers.some((m,i) => Number(m[1]) !== i+1)) return;
	const intro = body.slice(0,markers[0]!.index).trim();
	const items = markers.map((m,i) => body.slice(m.index + m[0].length,markers[i+1]?.index).trim());
	const [last, ...notes] = items.at(-1)!.split(/\n\s*\n/);
	items[items.length - 1] = last!;
	if (items.some(item => !item)) return;
	return {intro,items,notes:notes.join("\n\n").trim()};
}

// An unfinished eight-question assessment can survive an upgrade. Only label
// the seven required answers until the learner elects to study Japanese.
export const diagnosticBlanks = "1 ?  2 ?  3 ?  4 ?  5 ?  6 ?  7 ?";

// Recover compact numbered prose from older replies. Leave code, tables, math
// and nonconsecutive labels alone, so a coordinate or algorithm stays literal.
function paragraphs(body: string) {
	if (/[`$|~\\]/.test(body)) return body;
	return body.split("\n").map(line => {
		const matches = [...line.matchAll(/(?:^|\s)(\d{1,2})\)\s+/g)];
		if (matches.length < 2 || matches.some((m,i) => Number(m[1]) !== i+1)) return line;
		const intro = line.slice(0,matches[0]!.index).trimEnd();
		if (intro && !/[.!?:。！？：]$/.test(intro)) return line;
		const items = matches.map((m,i) => line.slice(m.index,matches[i+1]?.index).trim());
		return [intro,...items].filter(Boolean).join("\n\n");
	}).join("\n");
}

// Split before Markdown so instructions never appear as code or trigger a
// remote embed. Respect ordinary fenced examples, including longer fences.
function explanation(body: string) {
	if (!/^[ \t]*```[ \t]*visual[ \t]*$/im.test(body))
		return <HostMarkdown text={paragraphs(body)} />;
	const lines = body.split("\n");
	const result: ReactNode[] = [];
	let from = 0, figures = 0, fence = "";
	function prose(until: number) {
		const text = lines.slice(from, until).join("\n");
		if (text.trim()) result.push(<HostMarkdown key={"p" + from} text={paragraphs(text)} />);
	}
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!.trim();
		if (fence) {
			if (line.startsWith(fence) && /^[`]+$|^~+$/.test(line)) fence = "";
			continue;
		}
		if (!/^```[ \t]*visual$/i.test(line)) {
			fence = /^[`]{3,}|^~{3,}/.exec(line)?.[0] ?? "";
			continue;
		}
		prose(i);
		const start = ++i;
		while (i < lines.length && lines[i]!.trim() !== "```") i++;
		figures++;
		if (figures <= 3) {
			const raw = i < lines.length ? lines.slice(start, i).join("\n") : "";
			result.push(<CoachFigure key={"v" + start} body={raw.length <= 2400 ? raw : ""} />);
		} else if (figures === 4) {
			result.push(<p key="limit" className="subtle">Only the first three figures are shown.</p>);
		}
		from = i + 1;
	}
	prose(lines.length);
	return result;
}

const style = `
.study .coach-copy{color:#eff7f7;min-width:0;margin-top:7px;overflow-wrap:anywhere;line-break:strict}
.study .coach-copy .lh-prose{font:inherit;line-height:1.55;height:auto;min-width:0;max-width:100%;--lh-ink-strong:#baf6eb;--lh-ink-italic:#f7d9a8;--foreground:#eff7f7;--muted-foreground:#b9d1d7}
.study .coach-copy .lh-prose p{margin:0;white-space:normal}
.study .coach-copy .lh-prose > * + *{margin-top:.65em}
.study .coach-copy .lh-prose :is(h1,h2,h3,h4,h5,h6),.study .coach-copy .coach-title{color:#f7fffe;font:700 1.15em/1.32 system-ui;margin:1em 0 .3em;text-wrap:balance}
.study .coach-copy .lh-prose :is(h1,h2,h3,h4,h5,h6):first-child,.study .coach-copy .coach-title{margin-top:0}
.study .coach-copy .coach-date{font-size:.79em;letter-spacing:.02em;font-weight:600;color:#b1cbd1;margin-bottom:3px}
.study .coach-copy .lh-prose :is(ol,ul){list-style-position:outside;padding-inline-start:1.45em}
.study .coach-copy .lh-prose ol{list-style-type:decimal}
.study .coach-copy .lh-prose ul{list-style-type:disc}
.study .coach-copy .lh-prose li{padding:.22em 0 .22em .2em}
.study .coach-copy .lh-prose li::marker{color:#69efd1;font-weight:700}
.study .coach-copy .lh-prose li > p{display:block}
.study .coach-copy .lh-prose p + p{margin-top:.65em}
.study .coach-copy .lh-prose blockquote{border-inline-start:3px solid #65cfba;padding-inline-start:.8em;color:#d1e9e8}
.study .coach-copy .lh-prose :is(pre,.katex-display,[data-testid="md-table"]){overflow-x:auto;max-width:100%}
.study .coach-copy .lh-prose :not(.katex-display) > .katex{display:inline-block;vertical-align:middle;max-width:100%;overflow-x:auto;padding:.12em 0}
.study .coach-copy .lh-prose [data-streamdown="inline-code"]{color:#c9f7e9;background:#0f1d23;padding:1px 4px;white-space:pre-wrap}
.study .coach-copy .coach-subject{color:#7cebd3;font-size:.82em;font-weight:650;letter-spacing:.025em;border-top:1px solid #345059;margin:14px 0 2px;padding-top:10px}
.study .coach-copy .coach-question{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:start;gap:10px;padding:7px 0}
.study .coach-copy .coach-question-number{background:#21423f;color:#95f5dd;font-weight:700;font-size:.82em;line-height:1.85;min-width:2.4em;text-align:center;border-radius:7px;font-variant-numeric:tabular-nums}
.study .coach-copy .coach-notes{margin-top:12px;padding:12px 13px;background:#101f25;border-radius:10px;color:#ccdee1;font-size:.91em}
`;

export const CoachPanel = memo(function CoachPanel({text}:{text:string}) {
	const source = text.replace(/\r\n?/g, "\n");
	const header = /^UEC · (\d{4}-\d{2}-\d{2}) · ([^\n]+)\n+/.exec(source);
	const body = source.slice(header?.[0].length ?? 0);
	const diagnostic = header?.[2]?.startsWith("Starting point") ? assessment(body) : undefined;
	return (
		<div className="coach-copy">
			<style href="coach-copy" precedence="default">{style}</style>
			{header && <>
				<div className="coach-date">UEC · <time dateTime={header[1]}>{header[1]}</time></div>
				<h3 className="coach-title">{header[2]}</h3>
			</>}
			{diagnostic ? <>
				<HostMarkdown text={diagnostic.intro} />
				{diagnostic.items.map((item,i) => (
					<div key={i}>
						{subjects[i+1] && <h4 className="coach-subject">{subjects[i+1]}</h4>}
						<div className="coach-question" lang={i===7 ? "ja" : undefined}>
							<span className="coach-question-number">Q{i+1}</span>
							<HostMarkdown text={expressions.get(item) ?? item} />
						</div>
					</div>
				))}
				{diagnostic.notes && <div className="coach-notes"><HostMarkdown text={diagnostic.notes} /></div>}
			</> : explanation(body)}
		</div>
	);
});
