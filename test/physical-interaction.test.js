import test from 'node:test';
import assert from 'node:assert/strict';

import { PhysicalCircuitStore } from '../src/physical/circuit-store.js';
import { InteractionController } from '../src/editor/interaction-controller.js';
import { BreadboardSnapSolver } from '../src/physical/placement.js';
import { createHalfBreadboardSurface, holeWorldPosition } from '../src/physical/breadboard.js';
import { addComponentCommand, addSurfaceCommand, deleteComponentCommand, deleteSurfaceCommand, moveSelectionCommand, moveSurfaceCommand } from '../src/physical/commands.js';
import { componentWorldTransform, createComponentInstance, resolveConnectionWorldPoint } from '../src/physical/model.js';
import { defaultFootprintForComponent } from '../src/physical/footprints.js';

test('command history moves a surface atomically and undo restores mounted geometry', () => {
    const store = new PhysicalCircuitStore({ load: false });
    const board = store.project.surfaces[0];
    const chip = store.project.components.find(item => item.id === 'part-1');
    const pinRef = { type: 'component-pin', componentId: chip.id, pinId: '1' };
    const before = resolveConnectionWorldPoint(store.project, pinRef);
    const bindings = structuredClone(chip.placement.bindings);

    store.execute(moveSurfaceCommand(board.id, { x: board.transform.x + 20, y: board.transform.y - 6 }));
    const after = resolveConnectionWorldPoint(store.project, pinRef);
    assert.ok(Math.abs(after.x - before.x - 20) < 1e-9);
    assert.ok(Math.abs(after.y - before.y + 6) < 1e-9);
    assert.deepEqual(store.project.components.find(item => item.id === chip.id).placement.bindings, bindings);

    assert.equal(store.undo(), true);
    assert.deepEqual(resolveConnectionWorldPoint(store.project, pinRef), before);
    assert.equal(store.redo(), true);
    assert.deepEqual(resolveConnectionWorldPoint(store.project, pinRef), after);
});

test('central interaction controller previews and commits a deterministic rigid placement', () => {
    const store = new PhysicalCircuitStore({ load: false });
    const controller = new InteractionController(store, { solver: new BreadboardSnapSolver({ acquisitionRadius: 1 }) });
    const board = store.project.surfaces[0];
    const chip = store.project.components.find(item => item.id === 'part-1');
    const original = structuredClone(chip.placement);

    assert.equal(controller.beginComponentDrag(chip.id), true);
    const candidate = controller.updateComponentDrag(holeWorldPosition(board, 'E20'));
    assert.ok(candidate);
    assert.equal(candidate.bindings['1'], 'E20');
    assert.equal(candidate.bindings['8'], 'F20');
    assert.deepEqual(store.project.components.find(item => item.id === chip.id).placement, original, 'preview must not mutate project state');
    assert.equal(controller.commitComponentDrag(holeWorldPosition(board, 'E20')), true);
    assert.equal(store.project.components.find(item => item.id === chip.id).placement.bindings['1'], 'E20');
});

test('dragging a mounted part away detaches it into free space', () => {
    const store = new PhysicalCircuitStore({ load: false });
    const controller = new InteractionController(store);
    const chip = store.project.components.find(item => item.id === 'part-1');
    controller.beginComponentDrag(chip.id);
    assert.equal(controller.updateComponentDrag({ x: -100, y: -100 }), null);
    assert.equal(controller.commitComponentDrag({ x: -100, y: -100 }), true);
    assert.deepEqual(store.project.components.find(item => item.id === chip.id).placement, {
        type: 'free', position: { x: -100, y: -100 }, rotation: 0,
    });
});

test('wire route recomputation never changes semantic endpoints', () => {
    const store = new PhysicalCircuitStore({ load: false });
    const wireBefore = structuredClone(store.project.wires[0]);
    const routeBefore = structuredClone(store.routes.get(wireBefore.id));
    store.project.surfaces[0].transform.x += 11;
    store.recomputeRoutes();
    const routeAfter = store.routes.get(wireBefore.id);
    assert.deepEqual(store.project.wires[0].from, wireBefore.from);
    assert.deepEqual(store.project.wires[0].to, wireBefore.to);
    assert.ok(Math.abs(routeAfter[0].x - routeBefore[0].x - 11) < 1e-9);
    assert.ok(Math.abs(routeAfter.at(-1).x - routeBefore.at(-1).x - 11) < 1e-9);
});

