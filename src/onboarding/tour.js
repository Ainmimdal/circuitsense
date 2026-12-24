// The first-run tour: its steps, when it opens by itself, and where the
// spotlight and its tooltip go. Pure data and geometry, so it runs under Node.

export const TOUR_SEEN_KEY = 'elera_tour_seen';

// Each step points at real controls through their `data-tour` names. The
// first name that is on screen wins, so a step still has something to light
// up when a narrow window folds a button into the More menu. `folded` is
// added to the text when the spotlight had to fall back to a later name.
// Names inside the canvas (zoom, controls) are found through its shadow root.
// `demo` names a small looping picture in the card for controls that are a
// gesture rather than a button (see src/components/tour-demos.js).
export const TOUR_STEPS = Object.freeze([
    Object.freeze({
        id: 'parts',
        targets: ['library', 'library-rail'],
        title: 'Your parts library',
        body: 'Every part lives here: boards, LEDs, resistors, buttons, sensors and more. Drag one onto the canvas, or click it to drop it in.',
        folded: 'On a small screen, this button opens the library.',
    }),
    Object.freeze({
        id: 'canvas',
        targets: ['canvas'],
        title: 'Build on the canvas',
        body: 'Parts snap into the breadboard holes, just like the real thing. Drag a part to move it somewhere else.',
    }),
    Object.freeze({
        id: 'wire',
        targets: ['canvas'],
        demo: 'wire',
        title: 'Draw a wire, with bends',
        body: 'Click a pin, then click another pin to join them. On the way, click empty space to add a bend. Esc or a right-click cancels the wire.',
    }),
    Object.freeze({
        id: 'reshape',
        targets: ['canvas'],
        demo: 'reshape',
        title: 'Reshape a finished wire',
        body: 'Double-click a wire to add a bend point, then drag the point where you want it. Double-click or right-click a point to remove it.',
    }),
    Object.freeze({
        id: 'colour',
        targets: ['canvas'],
        demo: 'colour',
        title: 'Wire colours',
        body: 'New wires pick a colour for you: black for ground, red for power. Click a wire to select it and choose another colour from the swatches.',
    }),
    Object.freeze({
        id: 'select',
        targets: ['canvas'],
        demo: 'select',
        title: 'Select, rotate and delete',
        body: 'Click a part to select it. Drag a box over empty space, or hold Shift, to pick several. R rotates, Delete removes, Ctrl+Z undoes.',
    }),
    Object.freeze({
        id: 'view',
        targets: ['zoom'],
        demo: 'pan',
        title: 'Zoom and move around',
        body: 'Scroll or pinch to zoom, or use + and −. To pan, hold Space and drag, or drag empty canvas with one finger. Fit brings the whole circuit back into view.',
    }),
    Object.freeze({
        id: 'controls',
        targets: ['controls'],
        title: 'Forgot a shortcut?',
        body: 'Open Controls any time for the full list of mouse and keyboard controls, and what the coloured dots on the breadboard mean.',
    }),
    Object.freeze({
        id: 'auto-wire',
        targets: ['auto-wire', 'more'],
        title: 'Auto Wire',
        body: 'Not sure where the wires go? Auto Wire connects each part to the right Arduino pin. It never moves your parts, and Undo takes it back.',
        folded: 'On this screen size it is in the More menu.',
    }),
    Object.freeze({
        id: 'auto-layout',
        targets: ['auto-layout', 'more'],
        title: 'Auto Layout or Auto Wire?',
        body: 'Auto Layout moves your parts into neat places on the breadboard, then wires them. Pick Auto Wire to keep parts where you put them, and Auto Layout to let Elera place them.',
        folded: 'On this screen size it is in the More menu.',
    }),
    Object.freeze({
        id: 'clean',
        targets: ['clean', 'more'],
        title: 'Clean up messy wires',
        body: 'If wires cross each other or run over parts, Clean reroutes them into tidy lines. Your connections stay exactly the same.',
        folded: 'On this screen size it is in the More menu.',
    }),
    Object.freeze({
        id: 'checks',
        targets: ['checks'],
        title: 'Checked as you build',
        body: 'This bar spots problems as you work, like a wire that goes nowhere or two parts in the same hole. Click it to see the list and which part each one means.',
    }),
    Object.freeze({
        id: 'code',
        targets: ['code', 'more'],
        title: 'Write code and press Run',
        body: 'Open Code to write an Arduino sketch, then run it on the circuit you built, right in your browser.',
        folded: 'On this screen size it is in the More menu.',
    }),
    Object.freeze({
        id: 'ai',
        targets: ['ai', 'more'],
        title: 'Ask the AI assistant',
        body: 'Describe a circuit or ask a question. The assistant can place and wire parts for you, and you choose whether it asks before changing your circuit.',
        folded: 'On this screen size it is in the More menu.',
    }),
    Object.freeze({
        id: 'learn',
        targets: ['learn', 'more'],
        title: 'Learn step by step',
        body: 'New to electronics? Learn walks you through building real circuits one part at a time and checks each step for you.',
        folded: 'On this screen size it is in the More menu.',
    }),
    Object.freeze({
        id: 'help',
        targets: ['help', 'more'],
        title: 'See this tour again',
        body: 'Press this button any time to replay the tour.',
        folded: 'Quick tour in the More menu replays it.',
    }),
]);

