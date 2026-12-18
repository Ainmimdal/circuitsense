// The first-run tour: its steps, when it opens by itself, and the circuits it
// shows. Every picture in the tour is a real schema-4 project drawn by the
// app's own canvas, so the scenes are built here with the same engine the
// toolbar uses (Auto Wire, Clean, lesson steps). Pure, so it runs under Node.
import { getLesson } from '../lessons/catalog.js';
import { PhysicalCircuitStore } from '../physical/circuit-store.js';
import { autoWirePhysicalStore } from '../physical/automation.js';
import { componentRoutingObstacles, routeAllWires, surfaceRoutingObstacles } from '../physical/routing.js';
import { buildLessonSteps, lessonBounds } from '../physical/lessons.js';
import { normalizeEditorPreferences } from '../core/editor-preferences.js';

export const TOUR_SEEN_KEY = 'elera_tour_seen';
export const TOUR_LESSON_ID = 'blink';

export const TOUR_STEPS = Object.freeze([
    Object.freeze({
        id: 'place',
        title: 'Drag parts onto the breadboard',
        body: 'Pick a part from the library on the left and drop it on the breadboard. Its legs snap into the holes, so it always sits where a real one would.',
    }),
    Object.freeze({
        id: 'wire',
        title: 'Let Auto Wire connect them',
        body: 'Press Auto Wire and Elera runs a wire from each part to the right Arduino pin, adding a resistor where an LED needs one. It never moves your parts.',
    }),
    Object.freeze({
        id: 'tidy',
        title: 'Spot tidy wires and messy ones',
        body: 'Tidy wires run in straight lines with square corners, never cross each other and never pass over a part. If yours look tangled, press Clean and Elera reroutes them.',
    }),
    Object.freeze({
        id: 'learn',
        title: 'Learn one step at a time',
        body: 'Open Learn to build a finished circuit step by step. Each step shows where the next part or wire goes and is checked as you do it.',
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

// ---- The tour's circuits ----------------------------------------------------

// A store of its own: never saved, routed on the spot, so the tour can run
// the real toolbar commands without touching the student's circuit.
function scratchStore(project) {
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    store.save = () => {};
    store.importProject(structuredClone(project));
    return store;
}

function withoutWires(project, keepComponent = () => true) {
    return { ...structuredClone(project), components: project.components.filter(keepComponent).map(item => structuredClone(item)), wires: [] };
}

// Lessons put the Uno under the breadboard; the tour's picture is wide, so the
// same circuit is shown with the Uno moved to the breadboard's left.
export function besideBoard(project, boardId = 'uno', gap = 16) {
    const moved = structuredClone(project);
    const board = moved.components.find(component => component.id === boardId);
    const surface = surfaceRoutingObstacles(moved, { margin: 0 })[0];
    const box = componentRoutingObstacles(moved, { margin: 0 }).find(item => item.id === boardId);
    if (!board || !surface || !box || board.placement?.type !== 'free') return moved;
    const { x, y } = board.placement.position;
    board.placement.position = {
        x: x + (surface.left - gap - box.right),
        y: y + ((surface.top + surface.bottom) / 2 - (box.top + box.bottom) / 2),
    };
    return moved;
}

function routeLength(points) {
    return points.slice(1).reduce((total, point, index) => total + Math.hypot(point.x - points[index].x, point.y - points[index].y), 0);
}

// What a beginner drawing wires by hand often ends up with: the same
// connections as Auto Wire's, but straight across the board, over the LED and
// over each other. Real wire objects with manual routes, drawn by the canvas.
export function messyWiring(project, partId = 'led') {
    const messy = structuredClone(project);
    const part = componentRoutingObstacles(project, { margin: 0 }).find(box => box.id === partId);
    if (!part) return messy;
    const centre = { x: (part.left + part.right) / 2, y: (part.top + part.bottom) / 2 };
    const routes = routeAllWires(project);
    const longest = [...messy.wires]
        .filter(wire => routes.get(wire.id))
        .sort((a, b) => routeLength(routes.get(b.id)) - routeLength(routes.get(a.id)) || a.id.localeCompare(b.id))
        .slice(0, 2);
    longest.forEach((wire, index) => {
        const points = routes.get(wire.id);
        const from = points[0];
        const side = index === 0 ? -1 : 1;
        wire.route = {
            mode: 'manual',
            waypoints: [
                { x: centre.x + side * 22, y: (from.y + centre.y) / 2 },
                { x: centre.x - side * 4, y: centre.y - 3 },
            ],
        };
    });
    return messy;
}

// What Clean does in the app: every wire back to automatic routing.
export function cleanWiring(project) {
    const store = scratchStore(project);
    store.transaction('clean-wire-routes', draft => {
        for (const wire of draft.wires) wire.route = { mode: 'auto', waypoints: [] };
    });
    return structuredClone(store.project);
}

/**
 * The real project states each tour step switches between. `frames` are shown
 * in order (the last one is the step's finished picture); `fit` frames every
 * state of a step the same way so parts do not jump as the picture changes.
 */
export function buildTourScenes({ lesson = getLesson(TOUR_LESSON_ID), preferences = normalizeEditorPreferences() } = {}) {
    const target = besideBoard(lesson.build());
    const isBoard = component => component.id === 'uno';
    const led = target.components.find(component => component.definitionId === 'led');

    // The student's own build: the board, then an LED dropped into the breadboard.
    const empty = withoutWires(target, isBoard);
    const placed = withoutWires(target, component => isBoard(component) || component === led);

    const store = scratchStore(placed);
    const result = autoWirePhysicalStore(store, { preferences });
    if (result.status !== 'success') throw new Error(`Tour Auto Wire failed: ${result.status}`);
    const wired = structuredClone(store.project);
    const messy = messyWiring(wired, led.id);
    const tidy = cleanWiring(messy);

    const steps = buildLessonSteps(target);
    const lessonFrames = steps.map((step, index) => {
        const reached = new Set(steps.slice(0, index + 1).map(item => item.id));
        return {
            project: {
                ...structuredClone(target),
                surfaces: target.surfaces.filter(item => reached.has(item.id)),
                components: target.components.filter(item => reached.has(item.id)),
                wires: target.wires.filter(item => reached.has(item.id)),
            },
            highlight: step.kind === 'surface' ? null : step.id,
            caption: `Step ${index + 1} of ${steps.length}: ${step.title}`,
        };
    });

    const added = wired.components.length - placed.components.length;
    const wiresAdded = `${wired.wires.length} ${plural(wired.wires.length, 'wire')}${added ? ` and ${added === 1 ? 'a resistor' : `${added} parts`}` : ''}`;

    const scenes = {
        place: {
            fit: wired,
            frames: [
                { project: empty, caption: 'An Arduino Uno and an empty breadboard' },
                { project: placed, highlight: led.id, caption: 'The LED\'s two legs sit in breadboard holes' },
            ],
        },
        wire: {
            fit: wired,
            frames: [
                { project: placed, caption: 'Before: nothing is connected yet' },
                { project: wired, tool: 'autoWire', caption: `After Auto Wire: ${wiresAdded} added` },
            ],
        },
        tidy: {
            fit: wired,
            frames: [
                { project: messy, view: 'messy', caption: wiringCaption('Messy', messy, led.id) },
                { project: tidy, view: 'tidy', tool: 'clean', caption: wiringCaption('After Clean', tidy, led.id) },
            ],
        },
        learn: { fit: target, frames: lessonFrames, title: lesson.title },
        code: {
            fit: target,
            frames: [
                { project: target, simulation: { [led.id]: { value: false } }, caption: 'Running: LED off' },
                { project: target, simulation: { [led.id]: { value: true, brightness: 1 } }, caption: 'Running: LED on' },
            ],
            code: sketchExcerpt(lesson.code),
        },
    };
    for (const scene of Object.values(scenes)) scene.bounds = sceneBounds(scene.frames.map(frame => frame.project));
    return scenes;
}

// One frame for every picture of a step, snug around the parts and every
// wire the canvas draws, so nothing jumps or falls off the edge between frames.
export function sceneBounds(projects, padding = 4) {
    const boxes = projects.map(project => lessonBounds(project, padding)).filter(Boolean);
    const points = projects.flatMap(project => projectRoutes(project).flat());
    const xs = [...boxes.flatMap(box => [box.x, box.x + box.width]), ...points.flatMap(point => [point.x - padding, point.x + padding])];
    const ys = [...boxes.flatMap(box => [box.y, box.y + box.height]), ...points.flatMap(point => [point.y - padding, point.y + padding])];
    if (!xs.length) return null;
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function plural(count, word) {
    return count === 1 ? word : `${word}s`;
}

// Says what the student should notice, from the routes the canvas really draws.
export function wiringCaption(prefix, project, partId) {
    const routes = projectRoutes(project);
    const crossings = polylineCrossings(routes).length;
    const box = componentRoutingObstacles(project, { margin: 0 }).find(item => item.id === partId);
    const over = box ? routes.filter(points => polylineCrossesBox(points, box)).length : 0;
    if (!crossings && !over) return `${prefix}: no wires cross and none runs over a part`;
    const parts = [];
    if (crossings) parts.push(`wires cross ${crossings} ${plural(crossings, 'time')}`);
    if (over) parts.push(`${over} ${plural(over, 'wire')} ${over === 1 ? 'runs' : 'run'} over the LED`);
    return `${prefix}: ${parts.join(', ')}`;
}

// The part of the sketch that makes the LED blink: loop() to the end.
export function sketchExcerpt(code) {
    const lines = String(code || '').split('\n');
    const start = lines.findIndex(line => /^void loop\(/.test(line));
    // Trailing comments are dropped so the lines fit beside the picture.
    return (start >= 0 ? lines.slice(start) : lines).map(line => line.replace(/\s*\/\/.*$/, '')).join('\n').trimEnd();
}

// ---- Checks on the drawn wires -----------------------------------------------

// The routes the canvas draws for a project, as polylines.
export function projectRoutes(project) {
    return [...routeAllWires(project).values()];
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

// True when a wire runs across the part: a segment that enters the box from
// outside and leaves it again, rather than one that ends at a leg inside it.
export function polylineCrossesBox(points, box) {
    const inside = point => point.x > box.left && point.x < box.right && point.y > box.top && point.y < box.bottom;
    const edges = [
        [{ x: box.left, y: box.top }, { x: box.right, y: box.top }], [{ x: box.right, y: box.top }, { x: box.right, y: box.bottom }],
        [{ x: box.right, y: box.bottom }, { x: box.left, y: box.bottom }], [{ x: box.left, y: box.bottom }, { x: box.left, y: box.top }],
    ];
    return segments(points).some(([start, end]) => !inside(start) && !inside(end)
        && edges.filter(([a, b]) => segmentIntersection(start, end, a, b)).length >= 2);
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

function round(value, places = 2) {
    const factor = 10 ** places;
    return Math.round(value * factor) / factor;
}
