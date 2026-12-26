import test from 'node:test';
import assert from 'node:assert/strict';

import { PhysicalCircuitStore } from '../src/physical/circuit-store.js';
import { autoLayoutPhysicalStore, autoWirePhysicalStore } from '../src/physical/automation.js';
import { componentPinRef, createComponentInstance, createPhysicalProject, resolveConnectionWorldPoint } from '../src/physical/model.js';
import { calibrateFreeComponentFootprint, defaultFootprintForComponent } from '../src/physical/footprints.js';
import { routeAllWires, routeSegments } from '../src/physical/routing.js';

// Kept apart from physical-automation.test.js, which recalibrates the Uno's
// free footprint with made-up pins for its own scenes.
/** True when a wire's path crosses, retraces or doubles back over itself. */
function routeLoopsOnItself(points) {
    const segments = routeSegments(points);
    const horizontal = segment => Math.abs(segment.a.y - segment.b.y) < 1e-6;
    const span = (segment, axis) => [Math.min(segment.a[axis], segment.b[axis]), Math.max(segment.a[axis], segment.b[axis])];
    for (let first = 0; first < segments.length; first++) {
        for (let second = first + 1; second < segments.length; second++) {
            const a = segments[first], b = segments[second];
            if (horizontal(a) === horizontal(b)) {
                const [along, across] = horizontal(a) ? ['x', 'y'] : ['y', 'x'];
                const [a1, a2] = span(a, along), [b1, b2] = span(b, along);
                const shared = Math.min(a2, b2) - Math.max(a1, b1);
                if (Math.abs(a.a[across] - b.a[across]) < 1e-6 && shared > (second === first + 1 ? 1e-6 : -1e-6)) return true;
                continue;
            }
            if (second === first + 1) continue;
            const [h, v] = horizontal(a) ? [a, b] : [b, a];
            const [hx1, hx2] = span(h, 'x'), [vy1, vy2] = span(v, 'y');
            if (v.a.x >= hx1 - 1e-6 && v.a.x <= hx2 + 1e-6 && h.a.y >= vy1 - 1e-6 && h.a.y <= vy2 + 1e-6) return true;
        }
    }
    return false;
}

test('a wire between an LED leg and a resistor leg just below it meets halfway instead of looping', () => {
    const led = createComponentInstance({ id: 'loop-led', definitionId: 'led', footprintId: defaultFootprintForComponent('led').id, x: 30, y: 40 });
    const resistor = createComponentInstance({ id: 'loop-resistor', definitionId: 'resistor',
        footprintId: defaultFootprintForComponent('resistor').id, x: 60, y: 60, rotation: 90 });
    const project = createPhysicalProject({ components: [led, resistor], wires: [
        { id: 'anode-to-resistor', from: componentPinRef(led.id, 'A'), to: componentPinRef(resistor.id, '1'), route: { mode: 'auto', waypoints: [] } },
    ] });
    const anode = resolveConnectionWorldPoint(project, componentPinRef(led.id, 'A'));
    // The picture from 26 December: the resistor's top leg sits 6.4 mm below the
    // anode and less than half a hole to the right of it.
    for (const [dx, dy] of [[1.1, 6.4], [0, 6.4], [-1.27, 5], [2.54, 8]]) {
        const leg = resolveConnectionWorldPoint(project, componentPinRef(resistor.id, '1'));
        project.components[1].placement.position.x += anode.x + dx - leg.x;
        project.components[1].placement.position.y += anode.y + dy - leg.y;
        const points = routeAllWires(project).get('anode-to-resistor');
        assert.equal(routeLoopsOnItself(points), false, `${dx},${dy}: ${JSON.stringify(points)}`);
        assert.ok(points.length <= 4, `one short jog at most, got ${JSON.stringify(points)}`);
        assert.ok(points.every(point => point.y >= anode.y - 1e-6 && point.y <= anode.y + dy + 1e-6),
            'the wire stays between the two legs');
    }
});

