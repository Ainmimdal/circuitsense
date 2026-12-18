import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    EXPORT_MAX_AREA,
    EXPORT_MAX_SIDE,
    imageExportFilename,
    imageExportType,
    planImageExport,
    unionBounds,
} from '../src/core/image-export.js';

test('union of the circuit parts ignores empty and broken rectangles', () => {
    assert.deepEqual(unionBounds([
        { x: 0, y: 0, width: 10, height: 5 },
        null,
        { x: Number.NaN, y: 0, width: 1, height: 1 },
        { x: -4, y: 3, width: 2, height: 10 },
    ]), { x: -4, y: 0, width: 14, height: 13 });
    assert.equal(unionBounds([]), null);
});

test('export frames the circuit with a margin, not the viewport', () => {
    const plan = planImageExport([{ x: 100, y: 50, width: 80, height: 40 }], { margin: 5, pixelsPerMm: 10 });
    assert.deepEqual(plan.bounds, { x: 95, y: 45, width: 90, height: 50 });
    assert.equal(plan.scale, 10);
    assert.equal(plan.width, 900);
    assert.equal(plan.height, 500);
});

test('an empty canvas has nothing to export', () => {
    assert.equal(planImageExport([]), null);
});

test('a huge circuit is scaled down to fit browser canvas limits', () => {
    const wide = planImageExport([{ x: 0, y: 0, width: 2000, height: 50 }]);
    assert.ok(wide.width <= EXPORT_MAX_SIDE);
    const big = planImageExport([{ x: 0, y: 0, width: 600, height: 600 }]);
    assert.ok(big.width * big.height <= EXPORT_MAX_AREA);
    assert.ok(big.width <= EXPORT_MAX_SIDE && big.height <= EXPORT_MAX_SIDE);
});

test('a breadboard circuit exports at print resolution', () => {
    const plan = planImageExport([{ x: 0, y: 0, width: 165, height: 55 }]);
    assert.ok(plan.width >= 2000, `width ${plan.width}`);
});

test('file names use the project name and date', () => {
    const date = new Date(2026, 11, 8);
    assert.equal(imageExportFilename('Traffic Light!', 'png', date), 'traffic-light-2026-12-08.png');
    assert.equal(imageExportFilename('', 'jpeg', date), 'circuit-2026-12-08.jpg');
    assert.equal(imageExportFilename('Café LED', 'jpg', date), 'cafe-led-2026-12-08.jpg');
});

test('formats map to the right MIME type', () => {
    assert.equal(imageExportType('jpg').mime, 'image/jpeg');
    assert.equal(imageExportType('JPEG').extension, 'jpg');
    assert.equal(imageExportType('png').mime, 'image/png');
    assert.equal(imageExportType('gif').mime, 'image/png');
});
