/** Where Core plugins are offered and which start enabled. Browser-safe:
 * the server applies it when loading packages, the window when listing them. */

/** Enabled until the learner chooses otherwise in Settings → Core plugins.
 * An explicit choice saved in plugins-state.json always wins. */
export const CORE_PLUGINS_ENABLED_BY_DEFAULT: readonly string[] = ["drawing-pad"];
/** Not offered inside the Android app: neither listed nor loadable there.
 * Data these plugins saved elsewhere is left untouched. */
export const CORE_PLUGINS_UNAVAILABLE_ON_ANDROID: readonly string[] = ["drawing-pad"];

export function corePluginUnavailable(id: string, host: { android: boolean }): boolean {
	return host.android && CORE_PLUGINS_UNAVAILABLE_ON_ANDROID.includes(id);
}
