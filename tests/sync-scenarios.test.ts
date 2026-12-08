/**
 * Sync safety scenarios (docs/sync.md). Each scenario runs the real hub and
 * the real device sync client over two or three data folders in a temp
 * directory; the devices reach the hub through its real request handler.
 * The "app" on each side is simulated by writing the same files the stores
 * write and calling the same deletion seam the stores call.
 *
 * EVERY scenario ends with the same invariant (World.check, run by
 * `scenario` itself): every session, message, board, graph entry, source,
 * preference and attached file that was created and not deliberately
 * deleted still exists in some live data folder, and everything that was
 * deliberately deleted is in the hub's recovery area (or still waiting on
 * its device to be sent there). A change to the sync code must add or
 * extend a scenario that shows the exact situation it changes.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { Device } from "../src/server/sync/device.ts";
import { Hub } from "../src/server/sync/hub.ts";
import { handleHubRequest } from "../src/server/sync/hub-http.ts";
import { ledgerLines, sha256 } from "../src/server/sync/merge.ts";
import type { SyncEnv } from "../src/server/sync/replica.ts";

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "lh-sync-scenarios-"));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const PASSWORD = "owner-password";
const HUB_URL = "http://localhost:4999";
let worlds = 0;

interface Side {
	name: string;
	dir: string;
	data: string;
	attachments: string;
	env: SyncEnv;
	busy: Set<string>;
	events: string[];
	/** The stores' deletion seam on this side. */
	keep(file: string): void;
}

interface DeviceSide extends Side {
	device: Device;
	/** Called before each request; throw to simulate a dropped connection. `after` runs once the hub has answered. */
	fault: ((index: number, url: string) => void | "after") | null;
	requests: number;
	free: number;
}

class World {
	readonly dir = path.join(ROOT, `w${++worlds}`);
	clock = Date.parse("2026-12-01T10:00:00.000Z");
	hubSide: Side;
	hub: Hub;
	devices: DeviceSide[] = [];
	/** Unique marker strings: created content → whether it was deliberately deleted. */
	tokens = new Map<string, boolean>();
	private counter = 0;

	constructor() {
		this.hubSide = this.side("hub");
		this.hub = new Hub(this.hubSide.env, async (password) => password === PASSWORD);
		this.hubSide.keep = (file) => this.hub.replica.keepBeforeDelete(file);
	}

	private side(name: string): Side {
		const dir = path.join(this.dir, name);
		const data = path.join(dir, "data");
		const attachments = path.join(dir, "home", "Attachments");
		fs.mkdirSync(data, { recursive: true });
		fs.mkdirSync(attachments, { recursive: true });
		const busy = new Set<string>();
		const events: string[] = [];
		const env: SyncEnv = {
			dataDir: data,
			secretsDir: dir,
			attachmentsDir: attachments,
			isBusy: (chatId) => busy.has(chatId),
			emit: (type, payload) => { events.push(`${type}${"chatId" in payload ? `:${String(payload.chatId)}` : ""}`); },
			// The file-access rule of the test devices: the tutor may read its own home folder only.
			readablePath: (file) => (path.resolve(file).startsWith(path.join(dir, "home") + path.sep) && fs.existsSync(file) ? fs.realpathSync(file) : null),
			hasLocalFile: (file) => path.resolve(file).startsWith(dir + path.sep) && fs.existsSync(file),
			fetch: (() => Promise.reject(new Error("no network"))) as typeof fetch,
			now: () => (this.clock += 1000),
			deviceName: name,
			maxAttachmentBytes: 64 * 1024,
		};
		return { name, dir, data, attachments, env, busy, events, keep: () => {} };
	}

	device(name: string): DeviceSide {
		const side = this.side(name) as DeviceSide;
		side.fault = null;
		side.requests = 0;
		side.free = Number.MAX_SAFE_INTEGER;
		side.env.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const index = side.requests++;
			const mode = side.fault?.(index, url);
			const response = await handleHubRequest(this.hub, new Request(url, init), new URL(url).pathname.split("/").slice(3));
			if (mode === "after") throw new TypeError("connection lost after the request was handled");
			return response;
		}) as typeof fetch;
		side.device = new Device(side.env, () => side.free);
		side.keep = (file) => side.device.keepBeforeDelete(file);
		this.devices.push(side);
		return side;
	}

	async linked(name: string): Promise<DeviceSide> {
		const side = this.device(name);
		assert.deepEqual(await side.device.linkTo(HUB_URL, PASSWORD, name), { ok: true });
		return side;
	}

	token(kind: string): string {
		const token = `tok${++this.counter}${kind}tok`;
		this.tokens.set(token, false);
		return token;
	}

	deleted(...tokens: string[]): void {
		for (const token of tokens) this.tokens.set(token, true);
	}

	/** The user replaced this content themselves by editing it (a rename, a redrawn board): it is no longer expected anywhere. */
	replaced(...tokens: string[]): void {
		for (const token of tokens) this.tokens.delete(token);
	}

	/** Sync every device until a full pass changes nothing. */
	async settle(...sides: DeviceSide[]): Promise<void> {
		const list = sides.length ? sides : this.devices.filter((side) => side.device.linked);
		for (let pass = 0; pass < 6; pass++) {
			const before = this.fingerprint();
			for (const side of list) {
				const result = await side.device.sync();
				assert.equal(result.ok, true, `${side.name} sync: ${side.device.status().error}`);
			}
			if (pass > 0 && this.fingerprint() === before) return;
		}
		assert.fail("devices did not settle");
	}

	/** Hash of all live synced content on every side. */
	fingerprint(): string {
		return sha256(JSON.stringify([this.hubSide, ...this.devices].map((side) => liveFiles(side).map((file) => [path.relative(side.dir, file), sha256(fs.readFileSync(file))]))));
	}

	/** THE INVARIANT. */
	check(): void {
		const live = [this.hubSide, ...this.devices].flatMap(liveFiles).map((file) => fs.readFileSync(file, "utf-8")).join("\n");
		const recovery = [
			...walk(path.join(this.hubSide.data, "sync", "recovery")),
			...this.devices.flatMap((side) => walk(path.join(side.data, "sync", "trash"))),
		].map((file) => fs.readFileSync(file, "utf-8")).join("\n");
		const lost: string[] = [];
		for (const [token, deleted] of this.tokens) {
			if (live.includes(token)) continue;
			if (deleted && recovery.includes(token)) continue;
			lost.push(`${token} (${deleted ? "deleted, not in recovery" : "lost"})`);
		}
		assert.deepEqual(lost, [], "content lost");
	}
}

function walk(dir: string): string[] {
	const out: string[] = [];
	let entries: fs.Dirent[];
	try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
	for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
		const next = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...walk(next));
		else out.push(next);
	}
	return out;
}

/** The files that are a side's live content: its data (without sync's own folder) and its attachments. */
function liveFiles(side: Side): string[] {
	return [
		...["chats", "boards", "graph", "themes", "prompts"].flatMap((name) => walk(path.join(side.data, name))),
		...(fs.existsSync(path.join(side.data, "settings.json")) ? [path.join(side.data, "settings.json")] : []),
		...walk(side.attachments),
	];
}

