"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SettingsRow } from "./controls.tsx";
import { useHostedMode } from "@/components/host-platform";

export const SIGN_OUT_HINT = "Ends the session in this browser. Other browsers where you signed in stay signed in.";
export const SIGN_OUT_ERROR = "Could not sign out. Check your connection and try again.";

/** Hosted mode only (docs/hosting.md): ends this browser's owner session on
 * the server, then leaves for the sign-in page. Renders nothing elsewhere. */
export function HostedSignOut() {
	const hosted = useHostedMode();
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	if (!hosted) return null;
	const signOut = async () => {
		setBusy(true);
		setFailed(false);
		const response = await fetch("/api/auth/sign-out", { method: "POST" }).catch(() => null);
		if (response?.ok) { window.location.assign("/sign-in"); return; }
		setBusy(false);
		setFailed(true);
	};
	return (
		<SettingsRow
			label="Signed in"
			testid="row-sign-out"
			hint={<>
				<span className="block">{SIGN_OUT_HINT}</span>
				{failed && <span className="block text-error" role="alert">{SIGN_OUT_ERROR}</span>}
			</>}
		>
			<Button type="button" size="xs" variant="outline" className="cursor-pointer disabled:cursor-not-allowed" data-testid="sign-out" disabled={busy} aria-busy={busy} onClick={() => void signOut()}>
				Sign out
			</Button>
		</SettingsRow>
	);
}
