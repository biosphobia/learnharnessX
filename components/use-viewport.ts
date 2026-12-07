"use client";

import { useSyncExternalStore } from "react";

/** Below the desktop shell's 640px window floor (electron/main.cjs), so the
 * phone layout can never appear in the desktop app. Matches Tailwind's
 * `max-sm:` variant; use that in class names and this hook in logic. */
export const PHONE_QUERY = "(max-width: 639.98px)";
/** A finger or stylus is the primary pointer: no hover, no right-click. */
export const COARSE_POINTER_QUERY = "(pointer: coarse)";

function mediaStore(query: string) {
	return {
		subscribe(notify: () => void) {
			if (typeof window === "undefined" || !window.matchMedia) return () => {};
			const list = window.matchMedia(query);
			list.addEventListener("change", notify);
			return () => list.removeEventListener("change", notify);
		},
		matches: () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(query).matches,
	};
}

const phone = mediaStore(PHONE_QUERY);
const coarse = mediaStore(COARSE_POINTER_QUERY);

export const isPhoneLayout = phone.matches;
export const isCoarsePointer = coarse.matches;

/** Server render and first client render are always the desktop layout. */
export function usePhoneLayout(): boolean {
	return useSyncExternalStore(phone.subscribe, phone.matches, () => false);
}

export function useCoarsePointer(): boolean {
	return useSyncExternalStore(coarse.subscribe, coarse.matches, () => false);
}
