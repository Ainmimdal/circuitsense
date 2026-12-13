import test from 'node:test';
import assert from 'node:assert/strict';

import {
    PARTS, STAGE, TOUR_SEEN_KEY, TOUR_STEPS, WIRES, holePoint, isOrthogonal, lerpPolyline, markTourSeen,
    polylineCrossesRect, polylineCrossings, polylinePath, shouldAutoShowTour,
} from '../src/onboarding/tour.js';

function memoryStorage(initial = {}) {
    const values = new Map(Object.entries(initial));
    return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
}

test('the tour is short and covers the five things a beginner needs first', () => {
    assert.deepEqual(TOUR_STEPS.map(step => step.id), ['place', 'wire', 'tidy', 'learn', 'code']);
    for (const step of TOUR_STEPS) {
        assert.ok(step.title.length <= 40, step.id);
        assert.ok(step.body.split(/\s+/).length <= 40, `${step.id} body is too long to read at a glance`);
    }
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

test('the demo parts sit in real breadboard holes', () => {
    const [anode, cathode] = PARTS.led.holes.map(holePoint);
    assert.equal(Math.round(PARTS.led.x + 15), Math.round(anode.x));
    assert.equal(Math.round(PARTS.led.x + 25), Math.round(cathode.x));
    const [left, right] = PARTS.resistor.holes.map(holePoint);
    assert.equal(left.x, PARTS.resistor.x);
    assert.ok(Math.abs(PARTS.resistor.x + 58.8 * PARTS.resistor.scale - right.x) < .01);
});

test('the tidy wires show what good wiring looks like and the messy ones break every rule', () => {
    const tidy = WIRES.map(wire => wire.tidy);
    const messy = WIRES.map(wire => wire.messy);
    assert.equal(polylineCrossings(tidy).length, 0, 'tidy wires never cross');
    assert.ok(tidy.every(isOrthogonal), 'tidy wires only use square corners');
    assert.ok(tidy.every(points => !polylineCrossesRect(points, PARTS.led.body)), 'tidy wires stay off the LED');

    assert.ok(polylineCrossings(messy).length >= 1, 'messy wires cross');
    assert.ok(!messy.every(isOrthogonal));
    assert.ok(messy.some(points => polylineCrossesRect(points, PARTS.led.body)), 'a messy wire runs over the LED');

    for (const wire of WIRES) {
        assert.equal(wire.tidy.length, wire.messy.length, `${wire.id} can morph`);
        assert.deepEqual(wire.tidy.at(0), wire.messy.at(0));
        assert.deepEqual(wire.tidy.at(-1), wire.messy.at(-1));
        for (const point of [...wire.tidy, ...wire.messy]) {
            assert.ok(point.x >= 0 && point.x <= STAGE.width && point.y >= 0 && point.y <= STAGE.height, `${wire.id} stays on stage`);
        }
    }
});

test('geometry helpers morph and draw polylines', () => {
    const from = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
    const to = [{ x: 0, y: 10 }, { x: 20, y: 10 }];
    assert.deepEqual(lerpPolyline(from, to, .5), [{ x: 0, y: 5 }, { x: 15, y: 5 }]);
    assert.throws(() => lerpPolyline(from, [{ x: 0, y: 0 }], .5));
    assert.equal(polylinePath([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]), 'M0 0 L10 0 L10 10');
    assert.equal(polylinePath([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 4), 'M0 0 L6 0 Q10 0 10 4 L10 10');
    // Wires that meet at an end do not count as crossing.
    assert.equal(polylineCrossings([[{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 10, y: 0 }, { x: 10, y: 10 }]]).length, 0);
    assert.deepEqual(polylineCrossings([[{ x: 0, y: 0 }, { x: 10, y: 10 }], [{ x: 0, y: 10 }, { x: 10, y: 0 }]]), [{ x: 5, y: 5 }]);
});