/** Like `tree`, with the world's own temp folder name taken out of the content, to compare two worlds. */
function portableTree(dir: string, world: World): Record<string, string> {
	return Object.fromEntries(walk(dir).map((file) => [path.relative(dir, file), sha256(fs.readFileSync(file, "utf-8").split(world.dir).join("<world>"))]));
}

/** Every file under a folder with its hash, for byte-identical comparisons. */
function tree(dir: string): Record<string, string> {
	return Object.fromEntries(walk(dir).map((file) => [path.relative(dir, file), sha256(fs.readFileSync(file))]));
}

// ─── the simulated app (the same bytes and seams as src/store) ───────────────

const chatFile = (side: Side, id: string) => path.join(side.data, "chats", `${id}.json`);
const boardFile = (side: Side, id: string) => path.join(side.data, "boards", `${id}.json`);

function writeJson(file: string, value: unknown): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, JSON.stringify(value, null, "\t"));
}

function readChat(side: Side, id: string): { id: string; title: string; updatedAt: string; messages: Array<{ id: string; role: string; content: string }> } {
	return JSON.parse(fs.readFileSync(chatFile(side, id), "utf-8"));
}

function createChat(side: Side, id: string, title: string, ...messages: string[]): void {
	writeJson(chatFile(side, id), {
		id, title, createdAt: new Date(side.env.now()).toISOString(), updatedAt: new Date(side.env.now()).toISOString(),
		messages: messages.map((content, index) => ({ id: `m${index}`, role: "user", content })), version: 2,
	});
}

/** store/chats.ts saveMessages: appends and bumps updatedAt. */
function say(side: Side, id: string, content: string): void {
	const chat = readChat(side, id);
	chat.messages.push({ id: `m${chat.messages.length}-${side.name}`, role: "user", content });
	chat.updatedAt = new Date(side.env.now()).toISOString();
	writeJson(chatFile(side, id), chat);
}

/** store/chats.ts renameChat: updatedAt stays put. */
function rename(side: Side, id: string, title: string): void {
	writeJson(chatFile(side, id), { ...readChat(side, id), title });
}

/** store/chats.ts deleteChat (the seam, then the unlink) plus the board's removal. */
function deleteChat(side: Side, id: string): void {
	side.keep(chatFile(side, id));
	fs.unlinkSync(chatFile(side, id));
	fs.rmSync(boardFile(side, id), { force: true });
}

function writeBoard(side: Side, id: string, content: string): void {
	writeJson(boardFile(side, id), { version: 1, chatId: id, updatedAt: new Date(side.env.now()).toISOString(), strokes: [content] });
}

const ledger = (side: Side, name: string) => path.join(side.data, "graph", `${name}.jsonl`);

/** store/graph.ts appendLine. */
function append(side: Side, name: string, record: Record<string, unknown>): void {
	fs.mkdirSync(path.dirname(ledger(side, name)), { recursive: true });
	fs.appendFileSync(ledger(side, name), `${JSON.stringify(record)}\n`);
}

function node(id: string, token: string, chatId: string): Record<string, unknown> {
	return { id, name: token, statement: `statement ${token}`, aliases: [], createdAt: "2026-12-01T00:00:00.000Z", provenance: [{ chatId, messageId: "m0" }] };
}

/** store/graph.ts rewriteLedgers: the seam, then the atomic rewrite. */
function rewriteLedger(side: Side, name: string, keepLine: (record: Record<string, unknown>) => boolean): void {
	const file = ledger(side, name);
	const lines = ledgerLines(fs.readFileSync(file, "utf-8")).filter((line) => keepLine(JSON.parse(line)));
	side.keep(file);
	fs.writeFileSync(file, lines.length ? `${lines.join("\n")}\n` : "");
}

function ledgerNames(side: Side, name: string): string[] {
	try { return ledgerLines(fs.readFileSync(ledger(side, name), "utf-8")).map((line) => String(JSON.parse(line).name)); } catch { return []; }
}

function settings(side: Side): Record<string, Record<string, unknown>> {
	try { return JSON.parse(fs.readFileSync(path.join(side.data, "settings.json"), "utf-8")); } catch { return {}; }
}

function setSettings(side: Side, change: (record: Record<string, Record<string, unknown>>) => void): void {
	const record = { version: 1, ...settings(side) } as unknown as Record<string, Record<string, unknown>>;
	change(record);
	writeJson(path.join(side.data, "settings.json"), record);
}

function chatIds(side: Side): string[] {
	try { return fs.readdirSync(path.join(side.data, "chats")).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5)).sort(); } catch { return []; }
}

function titles(side: Side): string[] {
	return chatIds(side).map((id) => readChat(side, id).title).sort();
}

function has(side: Side, id: string, token: string): boolean {
	try { return fs.readFileSync(chatFile(side, id), "utf-8").includes(token); } catch { return false; }
}

/** A scenario gets a fresh world; the invariant runs after its body, always. */
function scenario(name: string, body: (world: World) => Promise<void>): void {
	it(name, async () => {
		const world = new World();
		await body(world);
		world.check();
	});
}

// ─── scenarios ───────────────────────────────────────────────────────────────