test('free-space Arduino components can be added, moved, deleted and undone', () => {
    const store = new PhysicalCircuitStore({ load: false });
    const footprint = defaultFootprintForComponent('arduino-uno');
    const component = createComponentInstance({
        id: 'part-99', definitionId: 'arduino-uno', footprintId: footprint.id, x: 120, y: 20,
    });
    store.execute(addComponentCommand(component));
    const controller = new InteractionController(store);
    assert.equal(controller.beginComponentDrag(component.id), true);
    assert.equal(controller.updateComponentDrag({ x: 170, y: 45 }), null);
    assert.equal(controller.commitComponentDrag({ x: 170, y: 45 }), true);
    assert.deepEqual(store.project.components.find(item => item.id === component.id).placement.position, { x: 170, y: 45 });

    store.project.wires.push({
        id: 'wire-99', from: { type: 'component-pin', componentId: component.id, pinId: '13' },
        to: { type: 'surface-hole', surfaceId: store.project.surfaces[0].id, holeId: 'A1' },
    });
    store.execute(deleteComponentCommand(component.id));
    assert.equal(store.project.components.some(item => item.id === component.id), false);
    assert.equal(store.project.wires.some(item => item.id === 'wire-99'), false);
    assert.equal(store.undo(), true);
    assert.equal(store.project.components.some(item => item.id === component.id), true);
});

test('Clear creates an actually empty workspace instead of restoring seeded demo parts', () => {
    const store = new PhysicalCircuitStore({ load: false });
    assert.ok(store.project.components.length > 0);
    store.clear();
    assert.equal(store.project.components.length, 0);
    assert.equal(store.project.wires.length, 0);
    assert.equal(store.project.surfaces.length, 1);
});

test('deleting a breadboard detaches mounted parts and removes only board-hole wires', () => {
    const store = new PhysicalCircuitStore({ load: false });
    const surfaceId = store.project.surfaces[0].id;
    const chip = store.project.components.find(component => component.placement?.surfaceId === surfaceId);
    const before = resolveConnectionWorldPoint(store.project, {
        type: 'component-pin', componentId: chip.id, pinId: '1',
    });
    store.project.wires.push({
        id: 'surface-wire',
        from: { type: 'surface-hole', surfaceId, holeId: 'A1' },
        to: { type: 'component-pin', componentId: chip.id, pinId: '1' },
    });
    store.execute(deleteSurfaceCommand(surfaceId));
    assert.equal(store.project.surfaces.length, 0);
    const detached = store.project.components.find(component => component.id === chip.id);
    assert.equal(detached.placement.type, 'free');
    const after = resolveConnectionWorldPoint(store.project, {
        type: 'component-pin', componentId: chip.id, pinId: '1',
    });
    assert.ok(Math.abs(after.x - before.x) < 1e-9);
    assert.ok(Math.abs(after.y - before.y) < 1e-9);
    assert.equal(store.project.wires.some(wire => wire.id === 'surface-wire'), false);
    assert.equal(store.project.wires.some(wire => wire.id === 'wire-1'), true);
});

test('adding another breadboard is undoable and uses a distinct surface id', () => {
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    const surface = createHalfBreadboardSurface({ id: store.newSurfaceId(), x: 80, y: 30 });

    store.execute(addSurfaceCommand(surface));

    assert.equal(store.project.surfaces.length, 2);
    assert.notEqual(store.project.surfaces[0].id, surface.id);
    assert.deepEqual(store.project.surfaces[1].transform, { x: 80, y: 30, rotation: 0 });
    store.undo();
    assert.equal(store.project.surfaces.length, 1);
});

