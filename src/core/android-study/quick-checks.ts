import type { Course } from "./engine.ts";

// Keep the exact choices in the visible notebook, including on older clients.
// The answer key is never requested. Only the current exercise is interactive.
const heading = "\n\nQuick check\n";
const sideTurns = new Set(["Hint", "Small hint", "Ask", "Side question", "Observe", "Think aloud", "Compare solutions"]);

function optionsFrom(raw: unknown): string[] | undefined {
	if (!Array.isArray(raw) || raw.length < 2 || raw.length > 5) return;
	const options: string[] = [];
	const seen = new Set(["?", "？", "not sure"]);
	for (const value of raw) {
		if (typeof value !== "string") return;
		const text = value.trim();
		const normalized = text.toLowerCase().replace(/\s+/gu, " ");
		if (!text || text.length > 180 || /[\x00-\x1f\x7f\u2028\u2029]/u.test(text) || seen.has(normalized)) return;
		seen.add(normalized);
		options.push(text);
	}
	return options;
}

export function choiceAnswer(options: string[], index: number) {
	return index === -1 ? "?" : String.fromCharCode(65 + index) + ") " + options[index];
}

export function withQuickCheck(body: string, raw: unknown) {
	const options = optionsFrom(raw);
	if (!options || body.includes(heading)) return body;
	return body + heading + options.map((_, index) => choiceAnswer(options, index)).join("\n");
}

function parseQuickCheck(text: string) {
	const parts = text.split(heading);
	if (parts.length !== 2 || !parts[0]!.trim()) return;
	const body = parts[0]!;
	const options = optionsFrom(parts[1]!.split("\n").map(line => line.slice(3)));
	if (options && withQuickCheck(body, options) === text) return {body, options};
}

export function activeQuickCheck(c: Course) {
	const last = c.history.at(-1), exam = c.exams.at(-1), u = c.uec;
	if (last?.speaker !== "Coach" || c.quiet || !c.exercise || (exam && exam.percent === undefined)) return;
	if (u && (u.oral || !u.checked.includes(0) || !u.directive)) return;
	// A hint, voice comment or related question leaves the same problem open.
	// Stop at the first task boundary, even when the next problem repeats the stem.
	for (let i = c.history.length - 1; i >= 0; --i) {
		const entry = c.history[i]!;
		if (entry.speaker !== "Coach") continue;
		if (entry.origin !== "coach") return;
		const check = parseQuickCheck(entry.text);
		if (check) {
			if (u?.directive && !check.body.includes(u.directive.task)) return;
			if (last === entry) return check;
			const stem = u?.directive?.task ?? check.body;
			const body = last.text.includes(stem) ? last.text : last.text + "\n\n" + stem;
			return {body, options: check.options};
		}
		if (!sideTurns.has(entry.activity ?? "")) return;
	}
}
