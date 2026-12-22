import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createFullBreadboardSurface,
    createHalfBreadboardSurface,
    FULL_BREADBOARD_DEFINITION,
    HALF_BREADBOARD_DEFINITION,
} from '../src/physical/breadboard.js';
import { breadboardArtwork } from '../src/core/breadboard-artwork.js';
import { boardRegistry } from '../src/core/board-registry.js';
import { BREADBOARD_PITCH_MM } from '../src/physical/geometry.js';
import { ConnectivityResolver } from '../src/physical/connectivity.js';
import { PhysicalCircuitStore } from '../src/physical/circuit-store.js';
import { addWireCommand, mountComponentCommand, moveSelectionCommand } from '../src/physical/commands.js';
import {
    componentPinRef, createComponentInstance, createPhysicalProject, surfaceHoleRef,
} from '../src/physical/model.js';
import { defaultFootprintForComponent } from '../src/physical/footprints.js';
import { validatePhysicalProject } from '../src/physical/validation.js';
import { autoLayoutPhysicalStore, autoWirePhysicalStore } from '../src/physical/automation.js';
import { inspectNetAt, resolveNetFocus } from '../src/physical/net-inspector.js';
import { realizeAutoWireConnections } from '../src/physical/breadboard-auto-wire.js';

const BOARDS = [HALF_BREADBOARD_DEFINITION, FULL_BREADBOARD_DEFINITION];

function close(a, b, epsilon = 1e-6) {
    return Math.abs(a - b) <= epsilon;
}

function railRun(definition, prefix) {
    return definition.holes.filter(hole => hole.rail === prefix).sort((a, b) => a.x - b.x);
}

function part(id, definitionId, x = 0, y = 0) {
    return createComponentInstance({ id, definitionId, footprintId: defaultFootprintForComponent(definitionId).id, x, y });
}

function boardProject({ surface = createHalfBreadboardSurface(), components = [] } = {}) {
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    store.importProject(createPhysicalProject({ surfaces: [surface], components }));
    return { store, surface };
}

test('breadboards keep their tie-point counts and stable hole names', () => {
    assert.equal(HALF_BREADBOARD_DEFINITION.holes.length, 400);
    assert.equal(FULL_BREADBOARD_DEFINITION.holes.length, 830);
    for (const definition of BOARDS) {
        const ids = definition.holes.map(hole => hole.id);
        assert.equal(new Set(ids).size, ids.length, definition.id);
        const railsPerRow = definition === HALF_BREADBOARD_DEFINITION ? 25 : 50;
        for (const prefix of ['TN', 'TP', 'BP', 'BN']) {
            assert.equal(railRun(definition, prefix).length, railsPerRow);
            assert.ok(definition.getHole(`${prefix}${railsPerRow}`));
        }
    }
});

test('power rail holes come in clusters of five separated by one-pitch gaps', () => {
    for (const definition of BOARDS) {
        for (const prefix of ['TN', 'TP', 'BP', 'BN']) {
            const run = railRun(definition, prefix);
            for (let index = 1; index < run.length; index++) {
                const gap = (run[index].x - run[index - 1].x) / BREADBOARD_PITCH_MM;
                const clusterBoundary = index % 5 === 0;
                const splitBoundary = definition.splitRails && index === run.length / 2;
                const expected = splitBoundary ? 4 : clusterBoundary ? 2 : 1;
                assert.ok(close(gap, expected), `${definition.id} ${run[index - 1].id}->${run[index].id} gap ${gap}`);
            }
            // Rails sit on the terminal column grid, centred to within one pitch.
            const first = definition.getHole('A1').x;
            const last = definition.getHole(`A${definition.columns}`).x;
            assert.ok(Math.abs((run[0].x - first) - (last - run.at(-1).x)) <= BREADBOARD_PITCH_MM + 1e-6,
                `${definition.id} ${prefix} is centred`);
            for (const hole of run) {
                assert.ok(definition.holes.some(terminal => terminal.zone === 'terminal' && close(terminal.x, hole.x)),
                    `${hole.id} lines up with a terminal column`);
            }
        }
    }
});

