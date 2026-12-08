/**
 * Starts sync (docs/sync.md) when the first API route loads: it registers the
 * deletion seam and, on a linked device, begins syncing. Unlinked, it reads
 * one file beside auth.json and writes nothing.
 *
 * Deliberately not started from instrumentation.ts: outputFileTracingExcludes
 * covers routes only, and sync reaches the tutor's file tools, so tracing it
 * from the instrumentation entry swept the repository (data/ included) into
 * the standalone bundle. Nothing can change or delete data before a route
 * runs, so the first route is early enough.
 */
import { syncRuntime } from "./runtime.ts";

if (process.env.NEXT_PHASE !== "phase-production-build" && process.env.NODE_ENV !== "test") {
	try { syncRuntime(); }
	catch (error) { console.error("[sync] Could not start:", error); }
}
