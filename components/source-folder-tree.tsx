"use client";

import { useCoarsePointer } from "@/components/use-viewport";
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type HTMLAttributes, type ReactNode, type RefObject } from "react";
import { CheckIcon, FolderIcon, FolderOpenIcon, FolderPlusIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { canMoveFolder, folderIsEmpty, fuzzyScore, placementOf, folderEntryCheck, type SourceEntrySelection, type OrganizationAction, type SourceDirectory, type SourceOrganization } from "@/src/core";
import { MenuShell } from "./menu-shell";
import { useInteractionLayers } from "./interaction-layers";
import type { ChainSort } from "./chain-table";
import { chainRow } from "./chain-navigation";
import { TreeCell, TreeCheckbox, TreeDisclosure, TreeGuide, TreeSeparator, treeBranchLayout, treeRowLayout } from "./tree-presentation";

export type OrganizationChange = (action: OrganizationAction) => Promise<string | void>;
export const SOURCE_DRAG_TYPE = "application/x-learnharness-source";
const DRAG_TYPE = SOURCE_DRAG_TYPE;
const RowEditing = createContext<((editing: boolean) => void) | null>(null);

export type OrganizationItem = { kind: "source" | "folder"; id: string };

/** The one move path: a drop and a "Move to…" pick both end here. */
export function moveOrganizationItem(organization: SourceOrganization, change: (action: OrganizationAction) => Promise<unknown>, item: OrganizationItem, parentId: string | null): void {
	if (item.kind === "folder" && !canMoveFolder(organization, item.id, parentId)) return;
	void change({ action: "move", kind: item.kind, id: item.id, parentId }).catch(() => {});
}

export const ROW_MENU_CLASS = "flex w-52 flex-col gap-0.5 rounded-xl border bg-card p-2 text-xs shadow-xl";
/** Touch rows are taller: a 28px row is too small a target for a finger. */
export const ROW_MENU_ITEM_CLASS = "flex items-center rounded-lg px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-accent pointer-coarse:py-2.5";

/** The row menus' dismissal contract: a pointer press outside any menu closes. */
function useOutsidePointerClose(testid: string, onClose: () => void) {
	const interactions = useInteractionLayers();
	const close = useRef(onClose);
	close.current = onClose;
	useEffect(() => {
		const onPointerDown = (event: PointerEvent) => {
			if (!interactions.isElementEligible(document.querySelector<HTMLElement>(`[data-testid="${testid}"]`))) return;
			if (event.target instanceof Element && event.target.closest("[data-lh-menu]")) return;
			close.current();
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [interactions, testid]);
}

/** Where an entry can go: outside all folders, or any folder. A folder's own
 * subtree is left out; the entry's current place is shown but not offered. */
export function MoveDestinationList({ organization, item, onMove }: {
	organization: SourceOrganization; item: OrganizationItem; onMove: (parentId: string | null) => void;
}) {
	const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
	const current = item.kind === "folder"
		? organization.folders.find((f) => f.id === item.id)?.parentId ?? null
		: placementOf(organization, item.id)?.folderId ?? null;
	const destination = (id: string | null, name: string, depth: number) => (
		<button type="button" data-testid={`move-destination-${id ?? "root"}`} disabled={id === current} aria-current={id === current || undefined}
			onClick={() => onMove(id)} className={cn(ROW_MENU_ITEM_CLASS, "w-full shrink-0 gap-1.5 disabled:text-muted-foreground disabled:hover:bg-transparent")}
			style={{ paddingLeft: 10 + depth * 14 }}>
			{id !== null && <FolderIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}
			<span className="min-w-0 flex-1 truncate">{name}</span>
			{id === current && <CheckIcon aria-label="Current location" className="size-3.5 shrink-0" />}
		</button>
	);
	const level = (parentId: string | null, depth: number): ReactNode => organization.folders
		.filter((f) => f.parentId === parentId && (item.kind !== "folder" || canMoveFolder(organization, item.id, f.id)))
		.sort((a, b) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id))
		.map((folder) => <Fragment key={folder.id}>{destination(folder.id, folder.name, depth)}{level(folder.id, depth + 1)}</Fragment>);
	return <>
		<div className="px-2.5 pb-1 pt-0.5 text-[11px] uppercase tracking-wider text-muted-foreground/70">Move to</div>
		{destination(null, item.kind === "folder" ? "Top level" : "No folder", 0)}
		{level(null, 0)}
	</>;
}

/** The destination picker behind every "Move to…" item: the touch and
 * keyboard alternative to dragging a row onto a folder. */
export function MoveToMenu({ anchorRef, getAnchorRect, organization, item, onMove, onClose }: {
	anchorRef: RefObject<HTMLElement | null>;
	getAnchorRect?: () => { top: number; bottom: number; left: number; right: number } | null;
	organization: SourceOrganization; item: OrganizationItem;
	onMove: (item: OrganizationItem, parentId: string | null) => void; onClose: () => void;
}) {
	useOutsidePointerClose("move-to-menu", onClose);
	return <MenuShell anchorRef={anchorRef} getAnchorRect={getAnchorRect} testid="move-to-menu" preferredSide="down" align={getAnchorRect ? "left" : "right"}
		menuClass={ROW_MENU_CLASS} onClose={() => { onClose(); return "closed"; }}>
		<MoveDestinationList organization={organization} item={item} onMove={(parentId) => { onClose(); onMove(item, parentId); }} />
	</MenuShell>;
}

/** Chains rows have no menu of their own; inside a SourceFolderTree a
 * draggable row opens this one, which offers the move a finger cannot drag. */
const RowMenu = createContext<((row: HTMLElement, point: { x: number; y: number }, item: OrganizationItem) => void) | null>(null);

/** Keep the existing row as the drag surface, not the editor. A transient,
 * fixed-position preview carries only the icon/name, never the row's columns. */
export function SourceDragRow({ kind, id, name, enabled, children, ...props }: HTMLAttributes<HTMLDivElement> & {
	kind: "source" | "folder"; id: string; name: string; enabled: boolean; children: ReactNode;
}) {
	const [editing, setEditing] = useState(false);
	const openMenu = useContext(RowMenu);
	const menu = enabled && openMenu !== null;
	// A long press on a draggable element starts a native drag on touch
	// browsers, which would pre-empt the long-press menu. "Move to…" is the
	// touch way to move a row, so fingers do not drag.
	const coarse = useCoarsePointer();
	return <RowEditing.Provider value={setEditing}>
		<div {...props} data-source-drag-row={id} draggable={enabled && !editing && !coarse} data-touch-menu={menu ? "" : undefined}
			onContextMenu={(event) => {
				props.onContextMenu?.(event);
				// Text fields keep the native menu (paste, spelling).
				if (!menu || event.defaultPrevented || (event.target as Element).closest('input:not([type="checkbox"]),textarea,[contenteditable="true"]')) return;
				event.preventDefault();
				openMenu(event.currentTarget, { x: event.clientX, y: event.clientY }, { kind, id });
			}}
			onDragStart={(event) => {
				if (!enabled || editing || (event.target as Element).closest('input:not([type="checkbox"]),textarea,[contenteditable="true"]')) { event.preventDefault(); return; }
				event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ kind, id }));
				event.dataTransfer.effectAllowed = "move";
				const preview = event.currentTarget.ownerDocument.createElement("div");
				preview.dataset.sourceDragPreview = "";
				preview.className = "pointer-events-none fixed z-50 flex w-max max-w-72 items-center gap-1.5 rounded-md border border-border/70 bg-card px-2 py-1 text-sm font-medium text-foreground shadow-md";
				preview.style.left = `${event.clientX - 12}px`;
				preview.style.top = `${event.clientY - 12}px`;
				preview.style.fontFamily = getComputedStyle(event.currentTarget).fontFamily;
				const icon = event.currentTarget.querySelector("[data-source-icon] svg")?.cloneNode(true);
				if (icon) preview.appendChild(icon);
				const label = preview.ownerDocument.createElement("span");
				label.className = "truncate"; label.textContent = name; preview.appendChild(label);
				preview.ownerDocument.body.appendChild(preview);
				event.dataTransfer.setDragImage(preview, 12, 12);
				requestAnimationFrame(() => preview.remove());
			}}>{children}</div>
	</RowEditing.Provider>;
}

