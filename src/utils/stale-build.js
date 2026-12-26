// A tab left open across a deploy still runs the old build, whose lazily loaded files
// (the code panel, the code editor, the RP2040 runner) are gone from the server. The site
// answers a missing file with index.html, so the import fails and the panel stays empty.
// The circuit is saved on every change, so the fix is to reload once into the new build.

const RELOAD_KEY = 'elera-stale-build-reload';
const REOPEN_CODE_KEY = 'elera-reopen-code';
// A second failure this soon after a reload is not an old build: the network is down.
const RETRY_WINDOW_MS = 30_000;

let reloading = false;

/**
 * Reloads the page into the current build after a lazily loaded file failed to load.
 * Returns true when it reloads, false when it already tried moments ago (then the caller
 * should tell the student to check their connection).
 */
export function reloadForNewBuild({ reopenCode = false, storage = globalThis.sessionStorage, location = globalThis.location, now = Date.now() } = {}) {
    if (reloading) return true;
    const last = Number(storage?.getItem(RELOAD_KEY));
    if (last && now - last < RETRY_WINDOW_MS) return false;
    reloading = true;
    storage?.setItem(RELOAD_KEY, String(now));
    if (reopenCode) storage?.setItem(REOPEN_CODE_KEY, '1');
    location?.reload();
    return true;
}

export const LOAD_FAILED_MESSAGE = 'Part of Elera did not load. Check your internet connection, then reload the page.';

/**
 * For a lazily loaded file that failed: reload into the new build and come back to the
 * code panel, or, if that was just tried, tell the student through notify(message, tone).
 */
export function reloadAfterFailedLoad({ notify, ...options } = {}) {
    if (!reloadForNewBuild({ reopenCode: true, ...options })) notify?.(LOAD_FAILED_MESSAGE, 'error');
}

/** True once after a reload that should bring the code panel back. */
export function takeReopenCode(storage = globalThis.sessionStorage) {
    if (storage?.getItem(REOPEN_CODE_KEY) !== '1') return false;
    storage.removeItem(REOPEN_CODE_KEY);
    return true;
}

// For tests.
export function resetStaleBuildState() {
    reloading = false;
}