export const TOUR_DEMOS = Object.freeze(['wire', 'reshape', 'colour', 'select', 'pan']);

// A share link already opens a circuit, and someone with parts on the canvas
// has used Elera before; neither needs the tour pushed at them.
export function shouldAutoShowTour({ storage, hash = '', hasWork = false } = {}) {
    if (hasWork || /^#[ps]=/.test(hash)) return false;
    try {
        return storage?.getItem(TOUR_SEEN_KEY) !== '1';
    } catch {
        // Storage that cannot be read would show the tour on every visit.
        return false;
    }
}

export function markTourSeen(storage) {
    try {
        storage?.setItem(TOUR_SEEN_KEY, '1');
    } catch {
        // Private windows may refuse; the tour simply shows again next time.
    }
}

// ---- Spotlight geometry ----------------------------------------------------

// True when enough of the box is inside the viewport to point at.
export function isOnScreen(rect, viewport) {
    if (!rect || rect.width < 2 || rect.height < 2) return false;
    const width = Math.min(rect.left + rect.width, viewport.width) - Math.max(rect.left, 0);
    const height = Math.min(rect.top + rect.height, viewport.height) - Math.max(rect.top, 0);
    return width >= Math.min(rect.width, 8) && height >= Math.min(rect.height, 8);
}

// Picks the first candidate box that is on screen. `candidates` are
// [{ name, rect }] in the step's order; returns { name, rect, folded } or null.
export function pickTarget(candidates, viewport) {
    const index = candidates.findIndex(candidate => isOnScreen(candidate.rect, viewport));
    if (index < 0) return null;
    return { ...candidates[index], folded: index > 0 };
}

// The lit cutout: the target grown by `padding`, kept inside the viewport.
export function spotlightRect(rect, viewport, padding = 6) {
    const left = Math.max(rect.left - padding, 2);
    const top = Math.max(rect.top - padding, 2);
    const right = Math.min(rect.left + rect.width + padding, viewport.width - 2);
    const bottom = Math.min(rect.top + rect.height + padding, viewport.height - 2);
    return { left, top, width: Math.max(right - left, 0), height: Math.max(bottom - top, 0) };
}

// Where the tooltip goes beside the spotlight. It tries below, above, right
// and left in that order and takes the first side with room; with no room
// anywhere (a target that fills the screen) it sits inside the target, at its
// bottom. `arrow` is the arrow's offset along the touching edge.
export function placeTooltip(hole, size, viewport, gap = 14, margin = 10) {
    const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));
    const centreX = hole.left + hole.width / 2;
    const centreY = hole.top + hole.height / 2;
    const fitsX = x => x >= margin && x + size.width <= viewport.width - margin;
    const fitsY = y => y >= margin && y + size.height <= viewport.height - margin;
    const alongX = () => clamp(centreX - size.width / 2, margin, viewport.width - margin - size.width);
    const alongY = () => clamp(centreY - size.height / 2, margin, viewport.height - margin - size.height);

    const options = [
        { side: 'bottom', y: hole.top + hole.height + gap, x: alongX },
        { side: 'top', y: hole.top - gap - size.height, x: alongX },
        { side: 'right', x: hole.left + hole.width + gap, y: alongY },
        { side: 'left', x: hole.left - gap - size.width, y: alongY },
    ];
    for (const option of options) {
        const vertical = option.side === 'bottom' || option.side === 'top';
        const x = vertical ? option.x() : option.x;
        const y = vertical ? option.y : option.y();
        if (!fitsX(x) || !fitsY(y)) continue;
        const arrow = vertical
            ? clamp(centreX - x, 18, size.width - 18)
            : clamp(centreY - y, 18, size.height - 18);
        return { side: option.side, x: round(x), y: round(y), arrow: round(arrow) };
    }
    return {
        side: 'inside',
        x: round(alongX()),
        y: round(clamp(hole.top + hole.height - size.height - margin * 2, margin, viewport.height - margin - size.height)),
        arrow: 0,
    };
}

function round(value) {
    return Math.round(value * 100) / 100;
}