describe("sync: linking and copying", () => {
	scenario("first link with data on both sides merges; neither side is overwritten", async (w) => {
		const [hubOnly, phoneOnly, shared, hubVersion, phoneVersion] = ["hub", "phone", "shared", "hubv", "phonev"].map((kind) => w.token(kind));
		createChat(w.hubSide, "chat_hub", "On the hub", hubOnly!);
		createChat(w.hubSide, "chat_same", "Identical", shared!);
		createChat(w.hubSide, "chat_diff", "Different", hubVersion!);
		const phone = w.device("phone");
		createChat(phone, "chat_phone", "On the phone", phoneOnly!);
		fs.mkdirSync(path.dirname(chatFile(phone, "chat_same")), { recursive: true });
		fs.copyFileSync(chatFile(w.hubSide, "chat_same"), chatFile(phone, "chat_same"));
		createChat(phone, "chat_diff", "Different", phoneVersion!);
		append(w.hubSide, "nodes", node("n1", w.token("hubnode"), "chat_hub"));
		append(phone, "nodes", node("n2", w.token("phonenode"), "chat_phone"));

		assert.deepEqual(await phone.device.linkTo(HUB_URL, PASSWORD, "Phone"), { ok: true });
		await w.settle();

		for (const side of [w.hubSide, phone]) {
			assert.equal(has(side, "chat_hub", hubOnly!), true);
			assert.equal(has(side, "chat_phone", phoneOnly!), true);
			assert.equal(chatIds(side).filter((id) => id.startsWith("chat_same")).length, 1, "identical records are one record");
			assert.equal(has(side, "chat_diff", phoneVersion!), true, "the version received last keeps the id");
			assert.deepEqual(titles(side).filter((title) => title.startsWith("Different")), ["Different", `Different (from Web)`]);
			assert.equal(ledgerNames(side, "nodes").length, 2);
		}
		assert.deepEqual(tree(path.join(w.hubSide.data, "chats")), tree(path.join(phone.data, "chats")));
	});

	scenario("one-sided edits copy across in both directions", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		const [first, fromPhone, fromDesktop, fromHub] = ["first", "p", "d", "h"].map((kind) => w.token(kind));
		createChat(phone, "chat_a", "Session A", first!);
		await w.settle();
		assert.equal(has(desktop, "chat_a", first!), true);

		say(phone, "chat_a", fromPhone!);
		await w.settle();
		assert.equal(has(desktop, "chat_a", fromPhone!), true);

		say(desktop, "chat_a", fromDesktop!);
		await w.settle();
		assert.equal(has(phone, "chat_a", fromDesktop!), true);

		say(w.hubSide, "chat_a", fromHub!); // an edit made in the browser on the hub
		await w.settle();
		assert.equal(has(phone, "chat_a", fromHub!), true);
		assert.equal(has(desktop, "chat_a", fromHub!), true);
		assert.deepEqual(chatIds(phone), ["chat_a"], "no copies for one-sided edits");
		assert.ok(desktop.events.includes("record-changed:chat_a"), "open windows are told to refresh");
	});

	scenario("a rename alone (updatedAt unchanged) syncs", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		const oldTitle = w.token("title");
		createChat(phone, "chat_a", oldTitle, w.token("m"));
		await w.settle();
		const before = readChat(phone, "chat_a").updatedAt;
		const renamed = w.token("renamed");
		rename(phone, "chat_a", renamed);
		assert.equal(readChat(phone, "chat_a").updatedAt, before);
		await w.settle();
		assert.equal(readChat(desktop, "chat_a").title, renamed);
		assert.equal(readChat(w.hubSide, "chat_a").title, renamed);
		w.replaced(oldTitle);
		assert.deepEqual(chatIds(desktop), ["chat_a"]);
	});

	scenario("repeated sync is a no-op", async (w) => {
		const phone = await w.linked("phone");
		createChat(phone, "chat_a", "A", w.token("m"));
		writeBoard(phone, "chat_a", w.token("board"));
		append(phone, "nodes", node("n1", w.token("node"), "chat_a"));
		setSettings(phone, (record) => { record.appearance = { theme: "paper" }; });
		await w.settle();
		// Only the "last synced" time moves: it lives in the two state files.
		const stable = (dir: string) => Object.fromEntries(walk(dir).filter((file) => !/sync[\\/](state|hub)\.json$/.test(file))
			.map((file) => [path.relative(dir, file), `${sha256(fs.readFileSync(file))}@${fs.statSync(file).mtimeMs}@${fs.statSync(file).ino}`]));
		const data = { hub: stable(w.hubSide.data), phone: stable(phone.data) };
		const requests = phone.requests;
		for (let i = 0; i < 3; i++) assert.equal((await phone.device.sync()).ok, true);
		assert.deepEqual({ hub: stable(w.hubSide.data), phone: stable(phone.data) }, data, "no file was written, on either side");
		assert.equal(phone.requests - requests, 3 * 2, "an idle sync is a manifest read and a last-sync stamp");
		assert.deepEqual(walk(path.join(w.hubSide.data, "sync", "staging")), [], "uploads are not kept after their commit");
	});
});

describe("sync: conflicts", () => {
	scenario("the same session changed on two devices: both kept, board copied", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		createChat(phone, "chat_a", "Shared", w.token("base"));
		const baseBoard = w.token("baseboard");
		writeBoard(phone, "chat_a", baseBoard);
		await w.settle();

		const [phoneEdit, desktopEdit, phoneBoard, desktopBoard] = ["pe", "de", "pb", "db"].map((kind) => w.token(kind));
		say(phone, "chat_a", phoneEdit!);
		writeBoard(phone, "chat_a", phoneBoard!);
		say(desktop, "chat_a", desktopEdit!);
		writeBoard(desktop, "chat_a", desktopBoard!);
		w.replaced(baseBoard); // both devices redrew the board

		assert.equal((await phone.device.sync()).ok, true); // the hub receives the phone's version first
		await w.settle();

		for (const side of [w.hubSide, phone, desktop]) {
			const ids = chatIds(side);
			assert.equal(ids.length, 2, `${side.name} has both versions`);
			const copy = ids.find((id) => id !== "chat_a")!;
			assert.equal(has(side, "chat_a", desktopEdit!), true, "the version received last keeps the id and place");
			assert.equal(readChat(side, copy).title, "Shared (from phone)");
			assert.equal(readChat(side, copy).id, copy);
			assert.equal(has(side, copy, phoneEdit!), true);
			assert.ok(fs.readFileSync(boardFile(side, "chat_a"), "utf-8").includes(desktopBoard!));
			const board = JSON.parse(fs.readFileSync(boardFile(side, copy), "utf-8")) as { chatId: string; strokes: string[] };
			assert.deepEqual([board.chatId, board.strokes], [copy, [phoneBoard]], "the copy has its own board");
		}
		assert.ok(desktop.device.status().notes.some((note) => note.kind === "kept-both"));
	});

	scenario("a wrong device clock decides nothing", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		createChat(phone, "chat_a", "Clock", w.token("base"));
		await w.settle();
		const [phoneEdit, desktopEdit] = [w.token("pe"), w.token("de")];
		say(desktop, "chat_a", desktopEdit);
		// The phone's clock is ten years ahead.
		const chat = readChat(phone, "chat_a");
		chat.messages.push({ id: "future", role: "user", content: phoneEdit });
		chat.updatedAt = "2036-01-01T00:00:00.000Z";
		writeJson(chatFile(phone, "chat_a"), chat);
		assert.equal((await phone.device.sync()).ok, true);
		await w.settle();
		for (const side of [w.hubSide, phone, desktop]) {
			assert.equal(chatIds(side).length, 2);
			assert.equal(has(side, "chat_a", desktopEdit), true, "receive order decides, not the timestamp");
		}
	});

	scenario("two devices pushing at the same time lose neither's changes", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		createChat(phone, "chat_shared", "Shared", w.token("base"));
		await w.settle();
		const [p1, d1, ps, ds] = ["p1", "d1", "ps", "ds"].map((kind) => w.token(kind));
		createChat(phone, "chat_p", "Phone only", p1!);
		createChat(desktop, "chat_d", "Desktop only", d1!);
		say(phone, "chat_shared", ps!);
		say(desktop, "chat_shared", ds!);
		append(phone, "nodes", node("np", w.token("pn"), "chat_p"));
		append(desktop, "nodes", node("nd", w.token("dn"), "chat_d"));
		setSettings(phone, (record) => { record.appearance = { theme: "paper" }; });
		setSettings(desktop, (record) => { record.graph = { enabled: false }; });

		await Promise.all([phone.device.sync(), desktop.device.sync()]);
		await w.settle();

		for (const side of [w.hubSide, phone, desktop]) {
			assert.equal(has(side, "chat_p", p1!), true);
			assert.equal(has(side, "chat_d", d1!), true);
			assert.equal(chatIds(side).length, 4, "the shared session was kept twice");
			assert.equal(ledgerNames(side, "nodes").length, 2);
			assert.deepEqual([settings(side).appearance, settings(side).graph], [{ theme: "paper" }, { enabled: false }]);
		}
		assert.deepEqual(tree(path.join(phone.data, "chats")), tree(path.join(desktop.data, "chats")));
		assert.deepEqual(fs.readFileSync(ledger(phone, "nodes")), fs.readFileSync(ledger(desktop, "nodes")), "one ledger order everywhere");
	});

	scenario("a push based on a stale view is rejected and merged again", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		createChat(phone, "chat_a", "Race", w.token("base"));
		await w.settle();
		const [phoneEdit, desktopEdit] = [w.token("pe"), w.token("de")];
		say(phone, "chat_a", phoneEdit);
		say(desktop, "chat_a", desktopEdit);
		// The desktop syncs completely between the phone's manifest and the phone's first commit.
		let raced = false;
		phone.fault = (_index, url) => {
			if (raced || !url.endsWith("/commit")) return;
			raced = true;
			phone.fault = null;
			throw Object.assign(new Error("race"), { race: true });
		};
		const original = phone.env.fetch;
		phone.env.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			try { return await original(input, init); } catch (error) {
				if (!(error as { race?: boolean }).race) throw error;
				assert.equal((await desktop.device.sync()).ok, true);
				return original(input, init);
			}
		}) as typeof fetch;
		assert.equal((await phone.device.sync()).ok, true);
		assert.equal(raced, true);
		await w.settle();
		for (const side of [w.hubSide, phone, desktop]) {
			assert.equal(chatIds(side).length, 2);
			assert.equal(has(side, "chat_a", phoneEdit), true, "the phone's push arrived last");
			assert.equal(readChat(side, chatIds(side).find((id) => id !== "chat_a")!).title, "Race (from desktop)");
		}
	});
});

