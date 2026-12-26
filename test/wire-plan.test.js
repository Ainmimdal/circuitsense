import test from 'node:test';
import assert from 'node:assert/strict';

import { PhysicalCircuitStore } from '../src/physical/circuit-store.js';
import { autoLayoutPhysicalStore, autoWirePhysicalStore, routePhysicalStore } from '../src/physical/automation.js';
import { addComponentCommand, addWireCommand, deleteComponentCommand, deleteSelectionCommand, deleteWireCommand } from '../src/physical/commands.js';
import { componentPinRef, createComponentInstance, createPhysicalProject } from '../src/physical/model.js';
import { defaultFootprintForComponent } from '../src/physical/footprints.js';
import { createHalfBreadboardSurface } from '../src/physical/breadboard.js';
import { validatePhysicalProject } from '../src/physical/validation.js';

const prefs = { autoWireLedResistors: true };

function part(id, definitionId, x = 0, y = 0) {
    return createComponentInstance({ id, definitionId, footprintId: defaultFootprintForComponent(definitionId).id, x, y });
}

function emptyStore() {
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    store.importProject(createPhysicalProject());
    return store;
}

let handWires = 0;
function draw(store, a, ap, b, bp) {
    const id = `hand-${++handWires}`;
    store.execute(addWireCommand({ id, from: componentPinRef(a, ap), to: componentPinRef(b, bp), color: 'red', route: { mode: 'auto' }, properties: {} }));
    return id;
}

const wiresOn = (store, componentId, pinId) => store.project.wires.filter(wire =>
    [wire.from, wire.to].some(ref => ref?.componentId === componentId && ref.pinId === pinId));
const plannedErrors = project => validatePhysicalProject(project).errors.filter(item => item.id.startsWith('incomplete-net:'));
const connected = (project, componentId, pinId, boardPin) => project.wires.some(wire =>
    [wire.from, wire.to].some(ref => ref?.componentId === componentId && ref.pinId === pinId) &&
    [wire.from, wire.to].some(ref => ref?.componentId === 'uno' && ref.pinId === boardPin));

/** The servo-knob circuit from the demo: pot drawn by hand, servo by Auto Wire. */
function servoKnob() {
    const store = emptyStore();
    store.execute(addComponentCommand(part('uno', 'arduino-uno', 150, 30)));
    store.execute(addComponentCommand(part('pot', 'potentiometer', 40, 40)));
    store.execute(addComponentCommand(part('servo', 'servo', 320, 40)));
    draw(store, 'pot', 'VCC', 'uno', '5V');
    draw(store, 'pot', 'GND', 'uno', 'GND.1');
    const signal = draw(store, 'pot', 'SIG', 'uno', '7');
    store.execute(deleteSelectionCommand({ wireIds: [signal] }));
    draw(store, 'pot', 'SIG', 'uno', 'A0');
    assert.equal(autoWirePhysicalStore(store, { preferences: prefs }).status, 'success');
    return store;
}

test('the demo steps never report missing planned wires', () => {
    const store = servoKnob();
    assert.deepEqual(plannedErrors(store.project), []);
    assert.equal(autoLayoutPhysicalStore(store).status, 'success');
    assert.deepEqual(plannedErrors(store.project), []);
    store.undo();
    assert.deepEqual(plannedErrors(store.project), []);
    store.redo();
    routePhysicalStore(store);
    assert.deepEqual(plannedErrors(store.project), []);
});

test('deleting a part keeps the power and ground wires other parts share', () => {
    const store = servoKnob();
    store.execute(deleteSelectionCommand({ componentIds: ['pot'] }));
    assert.ok(connected(store.project, 'servo', 'V+', '5V'), 'the servo keeps its 5V wire');
    assert.ok(connected(store.project, 'servo', 'GND', 'GND.3') || wiresOn(store, 'servo', 'GND').length, 'the servo keeps its ground');
    const result = validatePhysicalProject(store.project);
    assert.deepEqual(plannedErrors(store.project), []);
    assert.equal(result.warnings.some(item => item.id.startsWith('missing-vcc:servo')), false);

    const single = servoKnob();
    single.execute(deleteComponentCommand('pot'));
    assert.ok(connected(single.project, 'servo', 'V+', '5V'));
});

