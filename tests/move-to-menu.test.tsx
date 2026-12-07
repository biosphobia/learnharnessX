import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { MoveDestinationList, moveOrganizationItem } from "../components/source-folder-tree.tsx";
import type { OrganizationAction, SourceOrganization } from "../src/core/index.ts";

const organization: SourceOrganization = {
	version: 1,
	folders: [
		{ id: "b", name: "Beta", parentId: null, createdAt: "2026-10-30" },
		{ id: "a", name: "Alpha", parentId: null, createdAt: "2026-10-30" },
		{ id: "a1", name: "Inner", parentId: "a", createdAt: "2026-10-30" },
	],
	placements: { chat: { folderId: "a1" } },
};
const destinations = (item: Parameters<typeof MoveDestinationList>[0]["item"]) => {
	const { document } = parseHTML(`<main>${renderToStaticMarkup(<MoveDestinationList organization={organization} item={item} onMove={() => {}} />)}</main>`);
	return [...document.querySelectorAll("button")].map((b) => `${b.getAttribute("data-testid")!.replace("move-destination-", "")}${b.hasAttribute("disabled") ? "!" : ""}`);
};

it("a session can go anywhere; its current folder is shown but not offered", () => {
	assert.deepEqual(destinations({ kind: "source", id: "chat" }), ["root", "a", "a1!", "b"]);
	assert.deepEqual(destinations({ kind: "source", id: "unplaced" }), ["root!", "a", "a1", "b"]);
});

it("a folder is never offered itself or its descendants", () => {
	assert.deepEqual(destinations({ kind: "folder", id: "a" }), ["root!", "b"]);
	assert.deepEqual(destinations({ kind: "folder", id: "a1" }), ["root", "a!", "b"]);
});

it("the menu's move is the drop's move, with the drop's folder guard", () => {
	const sent: OrganizationAction[] = [];
	const change = async (action: OrganizationAction) => { sent.push(action); };
	moveOrganizationItem(organization, change, { kind: "source", id: "chat" }, "b");
	moveOrganizationItem(organization, change, { kind: "folder", id: "a" }, "a1");
	moveOrganizationItem(organization, change, { kind: "folder", id: "a1" }, null);
	assert.deepEqual(sent, [
		{ action: "move", kind: "source", id: "chat", parentId: "b" },
		{ action: "move", kind: "folder", id: "a1", parentId: null },
	]);
});