test('Auto Layout lines a student-placed LED resistor up with its LED and keeps every wire free of loops', () => {
    const part = (id, definitionId, x, y) => createComponentInstance({ id, definitionId,
        footprintId: defaultFootprintForComponent(definitionId).id, x, y });
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    store.importProject(createPhysicalProject({ components: [
        part('demo-uno', 'arduino-uno', 100, 100), part('demo-led', 'led', 40, 20), part('demo-resistor', 'resistor', 80, 30),
    ] }));
    assert.equal(autoLayoutPhysicalStore(store).status, 'success');
    const project = store.project;
    const resistor = project.components.find(component => component.id === 'demo-resistor');
    assert.equal(resistor.properties?.provenance, undefined, 'the student\'s own resistor stays theirs');
    const toAnode = project.wires.find(wire => [wire.from, wire.to].some(ref => ref.componentId === 'demo-led' && ref.pinId === 'A'));
    assert.ok(toAnode && [toAnode.from, toAnode.to].some(ref => ref.componentId === resistor.id), 'Auto Wire reuses the resistor');
    const anode = resolveConnectionWorldPoint(project, componentPinRef('demo-led', 'A'));
    const leg = resolveConnectionWorldPoint(project, [toAnode.from, toAnode.to].find(ref => ref.componentId === resistor.id));
    assert.ok(Math.abs(anode.x - leg.x) < 1e-6, `resistor leg ${leg.x} lines up under the anode ${anode.x}`);
    for (const [id, points] of routeAllWires(project)) assert.equal(routeLoopsOnItself(points), false, `${id}: ${JSON.stringify(points)}`);
    const once = structuredClone(project.components);
    autoLayoutPhysicalStore(store);
    assert.deepEqual(store.project.components, once, 'a second Auto Layout changes nothing');
});

test('Auto Layout and Auto Wire keep the board pin a student already wired their LED resistor to', () => {
    for (const command of [autoLayoutPhysicalStore, autoWirePhysicalStore]) {
        const part = (id, definitionId, x, y) => createComponentInstance({ id, definitionId,
            footprintId: defaultFootprintForComponent(definitionId).id, x, y });
        const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
        store.importProject(createPhysicalProject({ components: [
            part('pin-uno', 'arduino-uno', 100, 100), part('pin-led', 'led', 40, 20), part('pin-resistor', 'resistor', 80, 30),
        ], wires: [{ id: 'student-wire', from: componentPinRef('pin-resistor', '1'), to: componentPinRef('pin-uno', '8'), route: { mode: 'auto', waypoints: [] } }] }));
        assert.equal(command(store).status, 'success');
        const project = store.project;
        assert.deepEqual(project.components.map(component => component.id).sort(), ['pin-led', 'pin-resistor', 'pin-uno'],
            `${command.name}: no second resistor`);
        const boardSignal = project.wires.filter(wire => [wire.from, wire.to].some(ref => ref.componentId === 'pin-uno' && !/GND/.test(ref.pinId)));
        assert.deepEqual(boardSignal.map(wire => wire.id), ['student-wire'], `${command.name}: pin 8 stays the only board pin`);
        assert.ok(project.wires.some(wire => [wire.from, wire.to].some(ref => ref.componentId === 'pin-resistor' && ref.pinId === '2') &&
            [wire.from, wire.to].some(ref => ref.componentId === 'pin-led' && ref.pinId === 'A')), `${command.name}: the free leg goes to the LED`);
        const once = structuredClone(project.wires);
        command(store);
        assert.deepEqual(store.project.wires.map(wire => wire.id).sort(), once.map(wire => wire.id).sort(), 'a second press adds nothing');
    }
});

