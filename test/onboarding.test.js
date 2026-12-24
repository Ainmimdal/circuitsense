import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
    TOUR_DEMOS, TOUR_SEEN_KEY, TOUR_STEPS, isOnScreen, markTourSeen, pickTarget, placeTooltip, shouldAutoShowTour, spotlightRect,
} from '../src/onboarding/tour.js';

const viewport = { width: 1280, height: 800 };
const rect = (left, top, width, height) => ({ left, top, width, height });

function memoryStorage(initial = {}) {
    const values = new Map(Object.entries(initial));
    return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
}

test('the tour points at the real controls a beginner needs first, briefly', () => {
    assert.deepEqual(TOUR_STEPS.map(step => step.id), [
        'parts', 'canvas', 'wire', 'reshape', 'colour', 'select', 'view', 'controls',
        'auto-wire', 'auto-layout', 'clean', 'checks', 'code', 'ai', 'learn', 'help',
    ]);
    for (const step of TOUR_STEPS) {
        assert.ok(step.targets.length >= 1, step.id);
        assert.ok(step.title.length <= 40, step.id);
        assert.ok(step.body.split(/\s+/).length <= 35, `${step.id} body is too long to read at a glance`);
        if (step.targets.length > 1) assert.ok(step.folded, `${step.id} explains where its control went`);
    }
});

test('every target the tour names exists in the app', () => {
    const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
    const app = read('../src/circuit-app.js');
    // The canvas keeps its own controls in its shadow root; the tour looks there
    // because the app marks <circuit-canvas> as a tour host.
    const markup = app + read('../src/components/circuit-canvas.js');
    assert.match(app, /<circuit-canvas data-tour-host/);
    const names = new Set(TOUR_STEPS.flatMap(step => step.targets));
    for (const name of names) {
        assert.equal(markup.split(`data-tour="${name}"`).length - 1, 1, `exactly one data-tour="${name}" in the app and canvas`);
    }
});

test('the canvas controls are all covered, gestures with a picture', () => {
    const text = TOUR_STEPS.map(step => `${step.title} ${step.body}`).join(' ');
    for (const control of [/bend/i, /drag the point/i, /colour/i, /Shift/, /rotates/, /Delete/, /Ctrl\+Z/, /zoom/i, /pan/i, /Fit/, /Esc/]) {
        assert.match(text, control);
    }
    const demos = TOUR_STEPS.filter(step => step.demo).map(step => step.demo);
    assert.deepEqual([...demos].sort(), [...TOUR_DEMOS].sort(), 'every picture is used once');
    const pictures = readFileSync(new URL('../src/components/tour-demos.js', import.meta.url), 'utf8');
    for (const demo of TOUR_DEMOS) assert.match(pictures, new RegExp(`\\b${demo}: ${demo}Demo\\b`), demo);
});

test('the tour opens by itself once, on a fresh canvas only', () => {
    const storage = memoryStorage();
    assert.equal(shouldAutoShowTour({ storage }), true);
    assert.equal(shouldAutoShowTour({ storage, hasWork: true }), false, 'someone with parts on the canvas is not new');
    assert.equal(shouldAutoShowTour({ storage, hash: '#p=abc' }), false, 'a share link opens a circuit instead');
    assert.equal(shouldAutoShowTour({ storage, hash: '#s=0123456789abcdef' }), false);
    markTourSeen(storage);
    assert.equal(storage.getItem(TOUR_SEEN_KEY), '1');
    assert.equal(shouldAutoShowTour({ storage }), false);
});

test('storage that refuses access never traps the student in the tour', () => {
    const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
    assert.equal(shouldAutoShowTour({ storage: broken }), false);
    assert.doesNotThrow(() => markTourSeen(broken));
    assert.equal(shouldAutoShowTour({ storage: null }), true);
});

test('a control folded away or slid off screen is skipped for the next one', () => {
    assert.equal(isOnScreen(rect(0, 0, 0, 0), viewport), false, 'display: none');
    assert.equal(isOnScreen(rect(-320, 52, 310, 700), viewport), false, 'the library slid off to the left');
    assert.equal(isOnScreen(rect(10, 64, 34, 34), viewport), true);

    const picked = pickTarget([
        { name: 'auto-wire', rect: rect(0, 0, 0, 0) },
        { name: 'more', rect: rect(600, 10, 80, 30) },
    ], viewport);
    assert.equal(picked.name, 'more');
    assert.equal(picked.folded, true);
    assert.equal(pickTarget([{ name: 'clean', rect: rect(500, 10, 70, 30) }], viewport).folded, false);
    assert.equal(pickTarget([{ name: 'clean', rect: null }], viewport), null);
});

test('the spotlight pads its target but stays inside the window', () => {
    assert.deepEqual(spotlightRect(rect(100, 100, 50, 20), viewport), rect(94, 94, 62, 32));
    assert.deepEqual(spotlightRect(rect(0, 0, 1280, 800), viewport), rect(2, 2, 1276, 796));
});

test('the card sits beside the lit control with its arrow pointing at it', () => {
    const size = { width: 330, height: 180 };
    const button = spotlightRect(rect(900, 10, 90, 32), viewport);
    const below = placeTooltip(button, size, viewport);
    assert.equal(below.side, 'bottom');
    assert.ok(below.y > button.top + button.height);
    assert.ok(Math.abs(below.x + below.arrow - (button.left + button.width / 2)) < 1, 'arrow under the button');

    const bar = spotlightRect(rect(276, 766, 1004, 34), viewport);
    assert.equal(placeTooltip(bar, size, viewport).side, 'top');

    const library = spotlightRect(rect(0, 52, 276, 748), viewport);
    const beside = placeTooltip(library, size, viewport);
    assert.equal(beside.side, 'right');
    assert.ok(beside.x >= library.left + library.width);

    const corner = placeTooltip(spotlightRect(rect(1240, 10, 30, 30), viewport), size, viewport);
    assert.ok(corner.x + size.width <= viewport.width - 10, 'never runs off the right edge');

    const canvas = spotlightRect(rect(0, 52, 1280, 748), viewport);
    const inside = placeTooltip(canvas, size, viewport);
    assert.equal(inside.side, 'inside', 'a target that fills the window keeps the card on top of it');
    assert.ok(inside.y + size.height <= viewport.height);
});