describe("sync: deletions and recovery", () => {
	scenario("a deletion reaches every device and the hub keeps the item for 30 days", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		const tablet = await w.linked("tablet");
		const [kept, gone, board, away] = [w.token("kept"), w.token("gone"), w.token("board"), w.token("away")];
		createChat(phone, "chat_keep", "Keep", kept);
		createChat(phone, "chat_gone", "Gone", gone);
		writeBoard(phone, "chat_gone", board);
		await w.settle();

		// The tablet is offline while the deletion happens, and has work of its own.
		deleteChat(desktop, "chat_gone");
		w.deleted(gone, board);
		createChat(tablet, "chat_away", "Away", away);
		await w.settle(phone, desktop);
		assert.deepEqual(chatIds(tablet), ["chat_away", "chat_gone", "chat_keep"]);
		await w.settle();

		for (const side of [w.hubSide, phone, desktop, tablet]) assert.deepEqual(chatIds(side), ["chat_away", "chat_keep"], `${side.name}`);
		assert.equal(fs.existsSync(boardFile(tablet, "chat_gone")), false);
		assert.equal(fs.existsSync(boardFile(phone, "chat_gone")), false);
		const entries = w.hub.recovery();
		assert.deepEqual(entries.map((entry) => [entry.kind, entry.title, entry.reason, entry.by]), [["session", "Gone", "deleted", "desktop"]]);
		assert.equal(Date.parse(entries[0]!.expiresAt) - Date.parse(entries[0]!.at), 30 * 24 * 60 * 60 * 1000);

		// After 30 days the copy is purged; the deletion marker stays, so nothing comes back.
		w.clock += 31 * 24 * 60 * 60 * 1000;
		await w.settle();
		assert.deepEqual(w.hub.recovery(), []);
		for (const side of [w.hubSide, phone, desktop, tablet]) assert.deepEqual(chatIds(side), ["chat_away", "chat_keep"]);
		w.tokens.delete(gone); // purged on schedule after the retention period
		w.tokens.delete(board);
	});

	scenario("delete on one device, edit on another afterwards: the edited version is kept", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		const base = w.token("base");
		createChat(phone, "chat_a", "Edited later", base);
		await w.settle();

		deleteChat(phone, "chat_a");
		assert.equal((await phone.device.sync()).ok, true); // the deletion is on the hub
		const edit = w.token("edit");
		say(desktop, "chat_a", edit); // the desktop had not synced yet
		await w.settle();

		for (const side of [w.hubSide, phone, desktop]) assert.equal(has(side, "chat_a", edit), true, `${side.name} keeps the edited version`);
	});

	scenario("edit reaches the hub first, then a stale device deletes: the edited version is kept", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		const base = w.token("base");
		createChat(phone, "chat_a", "Edited first", base);
		await w.settle();

		const edit = w.token("edit");
		say(desktop, "chat_a", edit);
		assert.equal((await desktop.device.sync()).ok, true);
		deleteChat(phone, "chat_a"); // the phone still has the old version
		await w.settle();

		for (const side of [w.hubSide, phone, desktop]) assert.equal(has(side, "chat_a", edit), true, `${side.name}`);
		assert.ok(w.hub.recovery().some((entry) => entry.kind === "session" && entry.by === "phone"), "what the phone deleted is still kept in recovery");
	});

	scenario("a session deleted on the hub itself is recoverable and restore brings it back everywhere", async (w) => {
		const phone = await w.linked("phone");
		const [message, board] = [w.token("m"), w.token("board")];
		createChat(phone, "chat_a", "Restorable", message);
		writeBoard(phone, "chat_a", board);
		await w.settle();

		deleteChat(w.hubSide, "chat_a"); // deleted in the browser
		await w.settle();
		assert.deepEqual(chatIds(phone), []);
		const entry = w.hub.recovery().find((candidate) => candidate.kind === "session")!;
		assert.deepEqual([entry.title, entry.by], ["Restorable", "Web"]);

		assert.deepEqual(w.hub.restore(entry.id), { ok: true });
		await w.settle();
		for (const side of [w.hubSide, phone]) {
			assert.equal(has(side, "chat_a", message), true);
			assert.ok(fs.readFileSync(boardFile(side, "chat_a"), "utf-8").includes(board));
		}
		assert.deepEqual(w.hub.recovery(), []);
	});

	scenario("a device notices the hub going back to a state it has seen (its own deletion restored)", async (w) => {
		const phone = await w.linked("phone");
		const message = w.token("m");
		createChat(phone, "chat_a", "Back again", message);
		await w.settle();
		assert.equal(await phone.device.hubChanged(), false);

		// One sync only, as the scheduler runs it: the manifest it starts from still lists the session.
		deleteChat(phone, "chat_a");
		assert.deepEqual(await phone.device.sync(), { ok: true });
		assert.equal(await phone.device.hubChanged(), false);
		assert.deepEqual(w.hub.restore(w.hub.recovery()[0]!.id), { ok: true });

		// The hub now looks exactly as it did before the deletion; the poll must still see a change.
		assert.equal(await phone.device.hubChanged(), true);
		await w.settle();
		assert.equal(has(phone, "chat_a", message), true);
	});

	scenario("themes and prompt overrides: delete everywhere, newest wins with the other kept in recovery", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		const [theme, prompt] = [w.token("theme"), w.token("prompt")];
		writeJson(path.join(phone.data, "themes", "ink.json"), { name: theme, mode: "dark", colors: {} });
		fs.mkdirSync(path.join(phone.data, "prompts", "teacher"), { recursive: true });
		fs.writeFileSync(path.join(phone.data, "prompts", "teacher", "10-style.md"), prompt);
		await w.settle();
		assert.ok(fs.readFileSync(path.join(desktop.data, "prompts", "teacher", "10-style.md"), "utf-8").includes(prompt));

		const [phonePrompt, desktopPrompt] = [w.token("pp"), w.token("dp")];
		fs.writeFileSync(path.join(phone.data, "prompts", "teacher", "10-style.md"), phonePrompt);
		fs.writeFileSync(path.join(desktop.data, "prompts", "teacher", "10-style.md"), desktopPrompt);
		w.replaced(prompt); // both devices rewrote the file
		w.deleted(phonePrompt); // the loser of the conflict must be in recovery
		const themeFile = path.join(desktop.data, "themes", "ink.json");
		desktop.keep(themeFile);
		fs.rmSync(themeFile);
		w.deleted(theme);
		assert.equal((await phone.device.sync()).ok, true);
		await w.settle();

		for (const side of [w.hubSide, phone, desktop]) {
			assert.equal(fs.readFileSync(path.join(side.data, "prompts", "teacher", "10-style.md"), "utf-8"), desktopPrompt, "the version received last wins");
			assert.equal(fs.existsSync(path.join(side.data, "themes", "ink.json")), false);
		}
		const kinds = w.hub.recovery().map((entry) => `${entry.kind}:${entry.reason}`).sort();
		assert.deepEqual(kinds, ["prompt:overwritten", "theme:deleted"]);

		assert.deepEqual(w.hub.restore(w.hub.recovery().find((entry) => entry.kind === "theme")!.id), { ok: true });
		w.tokens.set(theme, false);
		await w.settle();
		assert.equal(fs.existsSync(path.join(phone.data, "themes", "ink.json")), true);
	});
});