test('Auto Layout keeps an LED the student joined to a resistor above the board, dome up, with the resistor under it', () => {
    for (const leg of ['1', '2']) {
        const part = (id, definitionId, x, y) => createComponentInstance({ id, definitionId,
            footprintId: defaultFootprintForComponent(definitionId).id, x, y });
        const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
        store.importProject(createPhysicalProject({ components: [
            part('joined-uno', 'arduino-uno', 100, 100), part('joined-led', 'led', 40, 20), part('joined-resistor', 'resistor', 80, 30),
        ], wires: [{ id: 'student-wire', from: componentPinRef('joined-led', 'A'), to: componentPinRef('joined-resistor', leg), route: { mode: 'auto', waypoints: [] } }] }));
        assert.equal(autoLayoutPhysicalStore(store).status, 'success');
        const project = store.project;
        const led = project.components.find(component => component.id === 'joined-led');
        const uno = project.components.find(component => component.id === 'joined-uno');
        assert.equal(led.placement.rotation, 0, `leg ${leg}: the LED stays dome up`);
        assert.ok(led.placement.position.y < uno.placement.position.y, `leg ${leg}: the LED sits above the board`);
        const anode = resolveConnectionWorldPoint(project, componentPinRef('joined-led', 'A'));
        const near = resolveConnectionWorldPoint(project, componentPinRef('joined-resistor', leg));
        assert.ok(Math.abs(anode.x - near.x) < 1e-6 && near.y > anode.y, `leg ${leg}: the resistor hangs straight under the anode`);
        for (const [id, points] of routeAllWires(project)) assert.equal(routeLoopsOnItself(points), false, `${id}: ${JSON.stringify(points)}`);
    }
});

test('Auto Layout and Auto Wire follow the student when they rewire the added resistor to a pin of their own', () => {
    for (const command of [autoLayoutPhysicalStore, autoWirePhysicalStore]) for (const removeOldWire of [false, true]) {
        const part = (id, definitionId, x, y) => createComponentInstance({ id, definitionId,
            footprintId: defaultFootprintForComponent(definitionId).id, x, y });
        const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
        store.importProject(createPhysicalProject({ components: [
            part('moved-uno', 'arduino-uno', 100, 100), part('moved-led', 'led', 40, 20),
        ] }));
        assert.equal(command(store).status, 'success');
        const helper = store.project.components.find(component => component.properties?.provenance?.kind === 'generated');
        const source = store.project.wires.find(wire => wire.id.endsWith(':source'));
        const boardLeg = [source.from, source.to].find(ref => ref.componentId === helper.id).pinId;
        const oldPin = [source.from, source.to].find(ref => ref.componentId === 'moved-uno').pinId;
        const newPin = oldPin === '9' ? '8' : '9';
        store.transaction('student-wire', project => {
            project.wires.push({ id: 'student-wire', from: componentPinRef(helper.id, boardLeg), to: componentPinRef('moved-uno', newPin), route: { mode: 'auto', waypoints: [] } });
            if (removeOldWire) project.wires = project.wires.filter(wire => wire.id !== source.id);
        });
        assert.equal(command(store).status, 'success');
        const label = `${command.name}${removeOldWire ? ', old wire deleted' : ''}`;
        const project = store.project;
        assert.equal(project.components.filter(component => component.definitionId === 'resistor').length, 1, `${label}: one resistor`);
        const boardSignal = project.wires.filter(wire => [wire.from, wire.to].some(ref => ref.componentId === 'moved-uno' && !/GND/.test(ref.pinId)));
        assert.deepEqual(boardSignal.map(wire => wire.id), ['student-wire'], `${label}: only the student's pin ${newPin} drives the LED`);
        assert.ok(project.wires.some(wire => [wire.from, wire.to].some(ref => ref.componentId === 'moved-led' && ref.pinId === 'A')), `${label}: the LED stays wired`);
        const once = project.wires.map(wire => wire.id).sort();
        command(store);
        assert.deepEqual(store.project.wires.map(wire => wire.id).sort(), once, `${label}: a second press adds nothing`);
    }
});