test('a multi-selection moves components and its wire route in one undoable command', () => {
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    const componentIds = store.project.components.map(component => component.id);
    const beforeComponents = Object.fromEntries(store.project.components.map(component =>
        [component.id, componentWorldTransform(store.project, component)]));
    const beforeRoute = structuredClone(store.routes.get('wire-1'));
    const routes = Object.fromEntries([...store.routes].map(([wireId, points]) => [wireId, structuredClone(points)]));

    store.execute(moveSelectionCommand({
        componentIds,
        wireIds: ['wire-1'],
        delta: { x: 12, y: -5 },
        routes,
    }));

    for (const component of store.project.components) {
        const transform = componentWorldTransform(store.project, component);
        assert.equal(component.placement.type, 'free', 'mounted items detach together during a free group move');
        assert.ok(Math.abs(transform.x - beforeComponents[component.id].x - 12) < 1e-9);
        assert.ok(Math.abs(transform.y - beforeComponents[component.id].y + 5) < 1e-9);
    }
    const afterRoute = store.routes.get('wire-1');
    assert.ok(Math.abs(afterRoute[0].x - beforeRoute[0].x - 12) < 1e-9);
    assert.ok(Math.abs(afterRoute[0].y - beforeRoute[0].y + 5) < 1e-9);
    assert.ok(Math.abs(afterRoute.at(-1).x - beforeRoute.at(-1).x - 12) < 1e-9);
    assert.ok(Math.abs(afterRoute.at(-1).y - beforeRoute.at(-1).y + 5) < 1e-9);

    assert.equal(store.undo(), true);
    for (const component of store.project.components) {
        assert.deepEqual(componentWorldTransform(store.project, component), beforeComponents[component.id]);
    }
});

test('moving only a selected wire translates its body while its pin endpoints stay anchored', () => {
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    const before = structuredClone(store.routes.get('wire-1'));
    store.execute(moveSelectionCommand({
        wireIds: ['wire-1'],
        delta: { x: 9, y: 7 },
        routes: { 'wire-1': before },
    }));
    const after = store.routes.get('wire-1');
    assert.deepEqual(after[0], before[0], 'source pin remains connected');
    assert.deepEqual(after.at(-1), before.at(-1), 'target pin remains connected');
    assert.ok(after.some(point => before.every(previous =>
        Math.hypot(point.x - previous.x, point.y - previous.y) > 1e-6)), 'translated wire body gains movable geometry');
    assert.ok(after.length > before.length, 'anchored connector legs join the moved body back to both pins');
});

test('clicking the breadboard hole a leg sits in starts a wire from the nearest free hole in that strip', () => {
    const store = new PhysicalCircuitStore({ load: false });
    const controller = new InteractionController(store);
    const board = store.project.surfaces[0];
    const led = store.project.components.find(item => item.definitionId === 'led');
    const legHole = led.placement.bindings.C;
    assert.equal(legHole, 'C14');

    assert.equal(controller.activateTerminal({ type: 'surface-hole', surfaceId: board.id, holeId: legHole }), 'started');
    assert.deepEqual(controller.state.from, { type: 'surface-hole', surfaceId: board.id, holeId: 'B14' });

    // Finishing on another occupied hole (the chip's pin 1 in E12) lands in that strip too.
    const wiresBefore = store.project.wires.length;
    assert.equal(controller.activateTerminal({ type: 'surface-hole', surfaceId: board.id, holeId: 'E12' }), 'completed');
    const wire = store.project.wires.at(-1);
    assert.equal(store.project.wires.length, wiresBefore + 1);
    assert.deepEqual(wire.from, { type: 'surface-hole', surfaceId: board.id, holeId: 'B14' });
    assert.deepEqual(wire.to, { type: 'surface-hole', surfaceId: board.id, holeId: 'D12' });
});

test('a hole holding a wire end also starts a new wire in its strip', () => {
    const store = new PhysicalCircuitStore({ load: false });
    const controller = new InteractionController(store);
    const board = store.project.surfaces[0];
    const hole = holeId => ({ type: 'surface-hole', surfaceId: board.id, holeId });
    assert.equal(controller.activateTerminal(hole('A30')), 'started');
    assert.equal(controller.activateTerminal(hole('J30')), 'completed');

    assert.equal(controller.activateTerminal(hole('A30')), 'started');
    assert.deepEqual(controller.state.from, hole('B30'));
});

