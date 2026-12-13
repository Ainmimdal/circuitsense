// The first-run tour: its steps, when it opens by itself, and the little
// demo circuit it animates. Pure data and geometry, so it runs under Node.
import { BREADBOARD, breadboardHoles } from '../breadboard-model.js';

export const TOUR_SEEN_KEY = 'elera_tour_seen';

export const TOUR_STEPS = Object.freeze([
    Object.freeze({
        id: 'place',
        title: 'Drag parts onto the breadboard',
        body: 'Pick a part from the library on the left and drop it on the breadboard. Its legs snap into the holes, so it always sits where a real one would.',
    }),
    Object.freeze({
        id: 'wire',
        title: 'Let Auto Wire connect them',
        body: 'Press Auto Wire and Elera runs a wire from each part to the right Arduino pin. It never moves your parts, and Undo takes the wires back.',
    }),
    Object.freeze({
        id: 'tidy',
        title: 'Spot tidy wires and messy ones',
        body: 'Tidy wires run in straight lines with square corners, never cross each other and never pass over a part. If yours look tangled, press Clean and Elera reroutes them.',
    }),
    Object.freeze({
        id: 'learn',
        title: 'Learn one step at a time',
        body: 'Open Learn to build a finished circuit step by step. A faded part shows where the next piece goes, and each step is checked as you do it.',
    }),
    Object.freeze({
        id: 'code',
        title: 'Write code and press Run',
        body: 'Open Code to write an Arduino sketch, then press Run. It runs on the circuit you built, right in your browser, so you can watch the LED blink.',
    }),
]);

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

// ---- Demo scene, in stage pixels (1 px = 1 Wokwi px = 1/96 inch) ----------

export const STAGE = Object.freeze({ width: 640, height: 250 });

const WOKWI_PX_PER_MM = 96 / 25.4;
export const BREADBOARD_SCALE = WOKWI_PX_PER_MM / BREADBOARD.pxPerMm;

export const SCENE = Object.freeze({
    arduino: Object.freeze({ x: 8, y: 40 }),
    breadboard: Object.freeze({
        x: 310,
        y: 26,
        width: BREADBOARD.width * BREADBOARD_SCALE,
        height: BREADBOARD.height * BREADBOARD_SCALE,
    }),
});

export function holePoint(name) {
    const hole = breadboardHoles.find(candidate => candidate.name === name);
    if (!hole) throw new Error(`No breadboard hole ${name}`);
    return {
        x: round(SCENE.breadboard.x + hole.x * BREADBOARD_SCALE),
        y: round(SCENE.breadboard.y + hole.y * BREADBOARD_SCALE),
    };
}

// Header pin positions from the Wokwi Uno drawing.
const UNO_PINS = { 13: { x: 125, y: 9 }, 'GND.1': { x: 115.5, y: 9 } };

export function arduinoPinPoint(name) {
    const pin = UNO_PINS[name];
    return { x: SCENE.arduino.x + pin.x, y: SCENE.arduino.y + pin.y };
}

// The LED is flipped so its anode leg sits in column 13, next to the resistor.
const LED_ANODE = holePoint('F13');
const RESISTOR_LEFT = holePoint('G7');
const RESISTOR_PITCH_SCALE = (holePoint('G13').x - RESISTOR_LEFT.x) / 58.8;

export const PARTS = Object.freeze({
    led: Object.freeze({
        x: round(LED_ANODE.x - 15),
        y: round(LED_ANODE.y - 42),
        width: 40,
        height: 50,
        holes: ['F13', 'F14'],
        // The dome and rim of the drawing, without its legs.
        body: Object.freeze({ x: round(LED_ANODE.x - 13), y: round(LED_ANODE.y - 40), width: 26, height: 30 }),
    }),
    resistor: Object.freeze({
        x: RESISTOR_LEFT.x,
        y: round(RESISTOR_LEFT.y - 5.65 * RESISTOR_PITCH_SCALE),
        scale: round(RESISTOR_PITCH_SCALE, 4),
        holes: ['G7', 'G13'],
    }),
});

const PIN_13 = arduinoPinPoint('13');
const GND = arduinoPinPoint('GND.1');
const J7 = holePoint('J7');
const I14 = holePoint('I14');

