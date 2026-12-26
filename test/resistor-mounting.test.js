import test from 'node:test';
import assert from 'node:assert/strict';

import { createHalfBreadboardSurface } from '../src/physical/breadboard.js';
import { defaultFootprintForComponent, getFootprintDefinition } from '../src/physical/footprints.js';
import { BreadboardSnapSolver } from '../src/physical/placement.js';
import { createComponentInstance, createPhysicalProject } from '../src/physical/model.js';
import { describeResistorMounting, planResistorMounting, resistorMountingKind } from '../src/physical/resistor-mounting.js';

function boardWithResistor(bindings = { '1': 'C10', '2': 'C14' }, footprintId = 'axial-4') {
    const project = createPhysicalProject({ surfaces: [createHalfBreadboardSurface({ x: 30, y: 20 })] });
    const resistor = createComponentInstance({ id: 'r1', definitionId: 'resistor', footprintId, x: 0, y: 0 });
    resistor.placement = { type: 'surface', surfaceId: 'breadboard-1', rotation: 0, bindings };
    project.components.push(resistor);
    return { project, resistor };
}

test('resistor mounting names say how the part sits, for loose, flat and standing resistors', () => {
    assert.equal(resistorMountingKind(defaultFootprintForComponent('resistor')), 'loose');
    assert.equal(resistorMountingKind(getFootprintDefinition('axial-4')), 'flat');
    assert.equal(resistorMountingKind(getFootprintDefinition('axial-7')), 'flat');
    assert.equal(resistorMountingKind(getFootprintDefinition('resistor-upright')), 'upright');
    assert.equal(describeResistorMounting(getFootprintDefinition('resistor-upright')).title, 'Standing up');
    assert.match(describeResistorMounting(getFootprintDefinition('axial-6')).detail, /6 apart/);
});

test('turning a flat resistor keeps it flat instead of standing it up', () => {
    const { project, resistor } = boardWithResistor();
    const candidate = planResistorMounting(project, resistor, new BreadboardSnapSolver(), { rotation: 90, turn: true });
    assert.ok(candidate);
    assert.equal(resistorMountingKind(getFootprintDefinition(candidate.footprintId)), 'flat');
    assert.equal(candidate.rotation, 180);
    assert.equal(candidate.bindings['1'], 'C10');
});

test('standing a resistor up and laying it back down are explicit, anchored on its first leg', () => {
    const { project, resistor } = boardWithResistor();
    const solver = new BreadboardSnapSolver();
    const upright = planResistorMounting(project, resistor, solver, { kind: 'upright' });
    assert.equal(upright.footprintId, 'resistor-upright');
    assert.equal(upright.bindings['1'], 'C10');
    resistor.footprintId = upright.footprintId;
    resistor.placement = { ...resistor.placement, rotation: upright.rotation, bindings: upright.bindings };
    const flat = planResistorMounting(project, resistor, solver, { kind: 'flat' });
    assert.equal(flat.footprintId, 'axial-4', 'laying it down goes back to the usual four-hole span');
});

test('loose resistors cannot change mounting until they are plugged in', () => {
    const project = createPhysicalProject({ surfaces: [createHalfBreadboardSurface({ x: 30, y: 20 })] });
    const loose = createComponentInstance({ id: 'r2', definitionId: 'resistor', footprintId: defaultFootprintForComponent('resistor').id, x: 0, y: 0 });
    project.components.push(loose);
    assert.equal(planResistorMounting(project, loose, new BreadboardSnapSolver(), { kind: 'upright' }), null);
});

test('a saved circuit with a loose resistor opens with its wires ending on the shorter legs', async () => {
    const { normalizePersistedProject, resolveConnectionWorldPoint, componentPinRef } = await import('../src/physical/model.js');
    const saved = JSON.parse(JSON.stringify({
        schemaVersion: 4,
        surfaces: [createHalfBreadboardSurface({ x: 30, y: 20 })],
        components: [createComponentInstance({ id: 'r9', definitionId: 'resistor', footprintId: 'resistor-wokwi-original', x: 100, y: 10 })],
        wires: [{ id: 'w1', from: componentPinRef('r9', '2'), to: { type: 'surface-hole', surfaceId: 'breadboard-1', holeId: 'A5' },
            properties: {}, route: { mode: 'auto', waypoints: [] } }],
        properties: {},
    }));
    const project = normalizePersistedProject(saved);
    assert.ok(project.wires.some(wire => wire.id === 'w1'), 'the wire survives loading');
    const one = resolveConnectionWorldPoint(project, componentPinRef('r9', '1'));
    const two = resolveConnectionWorldPoint(project, componentPinRef('r9', '2'));
    assert.ok(Math.abs(Math.hypot(two.x - one.x, two.y - one.y) - 4 * 2.54) < 1e-9, 'legs end four holes apart');
});