test('wires from the Uno power header to a module just below it cross the gap instead of going round the board', () => {
    // Runs last: these stand-in calibrations stay for the rest of the file.
    calibrateFreeComponentFootprint('arduino-uno', [
        { pinId: '5V', x: 30, y: 39 }, { pinId: 'GND.2', x: 34, y: 39 },
        { pinId: 'A0', x: 40, y: 39 }, { pinId: 'A3', x: 47.62, y: 39 }, { pinId: '2', x: 10, y: 0 },
    ]);
    calibrateFreeComponentFootprint('ntc-temperature-sensor', { routingBounds: { x: 0, y: 0, width: 35.8, height: 19 }, pins: [
        { pinId: 'GND', x: 35.8, y: 6.96 }, { pinId: 'VCC', x: 35.8, y: 9.5 }, { pinId: 'OUT', x: 35.8, y: 12.04 },
    ] });
    const uno = createComponentInstance({ id: 'gap-uno', definitionId: 'arduino-uno',
        footprintId: defaultFootprintForComponent('arduino-uno').id, x: 28, y: 63 });
    const module = createComponentInstance({ id: 'gap-ntc', definitionId: 'ntc-temperature-sensor',
        footprintId: defaultFootprintForComponent('ntc-temperature-sensor').id, x: 80, y: 160, rotation: 270 });
    const wire = (id, from, to) => ({ id, from: componentPinRef(uno.id, from), to: componentPinRef(module.id, to), route: { mode: 'auto', waypoints: [] } });
    const project = createPhysicalProject({ components: [uno, module], wires: [
        wire('power', '5V', 'VCC'), wire('ground', 'GND.2', 'GND'), wire('signal', 'A0', 'OUT'),
    ] });
    // The picture from 26 December: the module's power pin sits under A3,
    // 7.6 mm below the header.
    const a3 = resolveConnectionWorldPoint(project, componentPinRef(uno.id, 'A3'));
    const vcc = resolveConnectionWorldPoint(project, componentPinRef(module.id, 'VCC'));
    project.components[1].placement.position.x += a3.x - vcc.x;
    project.components[1].placement.position.y += a3.y + 7.6 - vcc.y;
    const routes = routeAllWires(project);
    for (const item of project.wires) {
        const points = routes.get(item.id);
        const from = resolveConnectionWorldPoint(project, item.from), to = resolveConnectionWorldPoint(project, item.to);
        assert.equal(routeLoopsOnItself(points), false, `${item.id}: ${JSON.stringify(points)}`);
        assert.ok(points.every(point => point.y >= from.y - 1e-6 && point.y <= to.y + 1e-6),
            `${item.id} stays in the gap between the header and the module: ${JSON.stringify(points)}`);
    }
    const jogs = project.wires.map(item => routes.get(item.id)[1]?.y).filter(Number.isFinite);
    assert.equal(new Set(jogs.map(y => y.toFixed(3))).size, jogs.length, 'each wire crosses on its own lane');
});