/** Source/folder names are also searchable, including sources without nodes. */
export function sourceNameMatches(directory: SourceDirectory | undefined, id: string, label: string | null, query: string): boolean {
	if (!query.trim()) return true;
	if (fuzzyScore(query, label ?? "") !== null) return true;
	if (!directory) return false;
	let parent = placementOf(directory.organization, id)?.folderId ?? null;
	const seen = new Set<string>();
	while (parent !== null && !seen.has(parent)) {
		seen.add(parent);
		const folder = directory.organization.folders.find((f) => f.id === parent);
		if (!folder) break;
		if (fuzzyScore(query, folder.name) !== null) return true;
		parent = folder.parentId;
	}
	return false;
}

/** Same Enter/blur commit and Escape cancel interaction as session titles.
 * The in-flight guard prevents Enter followed by blur from double-writing. */
export function EditableSourceName({ name, onSave, onCancel, initiallyEditing = false, muted = false, inputClassName }: {
	name: string; onSave: (name: string) => Promise<unknown>; onCancel?: () => void; initiallyEditing?: boolean; muted?: boolean; inputClassName?: string;
}) {
	const [editing, setEditing] = useState(initiallyEditing);
	const [draft, setDraft] = useState(name);
	const [failure, setFailure] = useState("");
	const input = useRef<HTMLInputElement>(null);
	const submitting = useRef(false);
	const cancelled = useRef(false);
	const setRowEditing = useContext(RowEditing);
	useLayoutEffect(() => { setRowEditing?.(editing); return () => setRowEditing?.(false); }, [editing, setRowEditing]);
	useLayoutEffect(() => { if (editing) { input.current?.focus(); input.current?.select(); } }, [editing]);
	const commit = async () => {
		if (cancelled.current || submitting.current) return;
		const value = draft.trim();
		if (!value) { setEditing(false); onCancel?.(); return; }
		if (value === name && !initiallyEditing) { setEditing(false); return; }
		submitting.current = true;
		try { await onSave(value); setEditing(false); setFailure(""); }
		catch (error) { setFailure(error instanceof Error ? error.message : String(error)); input.current?.focus(); }
		finally { submitting.current = false; }
	};
	return <span className="min-w-0 flex-1">
		{editing ? <input ref={input} value={draft} placeholder="Folder name" aria-label="Source or folder name" data-testid="source-name-input"
			className={cn("block w-full min-w-0 border-0 bg-transparent p-0 font-medium outline-none shadow-none focus:ring-0", inputClassName ?? "h-5 text-sm leading-5")}
			onChange={(e) => setDraft(e.target.value)} onBlur={() => { void commit(); }}
			onKeyDown={(e) => {
				if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelled.current = true; setEditing(false); setFailure(""); onCancel?.(); }
				if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); void commit(); }
			}} onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }} />
			: <button type="button" className={`block max-w-full truncate rounded-sm text-left text-sm font-medium leading-5 transition-colors hover:bg-accent${muted ? " text-muted-foreground/60" : ""}`} title="Rename"
				onClick={() => { cancelled.current = false; setDraft(name); setEditing(true); }}>{name}</button>}
		{failure && <span role="alert" className="block text-xs text-error">{failure}</span>}
	</span>;
}

