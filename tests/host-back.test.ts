import assert from "node:assert/strict";
import { test } from "node:test";
import { registerBackHandler, runBackHandlers } from "../components/host-back.ts";

test("Back runs the most recently registered surface first and stops at the first that consumes it", () => {
	const calls: string[] = [];
	const offDrawer = registerBackHandler(() => { calls.push("drawer"); return true; });
	const offSheet = registerBackHandler(() => { calls.push("sheet"); return true; });
	assert.equal(runBackHandlers(), true);
	assert.deepEqual(calls, ["sheet"]);
	offSheet();
	assert.equal(runBackHandlers(), true);
	assert.deepEqual(calls, ["sheet", "drawer"]);
	offDrawer();
	assert.equal(runBackHandlers(), false, "nothing open: the shell falls back to history, then leaves the app");
});

test("a closed surface passes Back on, and a throwing one cannot trap the learner", () => {
	const calls: string[] = [];
	const offA = registerBackHandler(() => { calls.push("a"); return true; });
	const offClosed = registerBackHandler(() => { calls.push("closed"); return false; });
	const offBroken = registerBackHandler(() => { throw new Error("broken surface"); });
	assert.equal(runBackHandlers(), true);
	assert.deepEqual(calls, ["closed", "a"]);
	offA(); offClosed(); offBroken();
});
