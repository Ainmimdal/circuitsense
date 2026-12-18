import test from 'node:test';
import assert from 'node:assert/strict';

import { PhysicalCircuitStore } from '../src/physical/circuit-store.js';
import { InteractionController } from '../src/editor/interaction-controller.js';
import { holeWorldPosition } from '../src/physical/breadboard.js';
import {
    autoWireColor, GROUND_WIRE_COLOR, pinDomain, POWER_WIRE_COLOR, SIGNAL_WIRE_COLORS, WIRE_COLOR_CHOICES,
} from '../src/physical/wire-colors.js';

function setup() {
    const store = new PhysicalCircuitStore({ load: false });
    const controller = new InteractionController(store);
    const board = store.project.surfaces[0];
    const hole = holeId => ({ type: 'surface-hole', surfaceId: board.id, holeId });
    const draw = (from, to) => {
        assert.equal(controller.activateTerminal(hole(from)), 'started');
        assert.equal(controller.activateTerminal(hole(to)), 'completed');
        return store.project.wires.at(-1);
    };
    return { store, controller, board, hole, draw };
}

test('pin names map to ground and power', () => {
    assert.equal(pinDomain('GND.1'), 'ground');
    assert.equal(pinDomain('gnd'), 'ground');
    assert.equal(pinDomain('5V'), 'power');
    assert.equal(pinDomain('3.3V'), 'power');
    assert.equal(pinDomain('VIN'), 'power');
    assert.equal(pinDomain('13'), null);
    assert.equal(pinDomain('A0'), null);
});

test('hand-drawn wires get black for the ground rail and red for the power rail', () => {
    const { draw } = setup();
    assert.equal(draw('J20', 'BN5').color, GROUND_WIRE_COLOR);
    assert.equal(draw('J22', 'BP5').color, POWER_WIRE_COLOR);
});

test('each new signal wire gets a colour no other wire has yet', () => {
    const { store, draw } = setup();
    const colors = [draw('J20', 'J25').color, draw('J21', 'J26').color, draw('J22', 'J27').color];
    assert.equal(new Set(colors).size, 3);
    for (const color of colors) assert.ok(SIGNAL_WIRE_COLORS.includes(color));
    // The demo circuit's own wire is cyan, so new signal wires pick other colours.
    assert.ok(!colors.includes(store.project.wires[0].color));
});

test('a wire that joins an existing net takes that net\'s colour', () => {
    const { draw } = setup();
    const first = draw('J20', 'J25');
    const second = draw('I25', 'J28');
    assert.equal(second.color, first.color);
});

test('a wire touching a strip that leads to ground is black', () => {
    const { draw } = setup();
    draw('J20', 'BN5');
    assert.equal(draw('I20', 'J27').color, GROUND_WIRE_COLOR);
});

test('autoWireColor works on a bare project', () => {
    const { store, hole } = setup();
    const project = structuredClone(store.project);
    project.wires = [];
    assert.equal(autoWireColor(project, hole('J10'), hole('J12')), SIGNAL_WIRE_COLORS[0]);
});

test('setWireColor recolours selected wires in one undo step and leaves routes alone', () => {
    const { store, draw } = setup();
    const a = draw('J20', 'J25');
    const b = draw('J21', 'J26');
    const before = structuredClone(store.project.wires.map(wire => wire.route));
    assert.equal(store.setWireColor([a.id, b.id], '#facc15'), true);
    const wires = store.project.wires.filter(wire => [a.id, b.id].includes(wire.id));
    assert.deepEqual(wires.map(wire => wire.color), ['#facc15', '#facc15']);
    assert.deepEqual(store.project.wires.map(wire => wire.route), before);
    assert.equal(store.setWireColor([a.id], '#facc15'), false, 'no change, no history step');
    assert.equal(store.undo(), true);
    assert.deepEqual(store.project.wires.filter(wire => [a.id, b.id].includes(wire.id)).map(wire => wire.color), [a.color, b.color]);
});

test('the colour picker offers distinct colours with names', () => {
    assert.equal(new Set(WIRE_COLOR_CHOICES.map(choice => choice.value)).size, WIRE_COLOR_CHOICES.length);
    assert.ok(WIRE_COLOR_CHOICES.every(choice => /^#[0-9a-f]{6}$/.test(choice.value) && choice.label));
});

test('a wire drawn with bends keeps them and finishes on a pin', () => {
    const { store, controller, board, hole } = setup();
    assert.equal(controller.activateTerminal(hole('J20')), 'started');
    const start = holeWorldPosition(board, 'J20');
    assert.equal(controller.addWireWaypoint({ x: start.x, y: start.y + 20 }, { snap: false }), true);
    assert.equal(controller.addWireWaypoint({ x: start.x + 30, y: start.y + 20 }, { snap: false }), true);
    assert.equal(controller.activateTerminal(hole('J30')), 'completed');
    const wire = store.project.wires.at(-1);
    assert.deepEqual(wire.to, hole('J30'));
    assert.equal(wire.route.mode, 'manual');
    assert.ok(wire.route.waypoints.some(point => Math.abs(point.y - (start.y + 20)) < 1e-6));
});

test('cancelling a wire in progress adds nothing', () => {
    const { store, controller, hole } = setup();
    const count = store.project.wires.length;
    assert.equal(controller.activateTerminal(hole('J20')), 'started');
    controller.addWireWaypoint({ x: 0, y: 0 }, { snap: false });
    controller.cancel();
    assert.equal(controller.state.type, 'idle');
    assert.equal(store.project.wires.length, count);
});