// Both versions of each wire have the same number of points so one can melt into the other.
export const WIRES = Object.freeze([
    Object.freeze({
        id: 'signal',
        label: 'Pin 13 to the resistor',
        color: '#4caf50',
        tidy: [PIN_13, { x: PIN_13.x, y: 18 }, { x: 296, y: 18 }, { x: 296, y: J7.y }, J7],
        messy: [PIN_13, { x: 210, y: 150 }, { x: 360, y: 70 }, { x: 420, y: 215 }, J7],
    }),
    Object.freeze({
        id: 'ground',
        label: 'GND to the LED',
        color: '#5c7cfa',
        tidy: [GND, { x: GND.x, y: 10 }, { x: 302, y: 10 }, { x: 302, y: I14.y }, I14],
        messy: [GND, { x: 250, y: 210 }, { x: 470, y: 105 }, { x: 430, y: 175 }, I14],
    }),
]);

// ---- Geometry helpers -----------------------------------------------------

export function easeInOutCubic(t) {
    return t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

export function lerpPolyline(from, to, t) {
    if (from.length !== to.length) throw new Error('Polylines must have the same number of points');
    return from.map((point, index) => ({
        x: point.x + (to[index].x - point.x) * t,
        y: point.y + (to[index].y - point.y) * t,
    }));
}

// An SVG path through the points, with each corner rounded by up to `radius`.
export function polylinePath(points, radius = 0) {
    if (!points.length) return '';
    let path = `M${fmt(points[0].x)} ${fmt(points[0].y)}`;
    for (let index = 1; index < points.length - 1; index++) {
        const [previous, corner, next] = [points[index - 1], points[index], points[index + 1]];
        const into = distance(previous, corner), out = distance(corner, next);
        const r = Math.min(radius, into / 2, out / 2);
        if (r < .01) {
            path += ` L${fmt(corner.x)} ${fmt(corner.y)}`;
            continue;
        }
        const start = towards(corner, previous, r / into), end = towards(corner, next, r / out);
        path += ` L${fmt(start.x)} ${fmt(start.y)} Q${fmt(corner.x)} ${fmt(corner.y)} ${fmt(end.x)} ${fmt(end.y)}`;
    }
    const last = points[points.length - 1];
    return `${path} L${fmt(last.x)} ${fmt(last.y)}`;
}

// Where segments of different wires cross. Wires that only touch at a shared
// end are not counted, which is how two wires meet at one pin.
export function polylineCrossings(lines) {
    const crossings = [];
    for (let a = 0; a < lines.length; a++) {
        for (let b = a + 1; b < lines.length; b++) {
            for (const [p1, p2] of segments(lines[a])) {
                for (const [q1, q2] of segments(lines[b])) {
                    const hit = segmentIntersection(p1, p2, q1, q2);
                    if (hit) crossings.push(hit);
                }
            }
        }
    }
    return crossings;
}

// True when any segment of the wire passes through the rectangle.
export function polylineCrossesRect(points, rect) {
    return segments(points).some(([start, end]) => segmentHitsRect(start, end, rect));
}

export function isOrthogonal(points) {
    return segments(points).every(([start, end]) => Math.abs(start.x - end.x) < 1e-6 || Math.abs(start.y - end.y) < 1e-6);
}

function segments(points) {
    return points.slice(1).map((point, index) => [points[index], point]);
}

function segmentIntersection(p1, p2, q1, q2) {
    const r = { x: p2.x - p1.x, y: p2.y - p1.y };
    const s = { x: q2.x - q1.x, y: q2.y - q1.y };
    const denominator = r.x * s.y - r.y * s.x;
    if (Math.abs(denominator) < 1e-9) return null;
    const qp = { x: q1.x - p1.x, y: q1.y - p1.y };
    const t = (qp.x * s.y - qp.y * s.x) / denominator;
    const u = (qp.x * r.y - qp.y * r.x) / denominator;
    const inside = value => value > 1e-6 && value < 1 - 1e-6;
    return inside(t) && inside(u) ? { x: round(p1.x + t * r.x), y: round(p1.y + t * r.y) } : null;
}

function segmentHitsRect(start, end, rect) {
    const inRect = point => point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
    if (inRect(start) || inRect(end)) return true;
    const corners = [
        { x: rect.x, y: rect.y }, { x: rect.x + rect.width, y: rect.y },
        { x: rect.x + rect.width, y: rect.y + rect.height }, { x: rect.x, y: rect.y + rect.height },
    ];
    return corners.some((corner, index) => segmentIntersection(start, end, corner, corners[(index + 1) % 4]));
}

function distance(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
}

function towards(from, to, fraction) {
    return { x: from.x + (to.x - from.x) * fraction, y: from.y + (to.y - from.y) * fraction };
}

function round(value, places = 2) {
    const factor = 10 ** places;
    return Math.round(value * factor) / factor;
}

function fmt(value) {
    return String(round(value));
}
