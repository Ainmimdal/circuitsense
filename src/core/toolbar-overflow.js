// Which header items fold away (into the More and Wire mode menus) when the
// header runs out of room. The app measures the header for real; this module
// only fixes the order the items fold in and finds the fewest folds that fit,
// so it runs under Node without a DOM.

// Each entry is a class set on the header. Level n applies the first n of them.
// Everything a fold hides stays reachable from the More menu.
export const TOOLBAR_FOLDS = Object.freeze([
    'fold-subtitle', // the tagline beside the logo
    'fold-files', // Export, Import, Share, Parts
    'fold-modes', // Ortho/Free and Snap move into the Wire mode menu
    'fold-routes', // Clean and Reset wires
    'fold-circuit', // Auto Wire and Auto Layout
    'fold-workspace', // Delete all and AI
    'fold-projects', // Projects
    'fold-logo-text', // the word "elera" beside the logo mark
    'fold-save', // Save (Undo and Redo stay; Save moves into More)
    'fold-code', // Code
    'fold-labels', // the Wire mode and More menus show only their icons
    'fold-learn-label', // Learn shows only its icon
]);

function clampLevel(level, max) {
    const whole = Math.trunc(Number(level) || 0);
    return Math.min(Math.max(whole, 0), max);
}

export function foldClassesFor(level, folds = TOOLBAR_FOLDS) {
    return folds.slice(0, clampLevel(level, folds.length));
}

// Smallest level at which `fits(level)` is true, assuming folding more never
// makes things wider. The walk starts from the level in use, so a resize
// usually costs one or two measurements. When nothing fits, the last level is
// the best there is.
export function findFoldLevel({ current = 0, max = TOOLBAR_FOLDS.length, fits }) {
    let level = clampLevel(current, max);
    if (fits(level)) {
        while (level > 0 && fits(level - 1)) level -= 1;
        return level;
    }
    while (level < max) {
        level += 1;
        if (fits(level)) return level;
    }
    return max;
}
