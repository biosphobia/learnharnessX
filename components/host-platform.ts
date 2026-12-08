"use client";

import { useSyncExternalStore } from "react";

const noSubscribe = () => () => {};

/** True inside the Android app shell, whose injected bridge
 * (android/app/src/main/assets/host-bridge.js) reports `platform: "android"`.
 * The bridge is fixed for the window's life and the server render is always
 * false, so hydration never mismatches. */
export function isAndroidHost(): boolean {
	return typeof window !== "undefined" && window.lh?.platform === "android";
}

export function useAndroidHost(): boolean {
	return useSyncExternalStore(noSubscribe, isAndroidHost, () => false);
}

/** True when the server runs in hosted mode (docs/hosting.md): the page is
 * an ordinary browser tab or Home Screen app talking to a server on another
 * machine. The root layout renders `data-lh-hosted` on <html> from the
 * server's configuration; it is fixed for the page's life. Like the Android
 * check, the server snapshot is false, so hydration never mismatches. */
export function isHostedMode(): boolean {
	return typeof document !== "undefined" && document.documentElement.dataset.lhHosted !== undefined;
}

export function useHostedMode(): boolean {
	return useSyncExternalStore(noSubscribe, isHostedMode, () => false);
}
