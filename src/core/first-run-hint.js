// The status line shown on an empty canvas. On narrow screens the parts
// library is folded away behind the plug button, so dragging from it is not
// the first thing a beginner can do.
export const LIBRARY_RAIL_MEDIA = '(max-width: 900px)';

export function firstRunHint(libraryFolded) {
    return libraryFolded
        ? 'Tap the plug button to add your first part'
        : 'Drag a component onto the canvas to begin';
}