test('terminal strips and rails resolve to the electrical groups of a real breadboard', () => {
    for (const definition of BOARDS) {
        const surface = { id: 'bb', type: 'breadboard', definitionId: definition.id, transform: { x: 0, y: 0, rotation: 0 } };
        const graph = new ConnectivityResolver(createPhysicalProject({ surfaces: [surface] }));
        const hole = id => surfaceHoleRef('bb', id);
        const last = definition.columns;
        assert.equal(graph.areConnected(hole('A1'), hole('E1')), true, 'A-E share a strip');
        assert.equal(graph.areConnected(hole('F1'), hole('J1')), true, 'F-J share a strip');
        assert.equal(graph.areConnected(hole('E1'), hole('F1')), false, 'the centre channel isolates the halves');
        assert.equal(graph.areConnected(hole('A1'), hole('A2')), false, 'neighbouring strips are isolated');
        assert.equal(graph.areConnected(hole(`A${last}`), hole(`J${last}`)), false);
        assert.equal(graph.areConnected(hole('TP1'), hole('TN1')), false, '+ and - rails are isolated');
        assert.equal(graph.areConnected(hole('TP1'), hole('BP1')), false, 'top and bottom rails are isolated');
        assert.equal(graph.areConnected(hole('A1'), hole('TP1')), false, 'rails are isolated from strips');
    }

    const half = new ConnectivityResolver(createPhysicalProject({ surfaces: [createHalfBreadboardSurface({ id: 'bb' })] }));
    assert.equal(half.areConnected(surfaceHoleRef('bb', 'TP1'), surfaceHoleRef('bb', 'TP25')), true);

    const full = new ConnectivityResolver(createPhysicalProject({ surfaces: [createFullBreadboardSurface({ id: 'bb' })] }));
    assert.equal(full.areConnected(surfaceHoleRef('bb', 'TP1'), surfaceHoleRef('bb', 'TP25')), true);
    assert.equal(full.areConnected(surfaceHoleRef('bb', 'TP26'), surfaceHoleRef('bb', 'TP50')), true);
    assert.equal(full.areConnected(surfaceHoleRef('bb', 'TP25'), surfaceHoleRef('bb', 'TP26')), false,
        'full-size rails are split in the middle');
});

test('printed rail stripes sit beside the holes and break where the rail is split', () => {
    for (const definition of BOARDS) {
        const art = breadboardArtwork(definition);
        const expectedSegments = definition.splitRails ? 2 : 1;
        for (const prefix of ['TN', 'TP', 'BP', 'BN']) {
            assert.equal(art.railStripes.filter(stripe => stripe.rail === prefix).length, expectedSegments);
        }
        for (const stripe of art.railStripes) {
            for (const hole of definition.holes) {
                const overlapsX = hole.x >= stripe.x1 && hole.x <= stripe.x2;
                assert.ok(!overlapsX || Math.abs(hole.y - stripe.y) > art.holeSize, `${stripe.rail} stripe crosses ${hole.id}`);
            }
            assert.ok(stripe.y > 0 && stripe.y < definition.height);
            const run = railRun(definition, stripe.rail).filter(hole => hole.electricalGroup === stripe.electricalGroup);
            assert.ok(stripe.x1 < run[0].x && stripe.x2 > run.at(-1).x, 'stripe spans its whole segment');
        }
        const polarityColors = new Set(art.railStripes.map(stripe => `${stripe.polarity}:${stripe.color}`));
        assert.equal(polarityColors.size, 2, 'one colour per polarity');
    }
});

test('row and column labels cover the whole board on both sides', () => {
    for (const definition of BOARDS) {
        const art = breadboardArtwork(definition);
        for (const row of definition.rows) {
            assert.equal(art.labels.filter(label => label.text === row).length, 2, `${definition.id} row ${row}`);
        }
        const columns = art.labels.filter(label => /^\d+$/.test(label.text)).map(label => Number(label.text));
        assert.ok(columns.includes(1));
        assert.ok(columns.includes(definition.columns), `${definition.id} labels its last column`);
        for (const label of art.labels) {
            assert.ok(label.x > 0 && label.x < definition.width && label.y > 0 && label.y < definition.height,
                `${definition.id} label ${label.text} is on the board`);
        }
    }
});

