/**
 * The deletion seam for sync (docs/sync.md). A store calls `beforeDelete`
 * with the file it is about to remove or destructively rewrite, while the
 * file still holds its last bytes. The sync layer registers a listener that
 * keeps a copy, so a deliberate deletion can be told apart from a missing
 * file and stays recoverable. With no listener (the app is not linked and
 * is not a sync hub) this does nothing and touches no file.
 */

type DeletionListener = (file: string) => void;

interface LhDeletionGlobal {
	__lhBeforeDelete?: DeletionListener;
}

/** globalThis-backed for the same reason as the event bus: every Next module
 *  entry must see the one listener. */
export function setDeletionListener(listener: DeletionListener | undefined): void {
	(globalThis as typeof globalThis & LhDeletionGlobal).__lhBeforeDelete = listener;
}

/** Never throws: a failed copy is reported, and the user's deletion goes on. */
export function beforeDelete(file: string): void {
	try {
		(globalThis as typeof globalThis & LhDeletionGlobal).__lhBeforeDelete?.(file);
	} catch (error) {
		console.warn(`[sync] could not keep a copy of ${file} before deleting it:`, error);
	}
}
