import test from 'node:test';
import assert from 'node:assert/strict';
import {
    dropOverlapping,
    hasDefaultName,
    nextUnnamedPin,
    PinHistory,
    pinAt,
    snapRadius,
    snapToPinCentre,
} from '../src/core/pin-placement.js';

// A blue board with one gold pad (and a dark hole) centred at (60, 50).
function padPhoto({ withHole = true } = {}) {
    const width = 120;
    const height = 100;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) pixels.set([20, 70, 140, 255], i * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const r = Math.hypot(x + .5 - 60, y + .5 - 50);
            if (r <= 4 && withHole) pixels.set([20, 20, 20, 255], (y * width + x) * 4);
            else if (r <= 9) pixels.set([214, 180, 90, 255], (y * width + x) * 4);
        }
    }
    return { pixels, width, height };
}

test('a click on the edge of a pad snaps to its centre', () => {
    const { pixels, width, height } = padPhoto();
    for (const click of [{ x: 54, y: 46 }, { x: 66, y: 55 }, { x: 61, y: 51 }]) {
        const result = snapToPinCentre(pixels, width, height, click, { radius: 20 });
        assert.equal(result.snapped, true, `click at ${click.x},${click.y}`);
        assert.ok(Math.hypot(result.x - 60, result.y - 50) < 1.2, `landed at ${result.x},${result.y}`);
    }
});

test('a click on bare board or outside the picture stays where it was', () => {
    const { pixels, width, height } = padPhoto();
    assert.deepEqual(snapToPinCentre(pixels, width, height, { x: 20, y: 20 }, { radius: 20 }), { x: 20, y: 20, snapped: false });
    assert.equal(snapToPinCentre(pixels, width, height, { x: -5, y: 300 }).snapped, false);
    assert.equal(snapToPinCentre(new Uint8ClampedArray(4), 1, 1, { x: 0, y: 0 }).snapped, false);
});

test('a transparent spot is not snapped', () => {
    const width = 40;
    const height = 40;
    const pixels = new Uint8ClampedArray(width * height * 4);
    assert.equal(snapToPinCentre(pixels, width, height, { x: 20, y: 20 }).snapped, false);
});

test('the snap window grows with the picture but stays sensible', () => {
    assert.equal(snapRadius(40, 40), 8);
    assert.equal(snapRadius(600, 900), 50);
    assert.equal(snapRadius(4000, 4000), 60);
});

test('a click near a marker finds that pin, the nearest one first', () => {
    const pins = [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 34, y: 10 }];
    assert.equal(pinAt(pins, { x: 12, y: 11 }, 5), 0);
    assert.equal(pinAt(pins, { x: 33, y: 10 }, 5), 2);
    assert.equal(pinAt(pins, { x: 60, y: 60 }, 5), -1);
});

test('suggestions on a pin already placed are left out, so pins never stack', () => {
    const placed = [{ x: 100, y: 100 }];
    const suggestions = [{ x: 101, y: 99 }, { x: 140, y: 100 }, { x: 141, y: 100 }, { x: 180, y: 100 }];
    assert.deepEqual(dropOverlapping(suggestions, placed, 8), [{ x: 140, y: 100 }, { x: 180, y: 100 }]);
});

test('naming moves on to the next pin that still has a placeholder name', () => {
    const pins = [{ name: 'VCC' }, { name: 'PIN2' }, { name: 'GND' }, { name: 'PIN4' }];
    assert.equal(hasDefaultName(pins[1]), true);
    assert.equal(hasDefaultName({ name: 'OUT' }), false);
    assert.equal(nextUnnamedPin(pins, 0), 1);
    assert.equal(nextUnnamedPin(pins, 1), 3);
    assert.equal(nextUnnamedPin(pins, 3), 1, 'wraps round to the start');
    assert.equal(nextUnnamedPin([{ name: 'VCC' }], 0), -1);
});

test('undo and redo step through pin changes', () => {
    const history = new PinHistory();
    let state = { pins: [], selected: -1 };
    history.record(state);
    state = { pins: [{ name: 'PIN1', x: 1, y: 1 }], selected: 0 };
    history.record(state);
    state = { pins: [{ name: 'PIN1', x: 1, y: 1 }, { name: 'PIN2', x: 5, y: 5 }], selected: 1 };

    state = history.undo(state);
    assert.equal(state.pins.length, 1);
    state = history.undo(state);
    assert.equal(state.pins.length, 0);
    assert.equal(history.undo(state), null);
    state = history.redo(state);
    assert.equal(state.pins.length, 1);
    state = history.redo(state);
    assert.equal(state.pins.length, 2);
    assert.equal(history.canRedo, false);
});

test('quick repeats with the same key undo as one step, and a new change clears redo', () => {
    let clock = 0;
    const history = new PinHistory({ now: () => clock });
    let state = { pins: [{ x: 0 }], selected: 0 };
    for (let i = 1; i <= 5; i++) {
        history.record(state, 'nudge-0');
        state = { pins: [{ x: i }], selected: 0 };
        clock += 100;
    }
    assert.equal(history.past.length, 1);
    assert.equal(history.undo(state).pins[0].x, 0);
    history.record({ pins: [], selected: -1 });
    assert.equal(history.canRedo, false);
    clock += 5000;
    history.record(state, 'nudge-0');
    assert.equal(history.past.length, 2, 'the same key after a pause is a new step');
});

test('history keeps copies, so later edits cannot change what undo restores', () => {
    const history = new PinHistory();
    const pins = [{ name: 'PIN1', x: 1, y: 1 }];
    history.record({ pins, selected: 0 });
    pins[0].x = 99;
    assert.equal(history.undo({ pins, selected: 0 }).pins[0].x, 1);
});