test('deleting a plugged-in part removes its own jumpers and keeps the rest joined', () => {
    const surface = createHalfBreadboardSurface();
    const led = part('led', 'led');
    led.placement = { type: 'surface', surfaceId: surface.id, rotation: 0, bindings: { C: 'C10', A: 'C11' } };
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    store.importProject(createPhysicalProject({ surfaces: [surface], components: [part('uno', 'arduino-uno', 140, 20), led, part('us', 'hc-sr04', 60, 120)] }));
    assert.equal(autoLayoutPhysicalStore(store).status, 'success');
    const ledRows = new Set(Object.values(store.project.components.find(item => item.id === 'led').placement.bindings)
        .map(hole => hole.replace(/^[A-Z]+/, '')));

    store.execute(deleteSelectionCommand({ componentIds: ['led', 'generated-resistor:led'] }));
    const result = validatePhysicalProject(store.project);
    assert.deepEqual(result.errors, []);
    assert.equal(result.warnings.some(item => /^(missing-gnd|missing-vcc|floating-pin):us:/.test(item.id)), false,
        'the distance sensor keeps its power and ground');
    assert.equal(store.project.wires.some(wire => [wire.from, wire.to].some(ref =>
        ref.type === 'surface-hole' && /^[F-J]/.test(ref.holeId) && ledRows.has(ref.holeId.replace(/^[A-Z]+/, '')))), false,
    'no jumper is left in the LED\'s empty rows');
    assert.equal(store.project.wires.some(wire => wire.properties?.logicalTerminals?.some(ref => ref.componentId === 'led')), false);
});

test('a wire redrawn onto another Arduino pin becomes the plan', () => {
    const store = servoKnob();
    const [signal] = wiresOn(store, 'servo', 'PWM');
    const old = [signal.from, signal.to].find(ref => ref.componentId === 'uno').pinId;
    const next = old === '10' ? '11' : '10';

    store.execute(deleteWireCommand(signal.id));
    const [missing] = plannedErrors(store.project);
    assert.equal(missing.message, `Servo Motor pin PWM is no longer connected to Arduino Uno pin ${old}. Run Auto Wire or reconnect it.`);
    assert.equal(missing.instanceId, 'servo');
    assert.equal(validatePhysicalProject(store.project).warnings.some(item => item.id === 'floating-pin:servo:PWM'), false,
        'the same pin is not reported twice');

    draw(store, 'servo', 'PWM', 'uno', next);
    assert.deepEqual(plannedErrors(store.project), []);
    assert.ok(store.project.properties.netlistIntent.some(edge =>
        [edge.from, edge.to].some(ref => ref.componentId === 'uno' && ref.pinId === next)));

    draw(store, 'servo', 'PWM', 'uno', '4');
    store.undo();
    store.execute(deleteSelectionCommand({ wireIds: wiresOn(store, 'servo', 'PWM').map(wire => wire.id) }));
    draw(store, 'servo', 'PWM', 'uno', '4');
    const result = validatePhysicalProject(store.project);
    assert.deepEqual(plannedErrors(store.project), []);
    assert.ok(result.errors.some(item => item.id.startsWith('pin-constraint:servo:PWM') || item.id.startsWith('pin-mismatch:servo')),
        'a pin that does not suit the part still gets its own error');
});

test('the planned-wires message names the part that lost its wire', () => {
    const store = servoKnob();
    store.execute(deleteSelectionCommand({ wireIds: wiresOn(store, 'servo', 'V+').map(wire => wire.id) }));
    const [missing] = plannedErrors(store.project);
    assert.equal(missing.message, 'Servo Motor pin V+ is no longer connected to Arduino Uno pin 5V. Run Auto Wire or reconnect it.');
    assert.equal(autoWirePhysicalStore(store, { preferences: prefs }).status, 'success');
    assert.deepEqual(plannedErrors(store.project), []);
});
