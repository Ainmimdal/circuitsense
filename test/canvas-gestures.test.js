import test from 'node:test';
import assert from 'node:assert/strict';

import { TOUCH_PAN_THRESHOLD, hasMovedEnough, panCamera, pinchCamera, spaceCanPan } from '../src/editor/canvas-gestures.js';

const LIMITS = { pixelsPerMillimetre: 5.2, minZoom: 0.42, maxZoom: 2.5 };
const camera = { zoom: 1, panX: 36, panY: 28 };
const toWorld = (point, cam) => ({
    x: (point.x - cam.panX) / (LIMITS.pixelsPerMillimetre * cam.zoom),
    y: (point.y - cam.panY) / (LIMITS.pixelsPerMillimetre * cam.zoom),
});

test('a touch is a tap until the finger really moves', () => {
    const start = { x: 100, y: 100 };
    assert.equal(hasMovedEnough(start, { x: 103, y: 104 }), false, 'a shaky tap still taps');
    assert.equal(hasMovedEnough(start, { x: 100 + TOUCH_PAN_THRESHOLD, y: 100 }), true);
});

test('dragging pans by exactly the distance moved', () => {
    assert.deepEqual(panCamera(camera, { x: 10, y: 10 }, { x: 70, y: -20 }), { panX: 96, panY: -2 });
});

test('pinching apart zooms in around the point between the fingers', () => {
    const from = [{ x: 200, y: 300 }, { x: 300, y: 300 }];
    const to = [{ x: 150, y: 300 }, { x: 350, y: 300 }];
    const next = pinchCamera(camera, from, to, LIMITS);
    assert.equal(next.zoom, 2);
    const mid = { x: 250, y: 300 };
    const before = toWorld(mid, camera);
    const after = toWorld(mid, next);
    assert.ok(Math.abs(before.x - after.x) < 1e-9 && Math.abs(before.y - after.y) < 1e-9, 'the circuit under the fingers stays put');
});

test('two fingers moving together pan, and the zoom stays inside its limits', () => {
    const from = [{ x: 200, y: 300 }, { x: 300, y: 300 }];
    const moved = pinchCamera(camera, from, [{ x: 240, y: 330 }, { x: 340, y: 330 }], LIMITS);
    assert.equal(moved.zoom, 1);
    assert.equal(moved.panX, camera.panX + 40);
    assert.equal(moved.panY, camera.panY + 30);
    assert.equal(pinchCamera(camera, from, [{ x: 0, y: 0 }, { x: 1000, y: 0 }], LIMITS).zoom, LIMITS.maxZoom);
    assert.equal(pinchCamera(camera, from, [{ x: 249, y: 300 }, { x: 251, y: 300 }], LIMITS).zoom, LIMITS.minZoom);
    assert.equal(pinchCamera(camera, [from[0], from[0]], from, LIMITS).zoom, 1, 'fingers that start together do not divide by zero');
});

test('Space pans unless it would press a focused control or type', () => {
    const element = selector => ({ matches: list => list.split(',').some(item => item.trim() === selector) });
    assert.equal(spaceCanPan(null), true);
    assert.equal(spaceCanPan(element('canvas')), true);
    for (const control of ['input', 'textarea', 'button', 'summary']) assert.equal(spaceCanPan(element(control)), false, control);
});
