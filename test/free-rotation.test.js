import test from 'node:test';
import assert from 'node:assert/strict';

import { componentLibrary, registerCustomComponent } from '../src/component-library.js';
import { rotateFreeComponentCommand } from '../src/physical/commands.js';
import { applyTransform } from '../src/physical/geometry.js';
import { defaultFootprintForComponent } from '../src/physical/footprints.js';
import {
    componentPinRef, componentWorldTransform, createComponentInstance, createPhysicalProject,
    resolveConnectionWorldPoint,
} from '../src/physical/model.js';

function bodyCenter(project, component, footprint) {
    const bounds = footprint.routingBounds;
    return applyTransform(
        { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
        componentWorldTransform(project, component),
    );
}

function close(actual, expected, message) {
    assert.ok(Math.abs(actual.x - expected.x) < 1e-6 && Math.abs(actual.y - expected.y) < 1e-6,
        `${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

test('a custom part turns about the middle of its body, and its pins and wires follow', () => {
    const id = 'custom-rotation-center-test';
    registerCustomComponent({
        id,
        name: 'Rotation test',
        imageUrl: 'data:image/png;base64,test',
        size: { width: 300, height: 120 },
        contentBounds: { x: 0, y: 0, width: 300, height: 120 },
        customPins: [
            { name: 'VCC', type: 'VCC', x: 20, y: 110 },
            { name: 'GND', type: 'GND', x: 280, y: 110 },
        ],
    }, { persist: false });
    try {
        const footprint = defaultFootprintForComponent(id);
        const part = createComponentInstance({ id: 'p1', definitionId: id, footprintId: footprint.id, x: 40, y: 30 });
        const project = createPhysicalProject({
            components: [part],
            wires: [{ id: 'w1', from: componentPinRef('p1', 'VCC'), to: componentPinRef('p1', 'GND'),
                route: { mode: 'manual', waypoints: [{ x: 0, y: 0 }] } }],
        });
        const component = project.components[0];
        const center = bodyCenter(project, component, footprint);
        const pinLocal = footprint.pins.find(pin => pin.pinId === 'VCC');

        for (let turn = 1; turn <= 4; turn++) {
            rotateFreeComponentCommand('p1', 90).apply(project);
            assert.equal(component.placement.rotation, (turn * 90) % 360);
            close(bodyCenter(project, component, footprint), center, `body center after ${turn} turn(s)`);
            const pin = resolveConnectionWorldPoint(project, componentPinRef('p1', 'VCC'));
            close(pin, applyTransform(pinLocal, componentWorldTransform(project, component)), 'wire end sits on the pin');
            assert.ok(Math.abs(Math.hypot(pin.x - center.x, pin.y - center.y) - Math.hypot(
                pinLocal.x - (footprint.routingBounds.x + footprint.routingBounds.width / 2),
                pinLocal.y - (footprint.routingBounds.y + footprint.routingBounds.height / 2))) < 1e-6,
            'pin keeps its distance from the body center');
        }
        // A full turn puts the part back exactly where it started.
        close(component.placement.position, { x: 40, y: 30 }, 'position after a full turn');
        assert.deepEqual(project.wires[0].route, { mode: 'auto', waypoints: [] });
    } finally {
        delete componentLibrary[id];
    }
});