interface TreeSource {
	key: string; birth: string | null; label: string | null; nodeIds: string[]; newestCreatedAt: string;
}
export function SourceFolderTree<T extends TreeSource>({ groups, directory, query, sort, renderSource, onAction, expanded,
	onToggleExpanded, onFolderCreated, selection, selectedFolders, onToggleNodes, onToggleFolder, allSourceNodes, allowEmptySelection = true, collapsedForSearch, sourceSelection }: {
	groups: T[]; directory?: SourceDirectory; query: string; sort: ChainSort;
	renderSource: (source: T, depth: number) => ReactNode;
	allSourceNodes?: ReadonlyMap<string, ReadonlySet<string>>;
	allowEmptySelection?: boolean;
	collapsedForSearch?: ReadonlySet<string>;
	sourceSelection?: SourceEntrySelection;
	onFolderCreated?: (id: string | void, parentId: string) => void;
	onAction?: OrganizationChange; expanded: ReadonlySet<string>; onToggleExpanded: (id: string) => void;
	selection: ReadonlySet<string>; selectedFolders: ReadonlySet<string>;
	onToggleNodes: (ids: string[], next: boolean) => void; onToggleFolder: (id: string, next: boolean) => void;
}) {
	const [creatingIn, setCreatingIn] = useState<string | null>(null);
	const [dropTarget, setDropTarget] = useState<string | null | undefined>(undefined);
	const [draggedItem, setDraggedItem] = useState<{ kind: "source" | "folder"; id: string }>();
	const [rowMenu, setRowMenu] = useState<{ item: OrganizationItem; point: { x: number; y: number }; picking: boolean } | null>(null);
	const menuRow = useRef<HTMLElement | null>(null);
	if (!directory) return <>{groups.map((g) => renderSource(g, 0))}</>;
	const state = directory.organization;
	const ids = new Set(directory.sources.map((s) => s.id));
	const search = query.trim() !== "";
	const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
	const parentOf = (g: Pick<T, "birth">) => g.birth === null ? null : placementOf(state, g.birth)?.folderId ?? null;
	const isDescendant = (g: Pick<T, "birth">, folderId: string): boolean => {
		let parent = parentOf(g);
		while (parent !== null) {
			if (parent === folderId) return true;
			parent = state.folders.find((f) => f.id === parent)?.parentId ?? null;
		}
		return false;
	};
	const nodeIds = (folderId: string) => [...new Set(allSourceNodes
		? [...allSourceNodes].filter(([birth]) => isDescendant({ birth }, folderId)).flatMap(([, nodes]) => [...nodes])
		: groups.filter((g) => isDescendant(g, folderId)).flatMap((g) => g.nodeIds))];
	const visibleFolder = (id: string): boolean => !search || groups.some((g) => isDescendant(g, id))
		|| state.folders.some((f) => f.id === id && fuzzyScore(query, f.name) !== null)
		|| state.folders.some((f) => f.parentId === id && visibleFolder(f.id));
	const dropProps = (parentId: string | null) => onAction ? {
		onDragOver(event: DragEvent) {
			if (!Array.from(event.dataTransfer.types).includes(DRAG_TYPE)) return;
			event.preventDefault(); event.stopPropagation();
			const valid = draggedItem?.kind !== "folder" || canMoveFolder(state, draggedItem.id, parentId);
			event.dataTransfer.dropEffect = valid ? "move" : "none";
			setDropTarget(valid ? parentId : undefined);
		},
		onDragLeave(event: DragEvent) {
			if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
			event.stopPropagation();
			setDropTarget((previous) => previous === parentId ? undefined : previous);
		},
		onDrop(event: DragEvent) {
			const raw = event.dataTransfer.getData(DRAG_TYPE);
			if (!raw) return;
			event.preventDefault(); event.stopPropagation();
			setDropTarget(undefined); setDraggedItem(undefined);
			let item: { kind?: unknown; id?: unknown };
			try { item = JSON.parse(raw); } catch { return; }
			if (!item || typeof item !== "object") return;
			if ((item.kind !== "source" && item.kind !== "folder") || typeof item.id !== "string") return;
			moveOrganizationItem(state, onAction, { kind: item.kind, id: item.id }, parentId);
		},
	} : {};
	// The menu opens at the pointer, pulled in so its 13rem never leaves a
	// phone-width viewport.
	const menuAnchorRect = () => {
		if (!rowMenu) return null;
		const width = 13 * parseFloat(getComputedStyle(document.documentElement).fontSize);
		const left = Math.max(8, Math.min(rowMenu.point.x, window.innerWidth - width - 8));
		return { top: rowMenu.point.y, bottom: rowMenu.point.y, left, right: left };
	};
	const renderLevel = (parentId: string | null, depth: number): ReactNode => {
		const items = [
			...groups.filter((g) => parentOf(g) === parentId).map((g) => ({ kind: "source" as const, source: g, id: g.key, name: g.label ?? "\uffff", count: g.nodeIds.length, date: g.newestCreatedAt })),
			...state.folders.filter((f) => f.parentId === parentId && visibleFolder(f.id)).map((f) => ({ kind: "folder" as const, folder: f, id: f.id, name: f.name, count: nodeIds(f.id).length, date: f.createdAt })),
		];
		items.sort((a, b) => {
			const byName = collator.compare(a.name, b.name);
			return (sort.col === "name" ? byName : sort.col === "props" ? a.count - b.count : a.date.localeCompare(b.date)) * sort.dir || byName || a.id.localeCompare(b.id);
		});
		return items.map((item) => {
			if (item.kind === "source") return <div key={item.id} {...dropProps(parentId)}>{renderSource(item.source, depth)}</div>;
			const folder = item.folder;
			const creatingHere = creatingIn === folder.id;
			const open = creatingHere || (search ? !collapsedForSearch?.has(folder.id) : expanded.has(folder.id));
			const members = nodeIds(folder.id);
			const empty = folderIsEmpty(state, folder.id, ids);
			const selectedCount = members.filter((id) => selection.has(id)).length;
			const entryCheck = sourceSelection ? folderEntryCheck(directory, folder.id, sourceSelection) : undefined;
			const hasChildren = creatingHere || state.folders.some((f) => f.parentId === folder.id && visibleFolder(f.id)) || groups.some((g) => parentOf(g) === folder.id);
			return <div key={folder.id} data-testid={`source-folder-${folder.id}`} {...treeBranchLayout()} {...dropProps(folder.id)}>
				<SourceDragRow {...chainRow(["folder", folder.id], depth, open)} kind="folder" id={folder.id} name={folder.name} enabled={Boolean(onAction)} data-testid={`folder-row-${folder.id}`}
					data-drop-active={dropTarget === folder.id}
					{...treeRowLayout({ depth, className: `relative transition-colors ${dropTarget === folder.id ? "bg-accent/50" : ""}`,
						// Inline: the unlayered global `* { border-color }` outranks
						// Tailwind's transparent border, which drew this slot full width.
						style: { paddingLeft: 12 + depth * 36, borderBottom: "1px solid transparent" } })}>
					{/* An open folder's contents are framed top AND bottom (owner,
					    polish round): a rule under the folder row starting at the
					    rail, like every rule between its items. */}
					{open && hasChildren && <TreeSeparator data-testid={`folder-head-separator-${folder.id}`} outside inset={(depth + 1) * 36 + 1} />}
					<TreeCheckbox aria-label={`Select ${sourceSelection ? "folder" : "contents of"} ${folder.name}`} data-testid={`folder-checkbox-${folder.id}`}
						disabled={entryCheck ? false : empty ? !allowEmptySelection : members.length === 0}
						checked={entryCheck?.checked ?? (empty ? selectedFolders.has(folder.id) : members.length > 0 && selectedCount === members.length)}
						indeterminate={entryCheck?.indeterminate ?? (!empty && selectedCount > 0 && selectedCount < members.length)}
						onChange={(e) => { if (entryCheck || empty) onToggleFolder(folder.id, e.target.checked); else onToggleNodes(members, e.target.checked); }} />
					<TreeDisclosure plain open={open} aria-label={`Expand folder ${folder.name}`} data-testid={`folder-toggle-${folder.id}`}
						onClick={() => onToggleExpanded(folder.id)} />
					<button type="button" data-source-icon data-testid={`folder-icon-${folder.id}`} aria-expanded={open} aria-label={`Expand folder ${folder.name}`}
						onClick={() => onToggleExpanded(folder.id)} className="flex h-5 w-3.5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
						{open ? <FolderOpenIcon className="size-3.5 shrink-0" /> : <FolderIcon className="size-3.5 shrink-0" />}
					</button>
					{onAction ? <EditableSourceName name={folder.name} onSave={(name) => onAction({ action: "rename-folder", id: folder.id, name })} />
						: <span className="min-w-0 flex-1 truncate text-sm font-medium">{folder.name}</span>}
					{onAction && <button type="button" data-testid={`folder-new-subfolder-${folder.id}`}
						aria-label={`New subfolder in ${folder.name}`} title="New subfolder"
						onClick={() => { if (!open) onToggleExpanded(folder.id); setCreatingIn(folder.id); }}
						className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring">
						<FolderPlusIcon aria-hidden="true" className="size-3.5" />
					</button>}
					<TreeCell widthClassName="w-14" align="right" className="text-xs tabular-nums text-muted-foreground">{members.length}</TreeCell>
					<TreeCell widthClassName="w-20" align="right" className="text-xs tabular-nums text-muted-foreground">{folder.createdAt.slice(0, 10)}</TreeCell>
				</SourceDragRow>
				{open && hasChildren && <TreeGuide selectionColumn through depth={depth} data-testid={`folder-thread-${folder.id}`} />}
				{creatingHere && onAction && <div data-testid={`new-subfolder-row-${folder.id}`} className="flex items-center py-2 pr-3" style={{ paddingLeft: 12 + (depth + 1) * 36 }}>
					<EditableSourceName name="" initiallyEditing onCancel={() => setCreatingIn(null)}
						onSave={async name => {
							const id = await onAction({ action: "create-folder", name, parentId: folder.id });
							onFolderCreated?.(id, folder.id);
							setCreatingIn(current => current === folder.id ? null : current);
						}} />
				</div>}
				{open && renderLevel(folder.id, depth + 1)}
				<TreeSeparator data-testid={`folder-separator-${folder.id}`} inset={depth === 0 ? 0 : depth * 36 + 1} />
			</div>;
		});
	};
	return <RowMenu.Provider value={onAction ? (row, point, item) => { menuRow.current = row; setRowMenu({ item, point, picking: false }); } : null}>
	<div className="flex flex-1 flex-col" onDragStart={(event) => {
		try {
			const item = JSON.parse(event.dataTransfer.getData(DRAG_TYPE));
			if (item && (item.kind === "source" || item.kind === "folder") && typeof item.id === "string") setDraggedItem(item);
		} catch { /* An unrelated native text/file drag is not an organization move. */ }
	}} onDragEnd={() => { setDropTarget(undefined); setDraggedItem(undefined); }}>
		<div>{renderLevel(null, 0)}</div>
		{onAction && <div data-testid="source-root-drop" aria-label="Move outside folders" data-drop-active={dropTarget === null}
			className={`min-h-16 flex-1 transition-colors ${dropTarget === null ? "bg-accent/30" : ""}`} {...dropProps(null)} />}
	</div>
	{rowMenu && onAction && (rowMenu.picking
		? <MoveToMenu anchorRef={menuRow} getAnchorRect={menuAnchorRect} organization={state} item={rowMenu.item} onClose={() => setRowMenu(null)}
			onMove={(item, parentId) => moveOrganizationItem(state, onAction, item, parentId)} />
		: <SourceRowMenu anchorRef={menuRow} getAnchorRect={menuAnchorRect} onClose={() => setRowMenu(null)} onMoveTo={() => setRowMenu({ ...rowMenu, picking: true })} />)}
	</RowMenu.Provider>;
}

function SourceRowMenu({ anchorRef, getAnchorRect, onMoveTo, onClose }: {
	anchorRef: RefObject<HTMLElement | null>; getAnchorRect: () => { top: number; bottom: number; left: number; right: number } | null;
	onMoveTo: () => void; onClose: () => void;
}) {
	useOutsidePointerClose("source-row-menu", onClose);
	return <MenuShell anchorRef={anchorRef} getAnchorRect={getAnchorRect} testid="source-row-menu" preferredSide="down" align="left"
		menuClass={ROW_MENU_CLASS} onClose={() => { onClose(); return "closed"; }}>
		<button type="button" data-testid="source-row-move" onClick={onMoveTo} className={ROW_MENU_ITEM_CLASS}>Move to…</button>
	</MenuShell>;
}