describe("sync: knowledge graph", () => {
	scenario("concurrent ledger appends are unioned in one order", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		append(phone, "nodes", node("n0", w.token("n0"), "c0"));
		await w.settle();
		for (const name of ["nodes", "chains", "sessions", "coverage"]) {
			append(phone, name, node(`p-${name}`, w.token(`p${name}`), "c1"));
			append(desktop, name, node(`d-${name}`, w.token(`d${name}`), "c2"));
		}
		// The same id asserted on both devices: every device must agree which line is first.
		append(phone, "nodes", node("same", w.token("samep"), "c1"));
		append(desktop, "nodes", node("same", w.token("samed"), "c2"));
		await w.settle();
		for (const name of ["nodes", "chains", "sessions", "coverage"]) {
			const bytes = fs.readFileSync(ledger(w.hubSide, name));
			assert.deepEqual(fs.readFileSync(ledger(phone, name)), bytes);
			assert.deepEqual(fs.readFileSync(ledger(desktop, name)), bytes);
		}
		assert.equal(ledgerNames(phone, "nodes").length, 5);
		assert.equal(ledgerNames(phone, "nodes")[0], [...w.tokens.keys()][0], "existing lines keep their place");
	});

	scenario("a graph deletion is not undone by another device's append, and the append survives", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		const [keep, drop, strip] = [w.token("keep"), w.token("drop"), w.token("strip")];
		append(phone, "nodes", node("n-strip", strip, "chat_x"));
		append(phone, "nodes", node("n-keep", keep, "chat_y"));
		append(phone, "nodes", node("n-drop", drop, "chat_x"));
		await w.settle();

		// The phone deletes chat_x's traces: one node dies, one keeps its identity with provenance stripped (a rewritten line).
		const file = ledger(phone, "nodes");
		const lines = ledgerLines(fs.readFileSync(file, "utf-8")).map((line) => JSON.parse(line) as Record<string, unknown>);
		phone.keep(file);
		fs.writeFileSync(file, lines.filter((line) => line.id !== "n-drop").map((line) => JSON.stringify(line.id === "n-strip" ? { ...line, provenance: [] } : line)).join("\n") + "\n");
		w.deleted(drop);
		// Meanwhile the desktop appends: a new node and a link line for the stripped node.
		const [added, link] = [w.token("added"), w.token("link")];
		append(desktop, "nodes", node("n-new", added, "chat_z"));
		append(desktop, "nodes", node("n-strip", link, "chat_z"));
		await w.settle();

		for (const side of [w.hubSide, phone, desktop]) {
			assert.deepEqual(ledgerNames(side, "nodes"), [strip, keep, added, link], `${side.name}`);
			const first = JSON.parse(ledgerLines(fs.readFileSync(ledger(side, "nodes"), "utf-8"))[0]!) as { provenance: unknown[] };
			assert.deepEqual(first.provenance, [], "the rewritten line replaced the original at its place");
		}
		const entry = w.hub.recovery().find((candidate) => candidate.kind === "graph-lines")!;
		assert.equal(entry.key, "graph/nodes.jsonl");

		// Restore puts the deleted entries back on every device.
		assert.deepEqual(w.hub.restore(entry.id), { ok: true });
		w.tokens.set(drop, false);
		await w.settle();
		for (const side of [w.hubSide, phone, desktop]) assert.ok(ledgerNames(side, "nodes").includes(drop), `${side.name}`);
	});

	scenario("sources and layout merge per key; a deleted source is recoverable", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		const [a, b, c] = [w.token("srca"), w.token("srcb"), w.token("srcc")];
		const sources = (side: Side) => path.join(side.data, "graph", "sources.json");
		const positions = (side: Side) => path.join(side.data, "graph", "positions.json");
		writeJson(sources(phone), { src_a: { id: "src_a", filePath: `/notes/${a}.md`, importedAt: "2026-12-01" } });
		writeJson(positions(phone), { positions: { n1: { x: 1, y: 1 }, n2: { x: 2, y: 2 } }, updatedAt: "2026-12-01T00:00:00.000Z" });
		await w.settle();

		const map = (side: Side) => JSON.parse(fs.readFileSync(sources(side), "utf-8")) as Record<string, unknown>;
		writeJson(sources(phone), { ...map(phone), src_b: { id: "src_b", filePath: `/notes/${b}.md`, importedAt: "2026-12-02" } });
		writeJson(sources(desktop), { ...map(desktop), src_c: { id: "src_c", filePath: `/notes/${c}.md`, importedAt: "2026-12-03" } });
		writeJson(positions(phone), { positions: { n1: { x: 10, y: 10 }, n2: { x: 2, y: 2 } }, updatedAt: "2026-12-02T00:00:00.000Z" });
		writeJson(positions(desktop), { positions: { n1: { x: 1, y: 1 }, n2: { x: 20, y: 20 }, n3: { x: 3, y: 3 } }, updatedAt: "2026-12-03T00:00:00.000Z" });
		await w.settle();
		for (const side of [w.hubSide, phone, desktop]) {
			assert.deepEqual(Object.keys(map(side)).sort(), ["src_a", "src_b", "src_c"]);
			assert.deepEqual((JSON.parse(fs.readFileSync(positions(side), "utf-8")) as { positions: unknown }).positions, { n1: { x: 10, y: 10 }, n2: { x: 20, y: 20 }, n3: { x: 3, y: 3 } });
		}

		// store/graph.ts deleteSources on the desktop.
		desktop.keep(sources(desktop));
		const rest = map(desktop);
		delete rest.src_a;
		writeJson(sources(desktop), rest);
		w.deleted(a);
		await w.settle();
		for (const side of [w.hubSide, phone, desktop]) assert.deepEqual(Object.keys(map(side)).sort(), ["src_b", "src_c"]);
		const entry = w.hub.recovery().find((candidate) => candidate.kind === "source")!;
		assert.equal(entry.key, "src_a");
		assert.deepEqual(w.hub.restore(entry.id), { ok: true });
		w.tokens.set(a, false);
		await w.settle();
		assert.deepEqual(Object.keys(map(phone)).sort(), ["src_a", "src_b", "src_c"]);
	});
});

