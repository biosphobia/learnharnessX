/**
 * Sync merge rules (src/server/sync/merge.ts): the revision logic that
 * decides what a sync does with a record, the ledger union, the key-by-key
 * JSON merge, the settings split, and the attachment path mapping.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	canonicalJson, conflictCopyId, decideRecord, lineHash, mergeJson, mergeLedger, partsHash, remoteUnchanged, sameParts, sha256,
	syncedPathComponents, syncedSettings, withSyncedSettings, type RecordView,
} from "../src/server/sync/merge.ts";

const view = (over: Partial<RecordView>): RecordView => ({ local: null, base: null, remote: null, tombstone: false, deletedHere: false, ...over });
const A = { chat: "a" };
const B = { chat: "b" };
const C = { chat: "c" };

describe("sync hashing", () => {
	it("canonical JSON ignores key order and undefined values", () => {
		assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: undefined }] }), canonicalJson({ a: [2, { d: 1 }], b: 1 }));
		assert.notEqual(canonicalJson({ a: [1, 2] }), canonicalJson({ a: [2, 1] }));
	});

	it("parts compare by every part", () => {
		assert.equal(sameParts({ chat: "a", board: "x" }, { board: "x", chat: "a" }), true);
		assert.equal(sameParts({ chat: "a" }, { chat: "a", board: "x" }), false);
		assert.equal(sameParts(null, null), true);
		assert.equal(sameParts(A, null), false);
		assert.equal(partsHash({ chat: "a", board: "x" }), partsHash({ board: "x", chat: "a" }));
	});

	it("a half-applied push of our own parts is not a change by someone else", () => {
		const base = { chat: "c0", board: "b0" };
		const local = { chat: "c1", board: "b1" };
		assert.equal(remoteUnchanged({ chat: "c0", board: "b1" }, base, local), true);
		assert.equal(remoteUnchanged({ chat: "c0", board: "b2" }, base, local), false);
		assert.equal(remoteUnchanged(base, null, local), false, "no base: nothing is known to be unchanged");
	});
});

describe("sync record decisions", () => {
	it("identical content settles, whatever the base", () => {
		assert.equal(decideRecord(view({ local: A, remote: A })), "settle");
		assert.equal(decideRecord(view({ local: A, remote: A, base: B })), "settle");
	});

	it("a one-sided change copies across", () => {
		assert.equal(decideRecord(view({ local: A, base: A, remote: B })), "pull");
		assert.equal(decideRecord(view({ local: B, base: A, remote: A })), "push");
		assert.equal(decideRecord(view({ local: A })), "push", "only here: send it");
		assert.equal(decideRecord(view({ remote: A })), "pull", "only on the hub: take it");
	});

	it("a change on both sides, or different content at first link, is a conflict", () => {
		assert.equal(decideRecord(view({ local: B, base: A, remote: C })), "conflict");
		assert.equal(decideRecord(view({ local: A, remote: B })), "conflict");
	});

	it("a deletion elsewhere deletes only an unchanged local copy", () => {
		assert.equal(decideRecord(view({ local: A, base: A, tombstone: true })), "delete-local");
		assert.equal(decideRecord(view({ local: B, base: A, tombstone: true })), "push", "changed after the deletion: kept");
		assert.equal(decideRecord(view({ local: A, tombstone: true })), "push", "never synced here: kept");
	});

	it("absence without a deletion marker never deletes", () => {
		assert.equal(decideRecord(view({ local: A, base: A })), "push", "the hub lost it: send it back");
		assert.equal(decideRecord(view({ base: A, remote: A })), "pull", "missing here without a deliberate deletion: fetch it again");
	});

	it("a deliberate local deletion is sent, and gone-on-both-sides settles", () => {
		assert.equal(decideRecord(view({ base: A, remote: A, deletedHere: true })), "delete-remote");
		assert.equal(decideRecord(view({ base: A, remote: B, deletedHere: true })), "delete-remote", "the hub refuses it and keeps the changed version");
		assert.equal(decideRecord(view({ base: A, deletedHere: true })), "delete-remote", "never reached the hub: still goes to recovery");
		assert.equal(decideRecord(view({ base: A, tombstone: true, deletedHere: true })), "settle");
		assert.equal(decideRecord(view({ base: A })), "settle");
	});

	it("conflict copy ids are deterministic", () => {
		assert.equal(conflictCopyId("chat_1", sha256("x")), conflictCopyId("chat_1", sha256("x")));
		assert.notEqual(conflictCopyId("chat_1", sha256("x")), conflictCopyId("chat_1", sha256("y")));
		assert.match(conflictCopyId("chat_1", sha256("x")), /^[A-Za-z0-9_-]+$/);
	});
});

describe("ledger merge", () => {
	const none = new Set<string>();

	it("unions concurrent appends, hub order first", () => {
		assert.deepEqual(mergeLedger(["a", "b", "r1"], ["a", "b", "l1", "l2"], none), ["a", "b", "r1", "l1", "l2"]);
	});

	it("is idempotent and the same from either device", () => {
		const merged = mergeLedger(["a", "r1"], ["a", "l1"], none);
		assert.deepEqual(mergeLedger(merged, ["a", "l1"], none), merged);
		assert.deepEqual(mergeLedger(merged, merged, none), merged);
		assert.deepEqual(mergeLedger(merged, ["a", "r1"], none), merged);
	});

	it("does not bring back deliberately deleted lines", () => {
		assert.deepEqual(mergeLedger(["a", "b", "c"], ["a", "c"], new Set([lineHash("b")])), ["a", "c"]);
		assert.deepEqual(mergeLedger(["a", "c"], ["a", "b", "c"], new Set([lineHash("b")])), ["a", "c"], "another device still holding the line drops it");
	});

	it("keeps a line appended after the deletion", () => {
		assert.deepEqual(mergeLedger(["a", "b", "b2"], ["a"], new Set([lineHash("b")])), ["a", "b2"]);
	});

	it("keeps a line rewritten in place at its place (first line for an id still wins)", () => {
		// A deletion stripped "create" to "create'" and left the later link line.
		assert.deepEqual(mergeLedger(["create", "x", "link"], ["create'", "x", "link"], new Set([lineHash("create")])), ["create'", "x", "link"]);
		assert.deepEqual(mergeLedger(["a", "create", "link"], ["a", "create'", "link"], new Set([lineHash("create")])), ["a", "create'", "link"]);
	});

	it("drops exact duplicate lines", () => {
		assert.deepEqual(mergeLedger(["a", "a", "b"], ["a", "b", "b"], none), ["a", "b"]);
	});
});

describe("JSON merge", () => {
	it("merges different keys and keeps both sides' additions at first link", () => {
		assert.deepEqual(mergeJson({ a: 1 }, { a: 1, l: 2 }, { a: 1, r: 3 }), { merged: { a: 1, r: 3, l: 2 }, conflicts: 0 });
		assert.deepEqual(mergeJson({}, { l: 2 }, { r: 3 }), { merged: { r: 3, l: 2 }, conflicts: 0 });
	});

	it("takes the changed side, per key, at any depth", () => {
		const merged = mergeJson({ s: { x: 1, y: 1 } }, { s: { x: 2, y: 1 } }, { s: { x: 1, y: 3 } });
		assert.deepEqual(merged, { merged: { s: { x: 2, y: 3 } }, conflicts: 0 });
	});

	it("counts a same-key conflict and uses this device's value", () => {
		assert.deepEqual(mergeJson({ k: 0 }, { k: 1 }, { k: 2 }), { merged: { k: 1 }, conflicts: 1 });
	});

	it("propagates a deletion, unless the other side changed the key", () => {
		assert.deepEqual(mergeJson({ k: 1, z: 1 }, { z: 1 }, { k: 1, z: 1 }).merged, { z: 1 });
		assert.deepEqual(mergeJson({ k: 1, z: 1 }, { k: 1, z: 1 }, { z: 1 }).merged, { z: 1 });
		assert.deepEqual(mergeJson({ k: 1 }, {}, { k: 2 }).merged, { k: 2 }, "changed there after the deletion here: kept");
		assert.deepEqual(mergeJson({ k: 1 }, { k: 2 }, {}).merged, { k: 2 }, "changed here after the deletion there: kept");
	});

	it("merges lists of items with ids item by item", () => {
		const base = { folders: [{ id: "f1", name: "One" }] };
		const local = { folders: [{ id: "f1", name: "One" }, { id: "f2", name: "Two" }] };
		const remote = { folders: [{ id: "f1", name: "Uno" }, { id: "f3", name: "Three" }] };
		assert.deepEqual(mergeJson(base, local, remote).merged, { folders: [{ id: "f1", name: "Uno" }, { id: "f3", name: "Three" }, { id: "f2", name: "Two" }] });
		assert.deepEqual(mergeJson({ folders: [] }, { folders: [{ id: "a" }] }, { folders: [] }).merged, { folders: [{ id: "a" }] });
	});
});

describe("settings split", () => {
	const record = {
		version: 1,
		general: { autoUpdate: false },
		models: { strong: { model: { provider: "p", id: "m" } } },
		customProvider: { baseUrl: "http://localhost:1" },
		claudeCode: { enabled: true },
		agent: { tools: { search: false }, prompts: { "system-prompt.md": true }, fileAccess: { restricted: true, folders: ["/home/me/notes"] }, models: { extractor: {} }, search: { engine: "x" }, workerRequestConcurrency: 2 },
		appearance: { theme: "paper", proseFontSize: 18 },
		graph: { enabled: false },
		dictation: { language: "en" },
		compaction: { thresholdTokens: 64000 },
		futureKey: 1,
	};

	it("syncs preferences and leaves device-specific keys out", () => {
		assert.deepEqual(syncedSettings(record), {
			dictation: { language: "en" },
			agent: { tools: { search: false }, prompts: { "system-prompt.md": true } },
			appearance: { theme: "paper", proseFontSize: 18 },
			graph: { enabled: false },
			compaction: { thresholdTokens: 64000 },
		});
	});

	it("applying synced values never touches device-local keys", () => {
		const next = withSyncedSettings(record, { appearance: { theme: "ink" }, agent: { tools: { search: true } } });
		assert.deepEqual(next.general, record.general);
		assert.deepEqual(next.models, record.models);
		assert.deepEqual(next.customProvider, record.customProvider);
		assert.equal(next.futureKey, 1);
		assert.deepEqual(next.agent, { tools: { search: true }, fileAccess: record.agent.fileAccess, models: record.agent.models, search: record.agent.search, workerRequestConcurrency: 2 });
		assert.deepEqual(next.appearance, { theme: "ink" });
		assert.equal("graph" in next, false, "a synced section removed elsewhere is removed here");
		assert.deepEqual(syncedSettings(next), { appearance: { theme: "ink" }, agent: { tools: { search: true } } });
	});
});

describe("attachment path mapping", () => {
	it("maps absolute paths of any platform to components", () => {
		assert.deepEqual(syncedPathComponents("/data/user/0/app/files/home/Attachments/n.pdf"), ["data", "user", "0", "app", "files", "home", "Attachments", "n.pdf"]);
		assert.deepEqual(syncedPathComponents("C:\\Users\\me\\Notes\\n.pdf"), ["C_", "Users", "me", "Notes", "n.pdf"]);
		assert.deepEqual(syncedPathComponents("/a/folder/"), ["a", "folder"]);
	});

	it("refuses relative paths and anything that climbs", () => {
		assert.equal(syncedPathComponents("notes/n.pdf"), null);
		assert.equal(syncedPathComponents("~/n.pdf"), null);
		assert.equal(syncedPathComponents("/a/../etc/passwd"), null);
		assert.equal(syncedPathComponents("/"), null);
	});
});
