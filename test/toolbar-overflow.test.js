import test from 'node:test';
import assert from 'node:assert/strict';

import { TOOLBAR_FOLDS, findFoldLevel, foldClassesFor } from '../src/core/toolbar-overflow.js';

// A header whose content needs `widths[level]` pixels at each fold level.
function header(available, widths) {
    const calls = [];
    const fits = level => {
        calls.push(level);
        return widths[level] <= available;
    };
    return { fits, calls };
}

const WIDTHS = [1700, 1600, 1300, 1260, 1220, 980, 900, 820, 780, 700, 640, 560, 530];

test('every fold has its own class and the list covers the whole header', () => {
    assert.equal(new Set(TOOLBAR_FOLDS).size, TOOLBAR_FOLDS.length);
    assert.equal(WIDTHS.length, TOOLBAR_FOLDS.length + 1);
    assert.ok(TOOLBAR_FOLDS.every(name => name.startsWith('fold-')));
});

test('folds nothing when everything fits', () => {
    const { fits } = header(1920, WIDTHS);
    assert.equal(findFoldLevel({ current: 0, fits }), 0);
    assert.equal(findFoldLevel({ current: 6, fits }), 0);
});

test('picks the fewest folds that fit, from whatever level is in use', () => {
    for (const available of [1650, 1280, 1024, 853, 700, 600]) {
        const expected = WIDTHS.findIndex(width => width <= available);
        for (let current = 0; current <= TOOLBAR_FOLDS.length; current += 1) {
            const { fits } = header(available, WIDTHS);
            assert.equal(findFoldLevel({ current, fits }), expected, `${available}px from level ${current}`);
        }
    }
});

test('an exact fit counts as fitting', () => {
    const { fits } = header(1220, WIDTHS);
    assert.equal(findFoldLevel({ current: 0, fits }), 4);
});

test('falls back to the last level when even that is too wide', () => {
    const { fits } = header(300, WIDTHS);
    assert.equal(findFoldLevel({ current: 2, fits }), TOOLBAR_FOLDS.length);
});

test('a small resize costs only a couple of measurements', () => {
    const { fits, calls } = header(1240, WIDTHS);
    assert.equal(findFoldLevel({ current: 5, fits }), 4);
    assert.deepEqual(calls, [5, 4, 3]);
});

test('levels outside the range are clamped', () => {
    const { fits } = header(1920, WIDTHS);
    assert.equal(findFoldLevel({ current: 99, fits }), 0);
    assert.equal(findFoldLevel({ current: -3, fits }), 0);
    assert.deepEqual(foldClassesFor(2), ['fold-subtitle', 'fold-files']);
    assert.deepEqual(foldClassesFor(-1), []);
    assert.deepEqual(foldClassesFor(99), [...TOOLBAR_FOLDS]);
});