describe("sync: preferences", () => {
	scenario("settings merge per key; device-local keys never move", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		const local = {
			general: { autoUpdate: false },
			models: { strong: { model: { provider: "p", id: w.token("model") } } },
			agent: { fileAccess: { restricted: true, folders: ["/home/me/notes"] }, tools: { search: false } },
		};
		setSettings(phone, (record) => { Object.assign(record, structuredClone(local), { appearance: { proseFontSize: 18 } }); });
		setSettings(desktop, (record) => { record.general = { autoUpdate: true }; record.graph = { enabled: false }; });
		await w.settle();

		assert.deepEqual(settings(desktop).appearance, { proseFontSize: 18 });
		assert.deepEqual(settings(desktop).agent, { tools: { search: false } }, "the tool switch syncs, file access does not");
		assert.deepEqual(settings(desktop).general, { autoUpdate: true });
		assert.equal("models" in settings(desktop), false);
		assert.deepEqual(settings(phone).general, local.general);
		assert.deepEqual(settings(phone).models, local.models);
		assert.deepEqual(settings(phone).agent, local.agent);
		assert.deepEqual(settings(phone).graph, { enabled: false });
		assert.equal("models" in settings(w.hubSide), false);
		assert.equal("general" in settings(w.hubSide), false);

		// Different keys changed on each device merge; the same key changed on both: the later one wins, the other is kept in recovery.
		setSettings(phone, (record) => { record.appearance = { ...record.appearance, proseFontSize: 20, codeLigatures: true }; });
		setSettings(desktop, (record) => { record.appearance = { ...record.appearance, proseFontSize: 14, sessionNameSerif: false }; });
		assert.equal((await phone.device.sync()).ok, true);
		await w.settle();
		for (const side of [w.hubSide, phone, desktop]) {
			assert.deepEqual(settings(side).appearance, { proseFontSize: 14, codeLigatures: true, sessionNameSerif: false }, `${side.name}`);
		}
		assert.deepEqual(settings(phone).models, local.models);
		const entry = w.hub.recovery().find((candidate) => candidate.kind === "doc" && candidate.key === "settings")!;
		assert.equal(entry.reason, "overwritten");
		assert.deepEqual(w.hub.restore(entry.id), { ok: true });
		await w.settle();
		assert.equal((settings(desktop).appearance as { proseFontSize: number }).proseFontSize, 20, "the overwritten value can be restored");
	});
});

describe("sync: attached files", () => {
	scenario("an attached file reaches the other device and resolves at its original path", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		const [content, folderContent] = [w.token("file"), w.token("infolder")];
		const file = path.join(phone.attachments, "notes.md");
		fs.writeFileSync(file, content);
		fs.mkdirSync(path.join(phone.attachments, "Course", "week1"), { recursive: true });
		fs.writeFileSync(path.join(phone.attachments, "Course", "week1", "a.md"), folderContent);
		const big = path.join(phone.attachments, "big.bin");
		fs.writeFileSync(big, Buffer.alloc(80 * 1024, 1));
		const outside = path.join(phone.dir, "private.txt"); // not readable under the device's file-access rule
		fs.writeFileSync(outside, "private");
		createChat(phone, "chat_a", "With files", `see \`${file}\` and \`${path.join(phone.attachments, "Course")}/\` and \`${big}\` and \`${outside}\``);
		const before = fs.readFileSync(chatFile(phone, "chat_a"));
		await w.settle();

		assert.deepEqual(fs.readFileSync(chatFile(desktop, "chat_a")), before, "the message is byte-identical on the other device: paths are never rewritten");
		for (const side of [w.hubSide, desktop]) {
			const replica = side === w.hubSide ? w.hub.replica : desktop.device.replica;
			const mapped = replica.aliasFor(file);
			assert.ok(mapped?.startsWith(path.join(side.attachments, "Synced")), `${side.name}: ${mapped}`);
			assert.equal(fs.readFileSync(mapped!, "utf-8"), content);
			assert.equal(fs.readFileSync(path.join(replica.aliasFor(`${path.join(phone.attachments, "Course")}/`)!, "week1", "a.md"), "utf-8"), folderContent);
			assert.equal(replica.aliasFor(big), null);
			assert.equal(replica.aliasFor(outside), null, "a file the tutor could not read was never uploaded");
		}
		assert.equal(phone.device.replica.aliasFor(file), null, "the origin device keeps using its own file");
		assert.deepEqual(phone.device.status().notes.map((note) => note.kind), ["too-large"]);
		assert.match(phone.device.status().notes[0]!.text, /not synced: too large/);

		// A file uploaded in the browser on the hub travels to the devices too.
		const hubContent = w.token("hubfile");
		const hubFile = path.join(w.hubSide.attachments, "upload.md");
		fs.writeFileSync(hubFile, hubContent);
		createChat(w.hubSide, "chat_b", "Hub upload", `read \`${hubFile}\``);
		await w.settle();
		assert.equal(fs.readFileSync(phone.device.replica.aliasFor(hubFile)!, "utf-8"), hubContent);
		assert.equal(fs.readFileSync(desktop.device.replica.aliasFor(hubFile)!, "utf-8"), hubContent);
	});
});