test('dropping a wired part onto the board moves its wire into a free hole of the same strip', () => {
    const uno = part('uno', 'arduino-uno', 140, 10);
    const led = part('led', 'led', 100, 80);
    const { store, surface } = boardProject({ components: [uno, led] });
    store.execute(addWireCommand({
        id: 'signal', from: componentPinRef('uno', '13'), to: componentPinRef('led', 'A'),
        route: { mode: 'auto', waypoints: [] },
    }));

    store.execute(mountComponentCommand('led', { surfaceId: surface.id, rotation: 0, bindings: { C: 'C10', A: 'C11' } }));

    const wire = store.project.wires.find(item => item.id === 'signal');
    assert.equal(wire.from.componentId, 'uno');
    assert.equal(wire.to.type, 'surface-hole');
    assert.notEqual(wire.to.holeId, 'C11', 'the lead keeps its own socket');
    assert.equal(surface.id, wire.to.surfaceId);
    assert.equal(HALF_BREADBOARD_DEFINITION.getHole(wire.to.holeId).electricalGroup,
        HALF_BREADBOARD_DEFINITION.getHole('C11').electricalGroup);
    assert.ok(new ConnectivityResolver(store.project).areConnected(componentPinRef('uno', '13'), componentPinRef('led', 'A')));
    assert.deepEqual(validatePhysicalProject(store.project).errors, []);

    assert.equal(store.undo(), true);
    assert.deepEqual(store.project.wires[0].to, componentPinRef('led', 'A'));
});

test('moving a selection of plugged-in parts keeps them plugged in and carries selected jumpers', () => {
    const led = part('led', 'led');
    led.placement = { type: 'surface', surfaceId: 'breadboard-1', rotation: 0, bindings: { C: 'C10', A: 'C11' } };
    const { store, surface } = boardProject({ components: [led] });
    store.execute(addWireCommand({
        id: 'jumper', from: surfaceHoleRef(surface.id, 'A11'), to: surfaceHoleRef(surface.id, 'TP3'),
        route: { mode: 'auto', waypoints: [] },
    }));
    const routes = Object.fromEntries([...store.routes].map(([id, points]) => [id, structuredClone(points)]));

    // Slightly off-grid drag of three columns to the right.
    store.execute(moveSelectionCommand({
        componentIds: ['led'], wireIds: ['jumper'], delta: { x: 3 * BREADBOARD_PITCH_MM + .4, y: -.3 }, routes,
    }));

    const moved = store.project.components.find(item => item.id === 'led');
    assert.equal(moved.placement.type, 'surface');
    assert.deepEqual(moved.placement.bindings, { C: 'C13', A: 'C14' });
    const jumper = store.project.wires.find(item => item.id === 'jumper');
    assert.equal(jumper.from.holeId, 'A14');
    const graph = new ConnectivityResolver(store.project);
    assert.ok(graph.areConnected(componentPinRef('led', 'A'), surfaceHoleRef(surface.id, 'TP1')),
        'the LED anode still reaches the rail through the moved jumper');
    assert.deepEqual(validatePhysicalProject(store.project).errors, []);

    assert.equal(store.undo(), true);
    assert.deepEqual(store.project.components[0].placement.bindings, { C: 'C10', A: 'C11' });
});

test('a selection dragged off the board detaches instead of landing on illegal holes', () => {
    const led = part('led', 'led');
    led.placement = { type: 'surface', surfaceId: 'breadboard-1', rotation: 0, bindings: { C: 'C10', A: 'C11' } };
    const { store } = boardProject({ components: [led] });
    store.execute(moveSelectionCommand({ componentIds: ['led'], delta: { x: 0, y: 120 }, routes: {} }));
    assert.equal(store.project.components[0].placement.type, 'free');
});

test('legacy pixel registry keeps its original contiguous rail columns', () => {
    const half = boardRegistry['breadboard-half-400'];
    assert.equal(half.getHole('TP1').x, half.getHole('A3').x);
    assert.equal(half.getHole('TP25').x, half.getHole('A27').x);
    const full = boardRegistry['breadboard-full-830'];
    assert.equal(full.getHole('TP26').x, full.getHole('A39').x);
});

