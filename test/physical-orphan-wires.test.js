import test from 'node:test';
import assert from 'node:assert/strict';

import { PhysicalCircuitStore } from '../src/physical/circuit-store.js';
import { autoWirePhysicalStore } from '../src/physical/automation.js';
import {
    componentPinRef, createComponentInstance, createPhysicalProject, normalizePersistedProject,
} from '../src/physical/model.js';
import { defaultFootprintForComponent } from '../src/physical/footprints.js';
import { validatePhysicalProject } from '../src/physical/validation.js';

function part(id, definitionId, x, y) {
    return createComponentInstance({ id, definitionId, footprintId: defaultFootprintForComponent(definitionId).id, x, y });
}

function wiredStore() {
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    store.importProject(createPhysicalProject({
        components: [part('nano', 'arduino-nano', 150, 30), part('part-2', 'dht22', 40, 120)],
    }));
    assert.equal(autoWirePhysicalStore(store, { preferences: {} }).status, 'success');
    assert.ok(store.project.wires.some(wire => [wire.from, wire.to].some(ref => ref.componentId === 'part-2')));
    return store;
}

test('deleting a part in a raw transaction never leaves its wires or planned connections behind', () => {
    const store = wiredStore();
    // The AI delete tool removes the part without touching netlist intent.
    store.transaction('ai-delete-components', project => {
        project.components = project.components.filter(component => component.id !== 'part-2');
    });
    const mentionsPart = ref => ref?.componentId === 'part-2';
    assert.ok(store.project.wires.every(wire => !mentionsPart(wire.from) && !mentionsPart(wire.to)));
    assert.ok((store.project.properties.netlistIntent || []).every(edge => !mentionsPart(edge.from) && !mentionsPart(edge.to)));
    assert.deepEqual(validatePhysicalProject(store.project).errors, []);

    // Running Auto Wire again must not bring the deleted part's wires back.
    autoWirePhysicalStore(store, { preferences: {} });
    assert.ok(store.project.wires.every(wire => !mentionsPart(wire.from) && !mentionsPart(wire.to)));
    assert.deepEqual(validatePhysicalProject(store.project).errors, []);
});

test('a saved project with wires to a deleted part is cleaned when it is opened', () => {
    const saved = createPhysicalProject({
        components: [part('nano', 'arduino-nano', 150, 30)],
        wires: [{
            id: 'generated-wire:part-2:VCC:direct',
            from: componentPinRef('part-2', 'VCC'),
            to: componentPinRef('nano', '5V'),
            route: { mode: 'auto', waypoints: [] },
            properties: { generated: true },
        }],
        properties: { netlistIntent: [{ from: componentPinRef('part-2', 'VCC'), to: componentPinRef('nano', '5V') }] },
    });
    const opened = normalizePersistedProject(JSON.parse(JSON.stringify(saved)));
    assert.equal(opened.wires.length, 0);
    assert.equal(opened.properties.netlistIntent.length, 0);
});

test('a wire to a pin that does not exist is explained in plain words and points at the wire', () => {
    const project = createPhysicalProject({
        components: [part('nano', 'arduino-nano', 150, 30)],
        wires: [{
            id: 'wire-9', from: componentPinRef('nano', '5V'), to: componentPinRef('nano', 'NOPE'),
            route: { mode: 'auto', waypoints: [] },
        }],
    });
    const broken = validatePhysicalProject(project).errors.find(issue => issue.id === 'broken-wire:wire-9');
    assert.ok(broken);
    assert.equal(broken.wireId, 'wire-9');
    assert.equal(broken.instanceId, 'nano');
    assert.match(broken.message, /Arduino Nano pin 5V/);
    assert.doesNotMatch(broken.message, /wire-9/);
});
