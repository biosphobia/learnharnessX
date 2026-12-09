"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { copyText } from "@/components/md-blocks";
import { SettingsRow } from "./controls.tsx";

export const DIAGNOSTICS_HINT = "Copies the app version, the server log where there is one, and the raw model response for any reply that came back empty. Those records include lesson content from that step. Nothing is sent anywhere.";
export const DIAGNOSTICS_COPIED = "Copied. Paste it wherever you are reporting the problem.";
export const DIAGNOSTICS_FAILED = "Could not copy the diagnostics. Try again.";

/** Puts the diagnostics text (GET /api/diagnostics) on the clipboard. */
export function CopyDiagnostics() {
	const [state, setState] = useState<"idle" | "busy" | "copied" | "failed">("idle");
	const copy = async () => {
		setState("busy");
		const response = await fetch("/api/diagnostics").catch(() => null);
		const text = response?.ok ? await response.text().catch(() => null) : null;
		setState(text !== null && await copyText(text) ? "copied" : "failed");
	};
	return (
		<SettingsRow
			label="Diagnostics"
			testid="row-diagnostics"
			hint={<>
				<span className="block">{DIAGNOSTICS_HINT}</span>
				{state === "copied" && <span className="block" role="status">{DIAGNOSTICS_COPIED}</span>}
				{state === "failed" && <span className="block text-error" role="alert">{DIAGNOSTICS_FAILED}</span>}
			</>}
		>
			<Button type="button" size="xs" variant="outline" className="cursor-pointer disabled:cursor-not-allowed" data-testid="copy-diagnostics" disabled={state === "busy"} aria-busy={state === "busy"} onClick={() => void copy()}>
				Copy diagnostics
			</Button>
		</SettingsRow>
	);
}
