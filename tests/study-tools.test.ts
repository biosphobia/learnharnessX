import test from "node:test";
import assert from "node:assert/strict";
import { initial } from "../src/core/android-study/engine.ts";
import { toolsFor, changeTools, mergeTools } from "../src/server/study-tools.ts";
import { transfer, receive } from "../src/server/study-transfer.ts";
test("plugin build, edit, reuse, invalid edit, restore, conflict and independent notebook identity", async () => {
	const db = initial();
	const generate = async () =>
		JSON.stringify({ title: "Slope", summary: "Change the intercept" }) + "\nroot.textContent='Slope'";
	const id = await changeTools(db, { mode: "build", prompt: "Adjust slope" }, generate);
	assert.equal(
		await changeTools(db, { mode: "build", prompt: "adjust   Slope" }, async () => {
			throw Error("unexpected generation");
		}),
		id,
	);
	const old = toolsFor(db)[0]!;
	await changeTools(db, { mode: "build", id, prompt: "Add axes" }, async () => (await generate()) + "+' axes'");
	assert.equal(mergeTools([old], toolsFor(db)).length, 3);
	const saved = structuredClone(db);
	await assert.rejects(
		changeTools(db, { mode: "build", id, prompt: "Bad" }, async () => (await generate()) + ";root("),
	);
	assert.deepEqual(db, saved);
	await changeTools(db, { mode: "restore", id }, generate);
	assert.deepEqual(toolsFor(db)[0]!.current, old.current);
	assert.equal("plugins" in transfer(db), false);
	const packet = transfer(db, true);
	assert.equal(toolsFor(receive(initial(), packet)).length, 1);
	const synced = receive(initial(), packet, true);
	assert.equal(toolsFor(synced).length, 2);
	assert.equal(receive(synced, packet, true), synced);
	assert.throws(() => mergeTools([], [{ ...old, current: { ...old.current, code: "root.innerHTML='</script>'" } }]));
});