describe("sync: robustness", () => {
	/** A sync that exercises every kind of step. */
	async function busyWorld(w: World): Promise<{ phone: DeviceSide; desktop: DeviceSide }> {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		createChat(phone, "chat_edit", "Edit", w.token("m"));
		createChat(phone, "chat_conflict", "Conflict", w.token("m"));
		const firstBoard = w.token("b");
		writeBoard(phone, "chat_conflict", firstBoard);
		const goneMessage = w.token("gone");
		createChat(phone, "chat_delete", "Delete", goneMessage);
		const dropped = w.token("dropnode");
		append(phone, "nodes", node("n1", w.token("n"), "chat_edit"));
		append(phone, "nodes", node("n2", dropped, "chat_delete"));
		setSettings(phone, (record) => { record.appearance = { proseFontSize: 16 }; });
		await w.settle();

		say(desktop, "chat_conflict", w.token("dc"));
		say(desktop, "chat_edit", w.token("de"));
		createChat(desktop, "chat_remote_new", "Remote new", w.token("rn"));
		append(desktop, "nodes", node("n3", w.token("dn"), "chat_remote_new"));
		setSettings(desktop, (record) => { record.graph = { enabled: false }; });
		assert.equal((await desktop.device.sync()).ok, true);

		say(phone, "chat_conflict", w.token("pc"));
		writeBoard(phone, "chat_conflict", w.token("pb"));
		w.replaced(firstBoard); // redrawn on the phone
		createChat(phone, "chat_local_new", "Local new", w.token("ln"));
		deleteChat(phone, "chat_delete");
		rewriteLedger(phone, "nodes", (record) => record.id !== "n2");
		w.deleted(goneMessage, dropped);
		append(phone, "nodes", node("n4", w.token("pn"), "chat_local_new"));
		setSettings(phone, (record) => { record.appearance = { proseFontSize: 20 }; });
		const attached = path.join(phone.attachments, "a.md");
		fs.writeFileSync(attached, w.token("att"));
		say(phone, "chat_local_new", `\`${attached}\``);
		return { phone, desktop };
	}

	it("a sync interrupted at any request, before or after the hub handled it, ends the same when retried", async () => {
		const clean = new World();
		const reference = await busyWorld(clean);
		const start = reference.phone.requests;
		assert.equal((await reference.phone.device.sync()).ok, true);
		const total = reference.phone.requests - start;
		await clean.settle();
		clean.check();
		const expected = { hub: portableTree(path.join(clean.hubSide.data, "chats"), clean), graph: tree(path.join(clean.hubSide.data, "graph")), boards: tree(path.join(clean.hubSide.data, "boards")), settings: settings(clean.hubSide) };
		assert.ok(total > 20, `the reference sync makes ${total} requests`);

		for (const mode of ["before", "after"] as const) {
			for (let cut = 0; cut < total; cut++) {
				const w = new World();
				const { phone } = await busyWorld(w);
				const first = phone.requests;
				phone.fault = (index) => {
					if (index !== first + cut) return;
					if (mode === "before") throw new TypeError("connection lost");
					return "after";
				};
				const result = await phone.device.sync();
				assert.equal(result.ok, false, `cut ${cut} (${mode})`);
				assert.equal(phone.device.status().phase, "offline");
				w.check(); // nothing is lost at the moment of the interruption
				phone.fault = null;
				await w.settle();
				w.check();
				const label = `after a cut at request ${cut} (${mode})`;
				assert.deepEqual(portableTree(path.join(w.hubSide.data, "chats"), w), expected.hub, label);
				assert.deepEqual(tree(path.join(w.hubSide.data, "graph")), expected.graph, label);
				assert.deepEqual(tree(path.join(w.hubSide.data, "boards")), expected.boards, label);
				assert.deepEqual(settings(w.hubSide), expected.settings, label);
				for (const side of w.devices) assert.deepEqual(portableTree(path.join(side.data, "chats"), w), expected.hub, `${side.name} ${label}`);
			}
		}
	});

	scenario("a large session uploads in chunks and resumes a partial upload", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		const token = w.token("big");
		// Incompressible content larger than two chunks.
		const blob = Array.from({ length: 150_000 }, (_, i) => sha256(`${i}`)).join("");
		createChat(phone, "chat_big", "Big", token, blob);
		assert.ok(fs.statSync(chatFile(phone, "chat_big")).size > 9 * 1024 * 1024);
		let puts = 0;
		phone.fault = (_index, url) => {
			if (!url.includes("/upload/") || !url.includes("offset=")) return;
			if (++puts === 2) return "after";
		};
		assert.equal((await phone.device.sync()).ok, false);
		phone.fault = null;
		const from = phone.requests;
		const offsets: string[] = [];
		phone.fault = (_index, url) => { if (url.includes("offset=")) offsets.push(new URL(url).searchParams.get("offset")!); };
		await w.settle();
		assert.ok(phone.requests > from);
		assert.notEqual(offsets[0], "0", "the upload resumed where it stopped");
		assert.deepEqual(fs.readFileSync(chatFile(desktop, "chat_big")), fs.readFileSync(chatFile(phone, "chat_big")));
	});

	scenario("a session with a turn in progress is neither uploaded nor overwritten", async (w) => {
		const phone = await w.linked("phone");
		const desktop = await w.linked("desktop");
		const base = w.token("base");
		createChat(phone, "chat_a", "Turn", base);
		await w.settle();

		// A turn runs on the phone: the record on disk is mid-turn.
		phone.busy.add("chat_a");
		const midTurn = w.token("midturn");
		say(phone, "chat_a", midTurn);
		assert.equal((await phone.device.sync()).ok, true);
		assert.equal(has(w.hubSide, "chat_a", midTurn), false, "not uploaded mid-turn");
		assert.equal(phone.device.deferred, 1);

		// Meanwhile nothing from elsewhere may replace it either.
		const elsewhere = w.token("elsewhere");
		createChat(desktop, "chat_b", "Other", elsewhere);
		assert.equal((await desktop.device.sync()).ok, true);
		assert.equal((await phone.device.sync()).ok, true);
		assert.equal(has(phone, "chat_b", elsewhere), true, "other sessions keep syncing");
		assert.equal(has(phone, "chat_a", midTurn), true);

		// A turn running on the hub blocks pushes to that session and pulls of it.
		w.hubSide.busy.add("chat_b");
		const whileHubBusy = w.token("hubbusy");
		say(phone, "chat_b", whileHubBusy);
		assert.equal((await phone.device.sync()).ok, true);
		assert.equal(has(w.hubSide, "chat_b", whileHubBusy), false);
		w.hubSide.busy.delete("chat_b");

		phone.busy.delete("chat_a"); // the turn finished
		await w.settle();
		for (const side of [w.hubSide, desktop]) {
			assert.equal(has(side, "chat_a", midTurn), true);
			assert.equal(has(side, "chat_b", whileHubBusy), true);
		}
	});

	scenario("a revoked device can no longer read or write, and loses nothing locally", async (w) => {
		const phone = await w.linked("phone");
		const first = w.token("first");
		createChat(phone, "chat_a", "Before", first);
		await w.settle();
		assert.deepEqual(w.hub.devices().map((device) => [device.name, typeof device.lastSyncAt]), [["phone", "string"]]);
		const hubState = fs.readFileSync(path.join(w.hubSide.data, "sync", "hub.json"), "utf-8");
		const token = (JSON.parse(fs.readFileSync(path.join(phone.dir, "sync-device.json"), "utf-8")) as { token: string }).token;
		assert.equal(hubState.includes(token.split(".")[1]!), false, "the hub stores only a hash of the token");
		assert.equal(fs.statSync(path.join(phone.dir, "sync-device.json")).mode & 0o777, 0o600);
		assert.equal(JSON.stringify(tree(phone.data)).includes("sync-device"), false, "the token is not in the data folder");

		assert.equal(w.hub.revoke(w.hub.devices()[0]!.id), true);
		const offline = w.token("offline");
		createChat(phone, "chat_b", "After", offline);
		const before = tree(path.join(w.hubSide.data, "chats"));
		assert.equal((await phone.device.sync()).ok, false);
		assert.equal(phone.device.status().phase, "error");
		assert.match(phone.device.status().error!, /access was removed/);
		assert.deepEqual(tree(path.join(w.hubSide.data, "chats")), before);
		assert.equal(has(phone, "chat_b", offline), true);
		assert.deepEqual(w.hub.devices(), []);

		// Linking again merges like a first link.
		await phone.device.unlink();
		assert.deepEqual(await phone.device.linkTo(HUB_URL, PASSWORD, "phone again"), { ok: true });
		await w.settle();
		assert.equal(has(w.hubSide, "chat_b", offline), true);
		assert.deepEqual(chatIds(w.hubSide), ["chat_a", "chat_b"]);
	});

	scenario("linking needs the password, https, and is throttled", async (w) => {
		const phone = w.device("phone");
		createChat(phone, "chat_a", "Mine", w.token("m"));
		assert.deepEqual(await phone.device.linkTo("http://example.com", PASSWORD, "p"), { ok: false, error: "The server address must start with https://." });
		for (let i = 0; i < 5; i++) {
			assert.deepEqual(await phone.device.linkTo(HUB_URL, "wrong", "p"), { ok: false, error: "The password is not correct." });
		}
		assert.deepEqual(await phone.device.linkTo(HUB_URL, PASSWORD, "p"), { ok: false, error: "Too many failed attempts. Try again in a few minutes." });
		assert.equal(phone.device.linked, false);
		assert.deepEqual(phone.device.status().snapshots, [], "a failed link leaves no snapshot behind");
		assert.equal(fs.existsSync(path.join(phone.dir, "sync-device.json")), false);
		w.clock += 11 * 60 * 1000;
		assert.deepEqual(await phone.device.linkTo(HUB_URL, PASSWORD, "p"), { ok: true });
		const unauthenticated = await handleHubRequest(w.hub, new Request(`${HUB_URL}/api/sync/manifest`), ["manifest"]);
		assert.equal(unauthenticated.status, 401);
	});
});