function mountedLedScene(count = 3) {
    const surface = createHalfBreadboardSurface();
    const uno = part('uno', 'arduino-uno', 140, 20);
    const leds = Array.from({ length: count }, (_, index) => {
        const led = part(`led${index}`, 'led');
        led.placement = {
            type: 'surface', surfaceId: surface.id, rotation: 0,
            bindings: { C: `C${5 + index * 6}`, A: `C${6 + index * 6}` },
        };
        return led;
    });
    return { surface, components: [uno, ...leds] };
}

function holeOf(ref) {
    return ref.type === 'surface-hole' ? HALF_BREADBOARD_DEFINITION.getHole(ref.holeId) : null;
}

test('Auto Wire feeds mounted parts from the ground rail instead of chaining strips', () => {
    const { surface, components } = mountedLedScene();
    const { store } = boardProject({ surface, components });
    const result = autoWirePhysicalStore(store, { preferences: { autoWireLedResistors: true } });
    assert.equal(result.status, 'success');

    const groundWires = store.project.wires.filter(wire => wire.properties?.logicalTerminals
        ?.some(ref => ref.componentId === 'uno' && ref.pinId.startsWith('GND')));
    assert.ok(groundWires.length >= 4, 'one jumper per LED plus the controller feeder');
    for (const wire of groundWires) {
        const holes = [wire.from, wire.to].map(holeOf).filter(Boolean);
        assert.ok(holes.some(hole => hole.zone === 'rail' && hole.polarity === 'ground'),
            `${wire.id} lands on a ground rail`);
        assert.ok(holes.filter(hole => hole.zone === 'terminal').length <= 1, `${wire.id} is not strip-to-strip`);
    }
    const feeder = groundWires.find(wire => [wire.from, wire.to].some(ref => ref.componentId === 'uno'));
    assert.ok(feeder, 'the controller feeds the rail');

    for (const wire of groundWires.filter(item => item !== feeder)) {
        const [strip, rail] = [wire.from, wire.to].map(holeOf).sort(a => (a.zone === 'terminal' ? -1 : 1));
        assert.ok(close(strip.x, rail.x), `${wire.id} drops straight from ${strip.id} to ${rail.id}`);
    }

    const graph = new ConnectivityResolver(store.project);
    for (const index of [0, 1, 2]) {
        assert.ok(graph.areConnected(componentPinRef(`led${index}`, 'C'), componentPinRef('uno', feeder.from.pinId || feeder.to.pinId)));
    }
    assert.deepEqual(validatePhysicalProject(store.project).errors, []);
});

test('separate supply nets claim separate rails and reuse rails already wired by hand', () => {
    const { surface, components } = mountedLedScene(2);
    const project = createPhysicalProject({ surfaces: [surface], components, wires: [{
        id: 'manual-ground', from: componentPinRef('uno', 'GND.2'), to: surfaceHoleRef(surface.id, 'BN3'),
        route: { mode: 'auto', waypoints: [] },
    }] });
    const connections = [
        { id: 'five', from: componentPinRef('uno', '5V'), to: componentPinRef('led0', 'A') },
        { id: 'three', from: componentPinRef('uno', '3.3V'), to: componentPinRef('led1', 'A') },
        { id: 'ground', from: componentPinRef('uno', 'GND.2'), to: componentPinRef('led0', 'C') },
    ];
    const result = realizeAutoWireConnections(project, connections, () => '#000');
    assert.equal(result.status, 'success');

    const railGroupFor = pinId => {
        const wire = result.wires.find(item => [item.from, item.to].some(ref => ref.pinId === pinId));
        const rail = [wire.from, wire.to].map(holeOf).find(hole => hole?.zone === 'rail');
        return rail;
    };
    assert.equal(railGroupFor('5V').polarity, 'power');
    assert.equal(railGroupFor('3.3V').polarity, 'power');
    assert.notEqual(railGroupFor('5V').electricalGroup, railGroupFor('3.3V').electricalGroup,
        '5V and 3.3V never share a rail');

    assert.equal(result.wires.some(wire => [wire.from, wire.to].some(ref => ref.pinId === 'GND.2')), false,
        'the hand-wired ground rail is reused instead of adding a second feeder');
    const groundJumper = result.wires.find(wire => wire.properties.logicalTerminals.some(ref => ref.pinId === 'GND.2'));
    assert.equal(holeOf([groundJumper.from, groundJumper.to].find(ref => holeOf(ref)?.zone === 'rail')).electricalGroup, 'rail-BN');
});

