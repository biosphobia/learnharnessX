/** Session panes: the layout rule, and openSessionPanel against a mounted session body. */
import React, { act, useRef } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { createRoot } from "react-dom/client";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { SurfaceRegion, usePageSurfaceBoundary } from "../components/plugin-surfaces.tsx";
import { SESSION_PANEL_DEFAULT, SESSION_PANEL_MAX, SESSION_PANEL_MIN, SessionSplit, clampSessionPanelSize, sessionSplitLayout } from "../components/session-panel.tsx";
import { installModalDom } from "./modal-dom.ts";
import type { PluginSurfaceTarget, PluginUi } from "../src/core/plugin-ui.ts";

const bootstrap = parseHTML("<!doctype html><html><body></body></html>");
Object.defineProperty(bootstrap.document, "compatMode", { value: "CSS1Compat" });
const bootstrapGlobals = new Map(["window", "document"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
Object.assign(globalThis, { window: bootstrap.window, document: bootstrap.document });
const { createPluginUiStore, PluginUiHost } = await import("../components/plugin-ui-host.tsx");
for (const [key, descriptor] of bootstrapGlobals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }

test("wide bodies split side by side, tall ones stack, phone width uses a sheet", () => {
	assert.equal(sessionSplitLayout({ width: 1180, height: 760 }, false), "row");
	assert.equal(sessionSplitLayout({ width: 820, height: 1120 }, false), "column");
	assert.equal(sessionSplitLayout({ width: 800, height: 800 }, false), "row");
	assert.equal(sessionSplitLayout({ width: 1180, height: 760 }, true), "sheet");
	assert.equal(sessionSplitLayout({ width: 390, height: 760 }, true), "sheet");
});

test("the divider keeps both the session and the pane usable", () => {
	assert.equal(clampSessionPanelSize(0.5), 0.5);
	assert.equal(clampSessionPanelSize(0.01), SESSION_PANEL_MIN);
	assert.equal(clampSessionPanelSize(0.99), SESSION_PANEL_MAX);
	assert.equal(clampSessionPanelSize(Number.NaN), SESSION_PANEL_DEFAULT);
});

async function withSession(run: (fixture: { ui: PluginUi; target(): PluginSurfaceTarget; }) => Promise<void>, strict = false, withSplit = true) {
	const dom = parseHTML("<!doctype html><html><head></head><body><div id='root'></div></body></html>");
	const globals = { window: dom.window, self: dom.window, document: dom.document, HTMLElement: dom.window.HTMLElement,
		Element: dom.window.Element, Node: dom.window.Node, HTMLInputElement: dom.window.HTMLInputElement,
		HTMLTextAreaElement: dom.window.HTMLTextAreaElement, SVGElement: dom.window.SVGElement, ShadowRoot: dom.window.ShadowRoot,
		ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, IS_REACT_ACT_ENVIRONMENT: true };
	const saved = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
	Object.assign(globalThis, globals);
	const restoreModalDom = installModalDom(dom);
	const store = createPluginUiStore(), lifetime = new AbortController();
	const ui = store.createUi({ signal: lifetime.signal, pluginId: "fixture" });
	const root = createRoot(document.querySelector("#root")!);
	let token: PluginSurfaceTarget | undefined;
	const split = withSplit;
	function Session() {
		const body = useRef<HTMLDivElement>(null);
		token = usePageSurfaceBoundary({ active: true, viewKey: "session-a", bodyRef: body });
		const content = <div ref={body} data-session-body=""><input data-native-input="" /><SurfaceRegion target={token}>{null}</SurfaceRegion></div>;
		return <main>{split ? <SessionSplit target={token}>{content}</SessionSplit> : content}</main>;
	}
	const Mode = strict ? React.StrictMode : React.Fragment;
	const render = async () => {
		await act(async () => root.render(<Mode><InteractionLayersProvider><Session /><PluginUiHost store={store} /></InteractionLayersProvider></Mode>));
	};
	try { await render(); await run({ ui, target() { assert.ok(token); return token; } }); }
	finally {
		await act(async () => { lifetime.abort(); root.unmount(); });
		await new Promise(resolve => setTimeout(resolve, 5));
		restoreModalDom();
		for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
	}
}
const content = (label: string, log: string[]) => (container: HTMLElement) => {
	const element = document.createElement("div"); element.dataset.pane = label; container.append(element); log.push(`mount:${label}`);
	return () => { element.remove(); log.push(`unmount:${label}`); };
};

for (const strict of [false, true]) test(`a pane mounts beside the session body, one per session (StrictMode=${strict})`, async () => {
	await withSession(async f => {
		const log: string[] = [], closed: string[] = [];
		const signal = new AbortController().signal;
		await act(async () => { f.ui.openSessionPanel(f.target(), { title: "First", content: content("first", log), onClose: () => { closed.push("first"); } }, { signal }); });
		const split = document.querySelector("[data-session-split]")!;
		const panel = split.querySelector("[data-session-panel]")!;
		assert.ok(panel, "the pane is inside the session split, not an overlay elsewhere");
		assert.equal(panel.getAttribute("aria-label"), "First");
		assert.equal(panel.getAttribute("data-plugin-shortcut-owner"), "fixture");
		assert.ok(split.querySelector("[data-session-body]"), "the session body is still mounted");
		assert.ok(split.querySelector('[role="separator"]'), "a divider separates session and pane");
		assert.ok(panel.querySelector('[data-pane="first"]'));
		assert.ok(panel.querySelector('button[aria-label="Close"]') && panel.querySelector('button[aria-label="Use the full page"]'));

		// Opening another pane replaces the first and tells its owner.
		await act(async () => { f.ui.openSessionPanel(f.target(), { title: "Second", content: content("second", log), onClose: () => { closed.push("second"); } }, { signal }); });
		assert.deepEqual(closed, ["first"]);
		assert.equal(document.querySelectorAll("[data-session-panel]").length, 1);
		assert.equal(document.querySelector("[data-session-panel]")!.getAttribute("aria-label"), "Second");
		assert.equal(document.querySelector('[data-pane="first"]'), null);

		// The full-page toggle covers the session without unmounting it.
		const full = document.querySelector<HTMLElement>('button[aria-label="Use the full page"]')!;
		await act(async () => { full.click(); });
		assert.ok(document.querySelector("[data-session-panel]")!.hasAttribute("data-session-panel-full"));
		assert.ok(document.querySelector("[data-session-body]"));

		// The learner's close notifies the owner once and removes the pane.
		await act(async () => { document.querySelector<HTMLElement>('[data-session-panel] button[aria-label="Close"]')!.click(); });
		assert.deepEqual(closed, ["first", "second"]);
		assert.equal(document.querySelector("[data-session-panel]"), null);
		assert.equal(log.at(-1), "unmount:second");

		// Programmatic disposal only cleans up.
		let handle!: ReturnType<PluginUi["openSessionPanel"]>;
		await act(async () => { handle = f.ui.openSessionPanel(f.target(), { title: "Third", content: content("third", log), onClose: () => { closed.push("third"); } }, { signal }); });
		await act(async () => { handle.dispose(); });
		assert.equal(document.querySelector("[data-session-panel]"), null);
		assert.deepEqual(closed, ["first", "second"]);
	}, strict);
});

test("only a page with a session split can host a pane, and aborted requests are inert", async () => {
	await withSession(async f => {
		const props = { title: "Pane", content: document.createElement("div") };
		assert.throws(() => f.ui.openSessionPanel(f.target(), props, { signal: new AbortController().signal }), /cannot host a session panel/);
		assert.throws(() => f.ui.openSessionPanel({} as PluginSurfaceTarget, props, { signal: new AbortController().signal }));
		const aborted = new AbortController(); aborted.abort();
		const inert = f.ui.openSessionPanel({} as PluginSurfaceTarget, props, { signal: aborted.signal });
		inert.update({ title: "ignored" }); inert.dispose();
		assert.equal(document.querySelector("[data-session-panel]"), null);
	}, false, false);
});
