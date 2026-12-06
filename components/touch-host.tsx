"use client";

import { useEffect } from "react";
import { installHostBack } from "./host-back";
import { useInteractionLayers } from "./interaction-layers";
import { installTouchMenus } from "./touch-menu";

/** Window-level touch support, mounted once in the app frame: long-press
 * context menus and the Android Back button. Renders nothing. Both are inert
 * for mouse and keyboard, so the desktop app is unaffected. */
export function TouchHost() {
	const controller = useInteractionLayers();
	useEffect(() => installTouchMenus(), []);
	useEffect(() => installHostBack(controller), [controller]);
	return null;
}