test('Auto Layout tidies a circuit the student wired by hand, keeps their pins, and a second press leaves it alone', () => {
    const part = (id, definitionId, x, y) => createComponentInstance({ id, definitionId,
        footprintId: defaultFootprintForComponent(definitionId).id, x, y });
    const pin = (componentId, pinId) => componentPinRef(componentId, pinId);
    const hand = (id, from, to) => ({ id, from, to, route: { mode: 'manual', waypoints: [] }, properties: {} });
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    // The circuit from 26 December, every wire drawn by hand.
    store.importProject(createPhysicalProject({ components: [
        part('hand-uno', 'arduino-uno', 114, 62), part('hand-pot', 'potentiometer', 102, 41), part('hand-servo', 'servo', 212, 64),
    ], wires: [
        hand('w-pot-vcc', pin('hand-pot', 'VCC'), pin('hand-uno', '5V')), hand('w-pot-gnd', pin('hand-pot', 'GND'), pin('hand-uno', 'GND.2')),
        hand('w-pot-sig', pin('hand-pot', 'SIG'), pin('hand-uno', 'A2')), hand('w-servo-gnd', pin('hand-servo', 'GND'), pin('hand-uno', 'GND.3')),
        hand('w-servo-vin', pin('hand-servo', 'V+'), pin('hand-uno', 'VIN')), hand('w-servo-pwm', pin('hand-servo', 'PWM'), pin('hand-uno', '3')),
    ] }));
    const pins = () => store.project.wires.map(wire => [`${wire.from.componentId}.${wire.from.pinId}`, `${wire.to.componentId}.${wire.to.pinId}`].sort().join('-')).sort();
    const places = () => store.project.components.map(component => ({ ...component.placement.position }));
    const wired = pins(), scattered = places();
    const first = autoLayoutPhysicalStore(store);
    assert.equal(first.status, 'success');
    assert.equal(first.keptInPlace, false, 'Auto Layout arranges the parts');
    assert.notDeepEqual(places(), scattered, 'the parts move');
    assert.deepEqual(pins(), wired, 'every wire stays on the pins the student chose');
    const tidy = places();
    const second = autoLayoutPhysicalStore(store);
    assert.equal(second.keptInPlace, true, 'a tidy circuit is left as it is');
    assert.deepEqual(places(), tidy);
    assert.deepEqual(pins(), wired);
});

test('a part wired to the top and the bottom header goes beside the board instead of above it', () => {
    // The Uno's headers run along its top and bottom edges; the servo's plug is on its right end.
    calibrateFreeComponentFootprint('arduino-uno', { routingBounds: { x: 0, y: 0, width: 68.6, height: 53.3 }, pins: [
        { pinId: '3', x: 60, y: 0 }, { pinId: 'VIN', x: 40, y: 53.3 }, { pinId: 'GND.3', x: 37.5, y: 53.3 },
    ] });
    calibrateFreeComponentFootprint('servo', { routingBounds: { x: 0, y: 0, width: 44, height: 20 }, pins: [
        { pinId: 'GND', x: 44, y: 7.5 }, { pinId: 'V+', x: 44, y: 10 }, { pinId: 'PWM', x: 44, y: 12.5 },
    ] });
    const part = (id, definitionId, x, y) => createComponentInstance({ id, definitionId,
        footprintId: defaultFootprintForComponent(definitionId).id, x, y });
    const pin = (componentId, pinId) => componentPinRef(componentId, pinId);
    const hand = (id, from, to) => ({ id, from, to, route: { mode: 'manual', waypoints: [] }, properties: {} });
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    store.importProject(createPhysicalProject({ components: [part('side-uno', 'arduino-uno', 114, 62), part('side-servo', 'servo', 40, 10)], wires: [
        hand('w-gnd', pin('side-servo', 'GND'), pin('side-uno', 'GND.3')), hand('w-vin', pin('side-servo', 'V+'), pin('side-uno', 'VIN')),
        hand('w-pwm', pin('side-servo', 'PWM'), pin('side-uno', '3')),
    ] }));
    assert.equal(autoLayoutPhysicalStore(store).status, 'success');
    const project = store.project;
    const at = (id, pins) => pins.map(pinId => resolveConnectionWorldPoint(project, pin(id, pinId)));
    const servoPins = at('side-servo', ['GND', 'V+', 'PWM']);
    const [top, vin] = at('side-uno', ['3', 'VIN']);
    assert.ok(servoPins.every(point => point.y > top.y && point.y < vin.y),
        `the servo's plug sits between the two headers: ${JSON.stringify({ servoPins, top, vin })}`);
    assert.ok(servoPins.every(point => point.x > top.x), 'beside the board, to the right');
    assert.deepEqual(project.wires.map(wire => wire.id).sort(), ['w-gnd', 'w-pwm', 'w-vin'], 'the student\'s wires stay');
});
