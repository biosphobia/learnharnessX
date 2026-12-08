/** Plugins use the documented per-server initialization hook. A plugin failure
 * must not prevent access to existing learning data or teaching/practice. */
export async function register() {
	if (process.env.NEXT_RUNTIME === "nodejs") {
		const { initializeModelCatalog } = await import("./src/server/remote-model-catalog.ts");
		initializeModelCatalog();
		const { initializePlugins } = await import("./src/server/plugins.ts");
		try { await initializePlugins(); }
		catch (error) { console.error("[plugins] Initialization failed; plugin management will report the error:", error); }
		// Sync (docs/sync.md): registers the deletion seam and, on a linked device, starts syncing.
		// Unlinked, it reads one file beside auth.json and writes nothing.
		try { (await import("./src/server/sync/runtime.ts")).syncRuntime(); }
		catch (error) { console.error("[sync] Could not start:", error); }
	}
}
