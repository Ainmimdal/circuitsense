import test from 'node:test';
import assert from 'node:assert/strict';

import { PhysicalCircuitStore } from '../src/physical/circuit-store.js';
import { autoLayoutPhysicalStore } from '../src/physical/automation.js';
import { componentPinRef, createComponentInstance, createPhysicalProject, resolveConnectionWorldPoint } from '../src/physical/model.js';
import { defaultFootprintForComponent } from '../src/physical/footprints.js';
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