test('hovering any terminal traces its whole connection, including strips and rails', () => {
    const { surface, components } = mountedLedScene();
    const { store } = boardProject({ surface, components });
    autoWirePhysicalStore(store, { preferences: { autoWireLedResistors: true } });

    const rail = store.project.wires.flatMap(wire => [wire.from, wire.to])
        .map(ref => /^(TN|BN)/.exec(ref.holeId || '')?.[1]).find(Boolean);
    const net = inspectNetAt(store.project, surfaceHoleRef(surface.id, `${rail}20`));
    assert.equal(net.connected, true);
    assert.ok(['led0', 'led1', 'led2', 'uno'].every(id => net.componentIds.includes(id)), 'ground reaches every LED and the Uno');
    assert.equal(net.componentIds.some(id => id.startsWith('generated-resistor')), false, 'series resistors are not on ground');
    const holes = new Set(net.holes.map(hole => hole.holeId));
    assert.ok(holes.has(`${rail}1`) && holes.has(`${rail}25`), 'the whole rail lights up');
    assert.ok(holes.has('A5') && holes.has('E5'), 'the cathode strip lights up');
    assert.equal(holes.has('C6'), false, 'the anode strip is a different net');

    const lonely = inspectNetAt(store.project, surfaceHoleRef(surface.id, 'J30'));
    assert.equal(lonely.connected, false, 'an empty strip has nothing to trace');
});

test('hover only highlights a net; Alt or a selected wire isolates it; drags show nothing', () => {
    const pin = { type: 'component-pin', componentId: 'led0', pinId: 'A' };
    const wireEnd = { type: 'surface-hole', surfaceId: 'bb', holeId: 'A1' };
    assert.equal(resolveNetFocus({}), null);
    assert.deepEqual(resolveNetFocus({ hoverRef: pin }), { ref: pin, mode: 'highlight' });
    assert.deepEqual(resolveNetFocus({ hoverRef: pin, altHeld: true }), { ref: pin, mode: 'isolate' });
    assert.equal(resolveNetFocus({ altHeld: true }), null, 'Alt alone has nothing to isolate');
    assert.deepEqual(resolveNetFocus({ hoverRef: pin, selectedWireRef: wireEnd }), { ref: wireEnd, mode: 'isolate' }, 'a selected wire keeps its net isolated');
    assert.deepEqual(resolveNetFocus({ hoverRef: pin, selectedWireRef: wireEnd, altHeld: true }), { ref: pin, mode: 'isolate' }, 'Alt traces whatever is under the pointer');
    assert.equal(resolveNetFocus({ hoverRef: pin, selectedWireRef: wireEnd, altHeld: true, busy: true }), null, 'nothing shows while dragging or placing');
});

test('Auto Layout fits series resistors between LEDs placed close together', () => {
    const surface = createHalfBreadboardSurface();
    const uno = part('uno', 'arduino-uno', 140, 20);
    const leds = [0, 1, 2].map(index => {
        const led = part(`led${index}`, 'led');
        led.placement = {
            type: 'surface', surfaceId: surface.id, rotation: 0,
            bindings: { C: `C${3 + index * 5}`, A: `C${4 + index * 5}` },
        };
        return led;
    });
    const { store } = boardProject({ surface, components: [uno, ...leds] });
    const result = autoLayoutPhysicalStore(store);
    assert.equal(result.status, 'success', JSON.stringify(result.diagnostics));
    const helpers = store.project.components.filter(component => component.definitionId === 'resistor');
    assert.equal(helpers.length, 3);
    assert.ok(helpers.every(helper => helper.placement.type === 'surface'), 'every resistor is plugged in');
    assert.deepEqual(validatePhysicalProject(store.project).errors, []);
});
