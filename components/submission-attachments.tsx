"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { PluginSubmissionChannel, PluginSubmissionTarget } from "@/src/core";
import { cn } from "@/lib/utils";
import { MenuShell } from "./menu-shell";
import { useInteractionLayers, type CloseOutcome } from "./interaction-layers";
import type { SubmissionAttachmentControl } from "./plugin-manager";
import { usePlugins } from "./plugins";
import type { SessionViewTargets } from "./session-view-readers";

const TargetsContext = createContext<SessionViewTargets | undefined>(undefined);
/** The mounted session's live submission targets, for the fields below it. */
export const SubmissionTargetsProvider = TargetsContext.Provider;

/**
 * Plugin attach controls for ONE learner field: a target and one of its
 * channels. The host draws the button, its menu and the attached thumbnail;
 * what is attached, and adding it to the submission, stay with the plugin
 * (PluginSubmissionAttachment + its interceptor). Renders nothing when no
 * plugin offers a control here, so fields look exactly as before.
 */
export function SubmissionAttachments({ resolve, channel, className }: {
	resolve: (targets: SessionViewTargets) => PluginSubmissionTarget | undefined;
	channel: PluginSubmissionChannel;
	className?: string;
}) {
	const targets = useContext(TargetsContext);
	// The snapshot subscription is the refresh signal (refreshSubmissions).
	const { manager } = usePlugins();
	const target = targets ? resolve(targets) : undefined;
	if (!manager || !target) return null;
	const controls = manager.submissionAttachments(target, channel);
	if (!controls.length) return null;
	return <div data-testid="submission-attachments" data-channel={channel} className={cn("flex max-w-[75%] shrink-0 flex-wrap items-center gap-1.5", className)}>
		{controls.map(control => <AttachmentControl key={control.key} control={control} />)}
	</div>;
}

function AttachmentControl({ control }: { control: SubmissionAttachmentControl }) {
	const [open, setOpen] = useState(false);
	const anchor = useRef<HTMLButtonElement>(null);
	const { attached, options } = control.state;
	const choose = () => {
		const enabled = options.filter(option => !option.disabled);
		if (options.length === 1 && enabled.length === 1) control.select(enabled[0]!.id);
		else setOpen(value => !value);
	};
	return <>
		{attached && <span data-testid="submission-attachment" className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border/70 bg-background/60 py-0.5 pl-0.5 pr-1 text-xs text-muted-foreground">
			{attached.preview
				// A plugin-supplied data URL of what will be sent; no remote optimization applies.
				// eslint-disable-next-line @next/next/no-img-element
				? <img src={attached.preview} alt={attached.label} draggable={false} className="h-9 w-auto max-w-24 rounded-[4px] border border-border/60 bg-white object-contain" />
				: null}
			{/* The thumbnail carries the label as its alt text; spell it out only without one. */}
			{!attached.preview && <span className="min-w-0 truncate pl-1">{attached.label}</span>}
			<button type="button" aria-label={`Remove ${attached.label}`} title="Remove" onClick={() => control.remove()}
				className="size-5 shrink-0 rounded-sm transition-colors hover:bg-accent hover:text-foreground">
				<svg viewBox="0 0 16 16" className="mx-auto size-3" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M4 4l8 8M12 4l-8 8" /></svg>
			</button>
		</span>}
		{options.length > 0 && <button ref={anchor} type="button" data-testid="submission-attach-button" aria-haspopup={options.length > 1 ? "menu" : undefined} aria-expanded={options.length > 1 ? open : undefined}
			onClick={choose} disabled={options.every(option => option.disabled)}
			className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40">
			{control.icon && <span aria-hidden className="inline-flex size-3.5 items-center justify-center [&>svg]:size-3.5" dangerouslySetInnerHTML={{ __html: control.icon }} />}
			{control.label}
		</button>}
		{open && <AttachmentMenu anchor={anchor} control={control} onClose={() => setOpen(false)} />}
	</>;
}

function AttachmentMenu({ anchor, control, onClose }: { anchor: React.RefObject<HTMLButtonElement | null>; control: SubmissionAttachmentControl; onClose: () => void }) {
	const root = useRef<HTMLDivElement>(null);
	const controller = useInteractionLayers();
	const close = (): CloseOutcome => { onClose(); return "closed"; };
	useEffect(() => {
		const pointer = (event: PointerEvent) => {
			if (!controller.isElementEligible(root.current)) return;
			if (event.target instanceof Node && !root.current?.contains(event.target) && !anchor.current?.contains(event.target)) onClose();
		};
		document.addEventListener("pointerdown", pointer);
		return () => document.removeEventListener("pointerdown", pointer);
	});
	return <MenuShell anchorRef={anchor} testid="submission-attach-menu" onClose={close} preferredSide="up" menuClass="flex w-56 flex-col gap-0.5 rounded-xl border bg-card p-2 text-xs shadow-xl">
		<div ref={root} role="menu" aria-label={control.label}>
			{control.state.options.map(option => <button type="button" role="menuitem" key={option.id} disabled={option.disabled}
				className="flex w-full rounded-lg px-2 py-1.5 text-left text-card-foreground transition-colors hover:bg-muted disabled:opacity-40"
				onClick={() => { onClose(); control.select(option.id); }}>{option.label}</button>)}
		</div>
	</MenuShell>;
}