describe("sync: update safety and snapshots", () => {
	scenario("an existing data folder is byte-identical after startup without linking", async (w) => {
		const phone = w.device("phone");
		createChat(phone, "chat_a", "Old", w.token("m"));
		writeBoard(phone, "chat_a", w.token("b"));
		append(phone, "nodes", node("n1", w.token("n"), "chat_a"));
		setSettings(phone, (record) => { record.general = { autoUpdate: false }; record.appearance = { theme: "paper" }; });
		writeJson(path.join(phone.data, "themes", "ink.json"), { name: w.token("theme"), mode: "dark", colors: {} });
		const before = tree(phone.dir);

		// What the app does at startup and while running unlinked: status, a sync attempt, a deletion elsewhere in the app.
		assert.equal(phone.device.status().phase, "unlinked");
		assert.equal((await phone.device.sync()).ok, false);
		assert.equal(await phone.device.hubChanged(), false);
		phone.device.keepBeforeDelete(chatFile(phone, "chat_a"));
		assert.deepEqual(tree(phone.dir), before, "nothing was added, changed or removed");

		// The same holds for a hosted server that no device has linked to.
		createChat(w.hubSide, "chat_h", "Hub old", w.token("hm"));
		const hubBefore = tree(w.hubSide.dir);
		assert.deepEqual([w.hub.devices(), w.hub.recovery()], [[], []]);
		assert.equal((await handleHubRequest(w.hub, new Request(`${HUB_URL}/api/sync/manifest`), ["manifest"])).status, 401);
		assert.deepEqual(tree(w.hubSide.dir), hubBefore);
	});

	scenario("linking snapshots first, never rewrites an unchanged session, and refuses without disk space", async (w) => {
		const phone = w.device("phone");
		const message = w.token("m");
		createChat(phone, "chat_a", "Old", message);
		setSettings(phone, (record) => { record.general = { autoUpdate: false }; });
		const dataBefore = tree(phone.data);

		phone.free = 1024;
		const refused = await phone.device.linkTo(HUB_URL, PASSWORD, "phone");
		assert.equal(refused.ok, false);
		assert.match((refused as { error: string }).error, /Not enough free space/);
		assert.equal(phone.device.linked, false);
		assert.deepEqual(tree(phone.dir), { ...Object.fromEntries(Object.entries(dataBefore).map(([file, hash]) => [path.join("data", file), hash])) }, "a refused link changes nothing");
		assert.equal(phone.requests, 0, "nothing was sent");

		phone.free = Number.MAX_SAFE_INTEGER;
		assert.deepEqual(await phone.device.linkTo(HUB_URL, PASSWORD, "phone"), { ok: true });
		const [snapshot] = phone.device.status().snapshots;
		assert.equal(snapshot!.reason, "before-first-sync");
		assert.deepEqual(tree(path.join(phone.data, "sync", "snapshots", snapshot!.id, "data")), dataBefore, "the snapshot is the data as it was before the first sync");
		const inode = fs.statSync(chatFile(phone, "chat_a")).ino;
		await w.settle();
		assert.equal(fs.statSync(chatFile(phone, "chat_a")).ino, inode, "a session that did not change is not rewritten");
		assert.deepEqual(Object.fromEntries(Object.entries(tree(phone.data)).filter(([file]) => !file.startsWith("sync" + path.sep))), dataBefore, "existing files are untouched; sync only added its own folder");
	});

	scenario("a snapshot restores the data as it was and can be deleted", async (w) => {
		const phone = w.device("phone");
		const [mine, theirs, later] = [w.token("mine"), w.token("theirs"), w.token("later")];
		createChat(phone, "chat_a", "Mine", mine);
		createChat(w.hubSide, "chat_h", "Theirs", theirs);
		const before = tree(path.join(phone.data, "chats"));
		assert.deepEqual(await phone.device.linkTo(HUB_URL, PASSWORD, "phone"), { ok: true });
		await w.settle();
		say(phone, "chat_a", later);
		await w.settle();
		assert.equal(chatIds(phone).length, 2);

		const first = phone.device.status().snapshots.find((snapshot) => snapshot.reason === "before-first-sync")!;
		phone.busy.add("chat_a");
		assert.equal((await phone.device.restoreSnapshot(first.id)).ok, false, "not while a turn is running");
		phone.busy.delete("chat_a");
		assert.deepEqual(await phone.device.restoreSnapshot(first.id), { ok: true });
		assert.deepEqual(tree(path.join(phone.data, "chats")), before, "back to the data before linking");
		assert.equal(phone.device.linked, false, "restoring unlinks, so old data is never pushed over newer data");
		assert.deepEqual(phone.device.status().snapshots.map((snapshot) => snapshot.reason).sort(), ["before-first-sync", "before-restore"]);
		assert.equal(has(w.hubSide, "chat_a", later), true, "the hub keeps everything");
		// The state just before the restore is itself restorable.
		const safety = phone.device.status().snapshots.find((snapshot) => snapshot.reason === "before-restore")!;
		assert.ok(fs.readFileSync(path.join(phone.data, "sync", "snapshots", safety.id, "data", "chats", "chat_a.json"), "utf-8").includes(later));

		assert.equal(phone.device.deleteSnapshot(first.id), true);
		assert.equal(phone.device.status().snapshots.length, 1);

		// Linking again merges: the restored older session and the hub's newer one are both kept.
		assert.deepEqual(await phone.device.linkTo(HUB_URL, PASSWORD, "phone"), { ok: true });
		await w.settle();
		assert.equal(chatIds(phone).some((id) => has(phone, id, later)), true);
		assert.equal(has(phone, "chat_h", theirs), true);
	});
});
