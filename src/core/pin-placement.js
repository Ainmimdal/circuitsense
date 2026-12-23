/**
 * Pure helpers that make placing pins in the custom component builder
 * forgiving for beginners: snapping a rough click to the centre of the pad
 * under it, finding the pin a click landed on, keeping suggested pins off
 * pins already placed, quick names, and undo history. Nothing here touches
 * the DOM, so it runs under Node.
 */

/** Names printed on most beginner modules, offered as one-click buttons. */
export const QUICK_PIN_NAMES = ['VCC', '5V', '3V3', 'GND', 'OUT', 'IN', 'SIG', 'DATA', 'SDA', 'SCL', 'TX', 'RX'];

const DEFAULT_NAME = /^PIN\d+$/i;

/** True while a pin still has the name Elera gave it (PIN1, PIN2, ...). */
export function hasDefaultName(pin) {
    const name = String(pin?.name || '').trim();
    return !name || DEFAULT_NAME.test(name);
}

/**
 * The pin to select after one is named: the next one that still has a
 * default name, searching forward and wrapping round. -1 when all are named.
 */
export function nextUnnamedPin(pins, from = -1) {
    const list = Array.isArray(pins) ? pins : [];
    for (let step = 1; step <= list.length; step++) {
        const index = (from + step + list.length) % list.length;
        if (hasDefaultName(list[index])) return index;
    }
    return -1;
}

/** Index of the pin nearest to `point` within `radius`, or -1. */
export function pinAt(pins, point, radius) {
    let best = -1;
    let bestDistance = Infinity;
    (pins || []).forEach((pin, index) => {
        const distance = Math.hypot(Number(pin.x) - point.x, Number(pin.y) - point.y);
        if (distance <= radius && distance < bestDistance) {
            best = index;
            bestDistance = distance;
        }
    });
    return best;
}

/**
 * Suggested pins without the ones that sit on a pin already placed (or on
 * an earlier suggestion), so accepting suggestions never stacks two pins.
 */
export function dropOverlapping(candidates, pins, minDistance) {
    const kept = [];
    for (const candidate of candidates || []) {
        const clash = [...(pins || []), ...kept].some(other =>
            Math.hypot(Number(other.x) - candidate.x, Number(other.y) - candidate.y) < minDistance);
        if (!clash) kept.push(candidate);
    }
    return kept;
}

/** How far around a click to look for the pad it was meant for, in image pixels. */
export function snapRadius(width, height) {
    return Math.max(8, Math.min(60, Math.min(width, height) / 12));
}

/**
 * Move a rough click to the centre of the pad, pin or hole under it.
 *
 * Grows the patch of similar colour around the click (within `radius`).
 * A patch that stays well inside that window is a pad, a hole or a ring;
 * its centre of mass is where the pin is (a ring's centre is its middle).
 * A patch that reaches the edge of the window is board or background, so
 * the click stays where it was.
 *
 * @param {Uint8ClampedArray|number[]} pixels RGBA bytes, row by row
 * @returns {{ x: number, y: number, snapped: boolean }}
 */
export function snapToPinCentre(pixels, width, height, point, { radius = snapRadius(width, height), tolerance = 48 } = {}) {
    const stay = { x: point.x, y: point.y, snapped: false };
    if (!(width > 2) || !(height > 2) || !pixels || pixels.length < width * height * 4) return stay;
    const px = Math.round(point.x);
    const py = Math.round(point.y);
    if (px < 1 || py < 1 || px >= width - 1 || py >= height - 1) return stay;
    const r = Math.max(4, Math.round(radius));
    const x0 = Math.max(0, px - r);
    const y0 = Math.max(0, py - r);
    const x1 = Math.min(width - 1, px + r);
    const y1 = Math.min(height - 1, py + r);
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;

    // The clicked colour: the median of the 3x3 patch under the pointer, so a
    // click right on the rim of a pad still takes the pad's colour.
    const reds = [], greens = [], blues = [];
    for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
            const i = ((py + dy) * width + px + dx) * 4;
            if (pixels[i + 3] < 128) continue;
            reds.push(pixels[i]); greens.push(pixels[i + 1]); blues.push(pixels[i + 2]);
        }
    }
    if (reds.length < 5) return stay; // a transparent spot: nothing to snap to
    const median = values => values.sort((a, b) => a - b)[values.length >> 1];
    const sr = median(reds);
    const sg = median(greens);
    const sb = median(blues);
    const limit = tolerance * tolerance;
    const like = (x, y) => {
        const i = (y * width + x) * 4;
        if (pixels[i + 3] < 128) return false;
        const dr = pixels[i] - sr;
        const dg = pixels[i + 1] - sg;
        const db = pixels[i + 2] - sb;
        return dr * dr + dg * dg + db * db <= limit;
    };

    const seen = new Uint8Array(w * h);
    const stack = [px - x0, py - y0];
    seen[(py - y0) * w + px - x0] = 1;
    let area = 0, cx = 0, cy = 0;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    while (stack.length) {
        const ly = stack.pop();
        const lx = stack.pop();
        const x = lx + x0;
        const y = ly + y0;
        // Reaching the window's edge means this is board, not a pad.
        if (lx === 0 || ly === 0 || lx === w - 1 || ly === h - 1) return stay;
        area++; cx += x; cy += y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        for (const [nx, ny] of [[lx + 1, ly], [lx - 1, ly], [lx, ly + 1], [lx, ly - 1]]) {
            const k = ny * w + nx;
            if (seen[k]) continue;
            seen[k] = 1;
            if (like(nx + x0, ny + y0)) stack.push(nx, ny);
        }
    }
    if (area < 6) return stay; // a speck of noise
    const boxArea = (maxX - minX + 1) * (maxY - minY + 1);
    if (area / boxArea < .25) return stay; // a thin wiggle, such as a track or a letter
    const centre = { x: cx / area + .5, y: cy / area + .5 };
    if (Math.hypot(centre.x - point.x, centre.y - point.y) > r * .75) return stay;
    return { x: Math.round(centre.x * 10) / 10, y: Math.round(centre.y * 10) / 10, snapped: true };
}

/**
 * Undo and redo for the pin list. Call `record(state)` with the state as it
 * was just before a change. Changes made in quick succession with the same
 * `key` (arrow-key nudges, typing a name) are undone as one step.
 */
export class PinHistory {
    constructor({ limit = 100, now = () => Date.now(), mergeWindow = 1000 } = {}) {
        this.limit = limit;
        this.now = now;
        this.mergeWindow = mergeWindow;
        this.clear();
    }

    clear() {
        this.past = [];
        this.future = [];
        this.lastKey = null;
        this.lastTime = 0;
    }

    get canUndo() {
        return this.past.length > 0;
    }

    get canRedo() {
        return this.future.length > 0;
    }

    record(state, key = null) {
        const time = this.now();
        const merge = key && key === this.lastKey && time - this.lastTime <= this.mergeWindow && this.past.length;
        this.lastKey = key;
        this.lastTime = time;
        if (merge) return;
        this.past.push(copy(state));
        if (this.past.length > this.limit) this.past.shift();
        this.future = [];
    }

    /** The state to go back to, given the current one; null when there is none. */
    undo(current) {
        if (!this.past.length) return null;
        this.future.push(copy(current));
        this.lastKey = null;
        return this.past.pop();
    }

    redo(current) {
        if (!this.future.length) return null;
        this.past.push(copy(current));
        this.lastKey = null;
        return this.future.pop();
    }
}

function copy(state) {
    return JSON.parse(JSON.stringify(state));
}
