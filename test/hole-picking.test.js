import test from 'node:test';
import assert from 'node:assert/strict';

import { PhysicalCircuitStore } from '../src/physical/circuit-store.js';
import { holeWorldPosition } from '../src/physical/breadboard.js';
import { HOLE_PICK_DISTANCE, HOLE_UNDER_PART_DISTANCE, pickHole } from '../src/editor/hole-picking.js';

const PITCH = 2.54;

function setup() {
    const store = new PhysicalCircuitStore({ load: false });
    const board = store.project.surfaces[0];
    return { project: store.project, board, hole: holeId => ({ type: 'surface-hole', surfaceId: board.id, holeId }) };
}

test('a click on a breadboard hole picks that hole, with no hover needed first', () => {
    const { project, board, hole } = setup();
    const centre = holeWorldPosition(board, 'A10');
    assert.deepEqual(pickHole(project, centre), hole('A10'));
    // A tap a little off the hole still counts, as a finger is not exact.
    assert.deepEqual(pickHole(project, { x: centre.x + 1, y: centre.y }), hole('A10'));
});

test('a click on the board between holes picks no hole, so the board can be selected', () => {
    const { project, board } = setup();
    const centre = holeWorldPosition(board, 'A10');
    const between = { x: centre.x + PITCH / 2, y: centre.y + PITCH / 2 };
    assert.equal(pickHole(project, between), null);
    assert.equal(pickHole(project, { x: -500, y: -500 }), null);
    assert.equal(pickHole(project, null), null);
});

test('over a part, only a click on the hole itself picks it', () => {
    const { project, board, hole } = setup();
    const centre = holeWorldPosition(board, 'B14');
    assert.deepEqual(pickHole(project, centre, { overPart: true }), hole('B14'));
    const offHole = { x: centre.x + (HOLE_UNDER_PART_DISTANCE + HOLE_PICK_DISTANCE) / 2, y: centre.y };
    assert.deepEqual(pickHole(project, offHole), hole('B14'), 'on open board this is still the hole');
    assert.equal(pickHole(project, offHole, { overPart: true }), null, 'over a part this selects the part');
});
