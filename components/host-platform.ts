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
