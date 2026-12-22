// The planner behind the AI assistant: a request in loose words becomes a checked circuit, or an
// error that says what would work.
import test from 'node:test';
import assert from 'node:assert/strict';

import { planCircuitChange } from '../src/ai/circuit-change.js';
import { findBoardPin, findPartId, findPartPin, pinNamesOf } from '../src/ai/part-names.js';
import { PhysicalCircuitStore } from '../src/physical/circuit-store.js';
import { ConnectivityResolver } from '../src/physical/connectivity.js';
import { validatePhysicalProject } from '../src/physical/validation.js';

function workspace(...requests) {
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    store.clear();
    const plan = request => planCircuitChange(store.project, request, { newWireId: () => store.newWireId() });
    const apply = request => {
        const result = plan(request);
        store.transaction('test', project => Object.assign(project, structuredClone(result.project)));
        return result;
    };
    requests.forEach(apply);
    return { store, plan, apply };
}
const part = (store, definitionId) => store.project.components.find(component => component.definitionId === definitionId);
const errorsOf = store => validatePhysicalProject(store.project).errors;
// Every part pin on the same net as this board pin.
function onBoardPin(store, pinId) {
    const nets = new ConnectivityResolver(store.project);
    const board = { type: 'component-pin', componentId: part(store, 'arduino-uno').id, pinId };
    return store.project.components.filter(item => item.definitionId !== 'arduino-uno').flatMap(item => pinNamesOf(item.definitionId)
        .filter(pin => nets.areConnected(board, { type: 'component-pin', componentId: item.id, pinId: pin })).map(() => item.definitionId));
}
const LED_9 = { add: [{ part: 'led', id: 'led1' }], wires: ['led1.A to uno.9'] };

test('names a beginner or a small model would write find the real part and pin', () => {
    for (const name of ['9', 'D9', 'd9', 'pin 9']) assert.equal(findBoardPin('arduino-uno', name), '9', name);
    assert.equal(findPartPin('led', 'anode'), 'A');
    assert.equal(findPartPin('led', 'cathode'), 'C');
    assert.equal(findPartId('LED'), 'led');
    assert.equal(findPartId('Arduino Uno'), 'arduino-uno');
});

test('an LED on pin 9 works however the pins are named', () => {
    for (const wires of [['led1.A to uno.9'], ['led1.anode to uno.D9'], ['uno.9 to led1.A'], ['led1.A to uno.9', 'led1.C to uno.GND']]) {
        const { store } = workspace({ ...LED_9, wires });
        assert.deepEqual(onBoardPin(store, '9'), ['resistor'], wires.join(', '));
        assert.deepEqual(errorsOf(store), [], wires.join(', '));
    }
});

test('an LED added to a circuit keeps the parts and wires that are there', () => {
    const { store, apply } = workspace(LED_9);
    const before = new Map(store.project.components.map(item => [item.id, JSON.stringify(item.placement ?? item.position)]));
    apply({ add: [{ part: 'led', id: 'led2' }], wires: ['led2.A to uno.10'] });
    assert.deepEqual(onBoardPin(store, '9'), ['resistor']);
    assert.deepEqual(onBoardPin(store, '10'), ['resistor']);
    for (const [id, place] of before) {
        const now = store.project.components.find(item => item.id === id);
        assert.equal(JSON.stringify(now.placement ?? now.position), place, `${id} did not move`);
    }
    assert.deepEqual(errorsOf(store), []);
});

test('a wired part moves to another pin and leaves the old one free', () => {
    const { store, apply } = workspace(LED_9);
    apply({ wires: ['led1.A to uno.10'] });
    assert.deepEqual(onBoardPin(store, '9'), []);
    assert.deepEqual(onBoardPin(store, '10'), ['resistor']);
    assert.equal(store.project.components.filter(item => item.definitionId === 'resistor').length, 1);
    assert.deepEqual(errorsOf(store), []);
});

test('a buzzer goes on any digital pin, because tone() needs no PWM', () => {
    const { store } = workspace({ add: [{ part: 'buzzer', id: 'bz1' }], wires: ['bz1 to uno.8'] });
    assert.ok(onBoardPin(store, '8').includes('buzzer'));
    assert.deepEqual(errorsOf(store), []);
});

test('an impossible request says what would work and leaves the project as it was', () => {
    const { store, plan } = workspace(LED_9);
    const before = JSON.stringify(store.project);
    assert.throws(() => plan({ add: [{ part: 'led', id: 'led2' }], wires: ['led2.A to uno.55'] }), /55[\s\S]*A5/);
    assert.throws(() => plan({ add: [{ part: 'servo', id: 's1' }], wires: ['s1.PWM to uno.8'] }), /PWM|pin 8/i);
    assert.throws(() => plan({ add: [{ part: 'flux capacitor', id: 'x' }] }), /flux capacitor/);
    assert.throws(() => plan({ add: [{ part: 'led', id: 'led2' }], wires: ['led2.A to uno.9'] }), /9/);
    assert.equal(JSON.stringify(store.project), before);
});

test('remove takes the part and its resistor wires away, and asking for what is already so changes nothing', () => {
    const { store, plan, apply } = workspace(LED_9);
    assert.equal(plan({ wires: ['led1.A to uno.9'] }).changed, false);
    apply({ remove: ['led1'] });
    assert.equal(part(store, 'led'), undefined);
    assert.deepEqual(errorsOf(store), []);
});
