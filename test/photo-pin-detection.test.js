import test from 'node:test';
import assert from 'node:assert/strict';
import { detectPhotoPins, findMatchingPins } from '../src/core/photo-pin-detection.js';

// Small synthetic "photos": a coloured board with gold pads, drawn into RGBA.
function canvas(width, height, colour = [20, 70, 140]) {
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) pixels.set([...colour, 255], i * 4);
    return { width, height, pixels };
}

function disc(image, cx, cy, radius, colour) {
    const { width, height, pixels } = image;
    for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) {
        for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
            if (x < 0 || y < 0 || x >= width || y >= height) continue;
            if (Math.hypot(x - cx, y - cy) <= radius) pixels.set([...colour, 255], (y * width + x) * 4);
        }
    }
}

/** A plated header hole: gold ring with a dark centre. */
function pad(image, x, y, radius = 7) {
    disc(image, x, y, radius, [214, 180, 90]);
    disc(image, x, y, radius * .45, [25, 25, 25]);
}

function rect(image, x0, y0, w, h, colour) {
    for (let y = y0; y < y0 + h; y++) {
        for (let x = x0; x < x0 + w; x++) image.pixels.set([...colour, 255], (y * image.width + x) * 4);
    }
}

function header(image, start, step, count, radius) {
    const points = [];
    for (let i = 0; i < count; i++) {
        const point = { x: start.x + step.x * i, y: start.y + step.y * i };
        pad(image, point.x, point.y, radius);
        points.push(point);
    }
    return points;
}

/** Every expected point has exactly one found pin close to it. */
function assertFound(found, expected, tolerance) {
    for (const point of expected) {
        const near = found.filter(pin => Math.hypot(pin.x - point.x, pin.y - point.y) <= tolerance);
        assert.equal(near.length, 1, `one pin near (${point.x}, ${point.y}), found ${near.length}`);
    }
}

test('a straight header of pads is found pin by pin', () => {
    const image = canvas(400, 240);
    const expected = header(image, { x: 60, y: 60 }, { x: 25, y: 0 }, 8);
    const result = detectPhotoPins(image.pixels, image.width, image.height);
    assert.equal(result.pins.length, 8);
    assertFound(result.pins, expected, 4);
    assert.ok(Math.abs(result.pitch - 25) <= 2, `pitch ${result.pitch}`);
    assert.deepEqual(result.pins.map(pin => pin.name), ['PIN1', 'PIN2', 'PIN3', 'PIN4', 'PIN5', 'PIN6', 'PIN7', 'PIN8']);
});

test('two headers on a board give two rows, top row first', () => {
    const image = canvas(420, 300);
    const top = header(image, { x: 60, y: 60 }, { x: 25, y: 0 }, 10);
    const bottom = header(image, { x: 60, y: 230 }, { x: 25, y: 0 }, 10);
    const result = detectPhotoPins(image.pixels, image.width, image.height);
    assert.equal(result.rows, 2);
    assertFound(result.pins, [...top, ...bottom], 4);
    assert.ok(result.pins.slice(0, 10).every(pin => pin.y < 150), 'the top row is numbered first');
});

test('a header photographed at an angle is still found', () => {
    const image = canvas(420, 320);
    const angle = 20 * Math.PI / 180;
    const step = { x: Math.cos(angle) * 26, y: Math.sin(angle) * 26 };
    const expected = header(image, { x: 70, y: 80 }, step, 9);
    const result = detectPhotoPins(image.pixels, image.width, image.height);
    assertFound(result.pins, expected, 5);
    assert.equal(result.pins.length, 9);
});

test('a big photo is scanned at a smaller size but pins come back in photo pixels', () => {
    const image = canvas(1200, 600);
    const expected = header(image, { x: 200, y: 200 }, { x: 70, y: 0 }, 8, 20);
    const result = detectPhotoPins(image.pixels, image.width, image.height);
    assertFound(result.pins, expected, 10);
});

test('a mesh or grille texture is not mistaken for pins', () => {
    const image = canvas(400, 400, [170, 170, 170]);
    for (let y = 20; y < 400; y += 14) {
        for (let x = 20; x < 400; x += 14) disc(image, x, y, 4, [40, 40, 40]);
    }
    const result = detectPhotoPins(image.pixels, image.width, image.height);
    assert.equal(result.pins.length, 0);
});

test('a line of different shapes, like printed letters, is not a header', () => {
    const image = canvas(400, 200);
    const shapes = [
        () => rect(image, 50, 80, 6, 24, [240, 240, 240]),
        () => disc(image, 92, 92, 10, [240, 240, 240]),
        () => rect(image, 120, 84, 22, 6, [240, 240, 240]),
        () => rect(image, 160, 80, 18, 24, [240, 240, 240]),
        () => disc(image, 210, 96, 6, [240, 240, 240]),
        () => rect(image, 236, 90, 20, 12, [240, 240, 240]),
    ];
    shapes.forEach(draw => draw());
    const result = detectPhotoPins(image.pixels, image.width, image.height);
    assert.equal(result.pins.length, 0);
});

test('a blank or broken image gives no pins instead of throwing', () => {
    const blank = canvas(200, 200);
    assert.equal(detectPhotoPins(blank.pixels, 200, 200).pins.length, 0);
    assert.deepEqual(detectPhotoPins(new Uint8ClampedArray(10), 200, 200), { pins: [], rows: 0, pitch: 0 });
    assert.equal(findMatchingPins(new Uint8ClampedArray(10), 200, 200, { x: 5, y: 5 }).pins.length, 0);
});

test('clicking one pin finds the other pins that look like it', () => {
    const image = canvas(420, 300);
    const column = header(image, { x: 80, y: 40 }, { x: 0, y: 28 }, 8);
    // Other parts on the board that do not look like the clicked pin.
    rect(image, 220, 100, 80, 60, [30, 30, 30]);
    disc(image, 340, 240, 18, [200, 200, 200]);
    const result = findMatchingPins(image.pixels, image.width, image.height, column[0]);
    assertFound(result.pins, column.slice(1), 5);
    assert.equal(result.pins.length, 7, 'the clicked pin itself is not suggested again');
    assert.equal(result.pins[0].name, 'PIN2');
});

test('clicking on an empty part of the board suggests nothing', () => {
    const image = canvas(420, 300);
    header(image, { x: 80, y: 40 }, { x: 0, y: 28 }, 8);
    const result = findMatchingPins(image.pixels, image.width, image.height, { x: 300, y: 150 });
    assert.equal(result.pins.length, 0);
});