test('an occupied hole in a full strip is still refused', () => {
    const store = new PhysicalCircuitStore({ load: false });
    const controller = new InteractionController(store);
    const board = store.project.surfaces[0];
    const hole = holeId => ({ type: 'surface-hole', surfaceId: board.id, holeId });
    // Column 14 rows A to E: the LED is in C14 and the chip in E14; fill A14, B14 and D14 with wires.
    for (const [from, to] of [['A14', 'J20'], ['B14', 'J21'], ['D14', 'J22']]) {
        assert.equal(controller.activateTerminal(hole(from)), 'started');
        assert.equal(controller.activateTerminal(hole(to)), 'completed');
    }
    assert.equal(controller.activateTerminal(hole('C14')), 'blocked');
    assert.equal(controller.state.type, 'idle');
});

test('Free mode draws a straight wire while Ortho mode bends it at right angles', () => {
    for (const mode of ['freestyle', 'orthogonal']) {
        const store = new PhysicalCircuitStore({ load: false });
        store.manualWireMode = mode;
        const controller = new InteractionController(store);
        const board = store.project.surfaces[0];
        const hole = holeId => ({ type: 'surface-hole', surfaceId: board.id, holeId });
        assert.equal(controller.activateTerminal(hole('A30')), 'started');
        const bend = { x: holeWorldPosition(board, 'F27').x + 1.3, y: holeWorldPosition(board, 'F27').y + 0.9 };
        controller.addWireWaypoint(bend, { snap: false });
        assert.equal(controller.activateTerminal(hole('J25')), 'completed');
        const waypoints = store.project.wires.at(-1).route.waypoints;
        if (mode === 'freestyle') {
            assert.deepEqual(waypoints, [bend]);
        } else {
            const points = [resolveConnectionWorldPoint(store.project, hole('A30')), ...waypoints, resolveConnectionWorldPoint(store.project, hole('J25'))];
            for (let index = 1; index < points.length; index++) {
                const [a, b] = [points[index - 1], points[index]];
                assert.ok(Math.abs(a.x - b.x) < 1e-6 || Math.abs(a.y - b.y) < 1e-6, 'every orthogonal leg is horizontal or vertical');
            }
            assert.ok(waypoints.length > 1);
        }
    }
});

test('a part dropped on the lesson outline goes in turned the way the outline shows', async () => {
    const { getLesson } = await import('../src/lessons/catalog.js');
    const { buildLessonSteps, lessonStepGhost } = await import('../src/physical/lessons.js');
    const target = getLesson('button-led').build();
    const project = structuredClone(target);
    project.wires = [];
    project.components = project.components.filter(item => item.definitionId !== 'pushbutton');
    const drop = outline => {
        const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
        store.importProject(structuredClone(project));
        const controller = new InteractionController(store);
        controller.outline = outline;
        const board = store.project.surfaces[0];
        const button = createComponentInstance({ id: 'mine', definitionId: 'pushbutton', footprintId: defaultFootprintForComponent('pushbutton').id });
        store.execute(addComponentCommand(button));
        const point = holeWorldPosition(board, 'F20');
        controller.beginComponentDrag(button.id);
        controller.updateComponentDrag(point);
        controller.commitComponentDrag(point);
        return store.project.components.find(item => item.id === button.id).placement;
    };
    // As it comes off the shelf the button lands turned half round from the lesson's.
    assert.equal(drop(null).rotation, 270);
    const step = buildLessonSteps(target).find(item => item.id === 'btn');
    const ghost = lessonStepGhost(step, target, project).component;
    const outline = { definitionId: ghost.definitionId, surfaceId: ghost.placement.surfaceId, footprintId: ghost.footprintId,
        rotation: ghost.placement.rotation, bindings: ghost.placement.bindings };
    const placed = drop(outline);
    assert.equal(placed.rotation, 90);
    assert.deepEqual(placed.bindings, target.components.find(item => item.id === 'btn').placement.bindings);
    // The outline of another part, or a drop far from it, changes nothing.
    assert.equal(drop({ ...outline, definitionId: 'led' }).rotation, 270);
    assert.equal(drop({ ...outline, bindings: { '1.l': 'E4', '1.r': 'F4', '2.l': 'E2', '2.r': 'F2' } }).rotation, 270);
});
