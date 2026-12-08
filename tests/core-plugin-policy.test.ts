/** Core plugin availability: defaults that yield to an explicit choice, and
 * packages a host never offers (Drawing Pad inside the Android app). */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import { createPluginHost, isPluginHostError, type PluginHostDependencies } from "../src/server/plugin-host.ts";
import { PluginFrontendManager, type PluginHost } from "../components/plugin-manager.ts";
import { CORE_PLUGINS_ENABLED_BY_DEFAULT, CORE_PLUGINS_UNAVAILABLE_ON_ANDROID, corePluginUnavailable } from "../src/core/core-plugin-policy.ts";
import { androidHostMode } from "../src/server/desktop-access.ts";
import type { PluginInfo } from "../src/core/plugins.ts";

function fixture(t: TestContext, policy: { defaultEnabled?: string[]; unavailable?: string[] }) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-core-policy-"));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const directory = path.join(root, "data", "plugins");
	const core = { directory: path.join(root, "app", "core-plugins"), dataDirectory: path.join(root, "data", "core-plugin-data"), ids: ["drawing-pad", "other"], ...policy };
	const deps: PluginHostDependencies = { directory, core, appVersion: "0.4.1", createServices() {
		return { agents: { dispose() {} }, workers: { dispose() {} } } as unknown as ReturnType<PluginHostDependencies["createServices"]>;
	} };
	const marker = path.join(root, "evaluated");
	for (const id of core.ids) {
		const code = path.join(core.directory, id);
		fs.mkdirSync(code, { recursive: true });
		fs.writeFileSync(path.join(code, "manifest.json"), JSON.stringify({ apiVersion: 1, id, name: id, version: "1.0.0", minAppVersion: "0.4.1", backend: "backend.cjs", main: "main.js" }));
		fs.writeFileSync(path.join(code, "backend.cjs"), `require("node:fs").appendFileSync(${JSON.stringify(marker)}, ${JSON.stringify(id + "\n")}); exports.activate = () => {};`);
		fs.writeFileSync(path.join(code, "main.js"), "export function activate() {}");
	}
	const state = (enabled: Record<string, boolean>) => {
		fs.mkdirSync(path.join(root, "data"), { recursive: true });
		fs.writeFileSync(path.join(root, "data", "plugins-state.json"), JSON.stringify({ version: 1, enabled, communityEnabled: false }));
	};
	const start = async () => { const host = createPluginHost(deps); t.after(() => host.dispose()); await host.initialize(); return host; };
	const evaluated = () => fs.existsSync(marker) ? fs.readFileSync(marker, "utf8").trim().split("\n") : [];
	return { root, state, start, evaluated, stateFile: path.join(root, "data", "plugins-state.json") };
}
const rows = (host: Awaited<ReturnType<ReturnType<typeof fixture>["start"]>>) => host.list().map(plugin => [plugin.id, plugin.enabled, plugin.status]);

test("the shipped policy turns Drawing Pad on by default and withholds it from Android", () => {
	assert.deepEqual(CORE_PLUGINS_ENABLED_BY_DEFAULT, ["drawing-pad"]);
	assert.deepEqual(CORE_PLUGINS_UNAVAILABLE_ON_ANDROID, ["drawing-pad"]);
	assert.equal(corePluginUnavailable("drawing-pad", { android: true }), true);
	assert.equal(corePluginUnavailable("drawing-pad", { android: false }), false);
	assert.equal(corePluginUnavailable("flashcards", { android: true }), false);
	assert.equal(androidHostMode({ LH_ANDROID_HOST: "1" }), true);
	assert.equal(androidHostMode({}), false);
});

test("a default-enabled Core plugin runs with no saved choice and writes none", async t => {
	const f = fixture(t, { defaultEnabled: ["drawing-pad"] });
	const host = await f.start();
	assert.deepEqual(rows(host), [["drawing-pad", true, "active"], ["other", false, "disabled"]]);
	assert.deepEqual(f.evaluated(), ["drawing-pad"]);
	assert.equal(fs.existsSync(f.stateFile), false, "a default is not recorded as the learner's choice");
});

test("an explicit saved choice wins over the default in both directions", async t => {
	const off = fixture(t, { defaultEnabled: ["drawing-pad"] });
	off.state({ "drawing-pad": false, other: true });
	assert.deepEqual(rows(await off.start()), [["drawing-pad", false, "disabled"], ["other", true, "active"]]);
	assert.deepEqual(off.evaluated(), ["other"]);

	const toggled = fixture(t, { defaultEnabled: ["drawing-pad"] });
	const host = await toggled.start();
	await host.setEnabled("drawing-pad", false);
	assert.equal(JSON.parse(fs.readFileSync(toggled.stateFile, "utf8")).enabled["drawing-pad"], false);
	await host.dispose();
	assert.deepEqual(rows(await toggled.start()), [["drawing-pad", false, "disabled"], ["other", false, "disabled"]]);
});

test("an unavailable Core plugin is not listed, loaded or enabled, even when saved as enabled", async t => {
	const f = fixture(t, { defaultEnabled: ["drawing-pad"], unavailable: ["drawing-pad"] });
	f.state({ "drawing-pad": true });
	const before = fs.readFileSync(f.stateFile, "utf8");
	const host = await f.start();
	assert.deepEqual(rows(host), [["other", false, "disabled"]]);
	assert.deepEqual(f.evaluated(), []);
	await assert.rejects(host.setEnabled("drawing-pad", true), error => isPluginHostError(error) && error.status === 404);
	await assert.rejects(host.call("drawing-pad", "anything"), error => isPluginHostError(error));
	await host.refresh();
	assert.deepEqual(rows(host), [["other", false, "disabled"]]);
	assert.deepEqual(f.evaluated(), []);
	assert.equal(fs.readFileSync(f.stateFile, "utf8"), before, "the saved choice is left as it was");
	// The ID stays reserved: a Community package cannot take its place.
	fs.mkdirSync(path.join(f.root, "data", "plugins", "drawing-pad", "dist"), { recursive: true });
	await host.refresh();
	assert.deepEqual(host.conflicts().map(conflict => conflict.id), ["drawing-pad"]);
});

test("the window drops packages its host marks unavailable before listing or importing them", async () => {
	const imports: string[] = [];
	const info = (id: string): PluginInfo => ({ id, origin: "core", enabled: true, status: "active", revision: "r1",
		manifest: { apiVersion: 1, id, name: id, version: "1.0.0", minAppVersion: "0.4.1", main: "main.js" } });
	const host = (android: boolean): PluginHost => ({
		fetch: async () => Response.json({ plugins: [], directory: "/fixture" }),
		importModule: async url => { imports.push(url); return { activate() {} }; },
		pathname: () => "/", navigate() {},
		unavailable: plugin => plugin.origin === "core" && corePluginUnavailable(plugin.id, { android }),
	});
	const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

	const android = new PluginFrontendManager(host(true));
	android.reconcile([info("drawing-pad"), info("other")]); await tick();
	assert.deepEqual(android.getSnapshot().plugins.map(plugin => plugin.info.id), ["other"]);
	assert.equal(imports.some(url => url.includes("drawing-pad")), false);
	android.dispose();

	imports.length = 0;
	const desktop = new PluginFrontendManager(host(false));
	desktop.reconcile([info("drawing-pad"), info("other")]); await tick();
	assert.deepEqual(desktop.getSnapshot().plugins.map(plugin => plugin.info.id), ["drawing-pad", "other"]);
	assert.equal(imports.some(url => url.includes("drawing-pad")), true);
	desktop.dispose();
});
