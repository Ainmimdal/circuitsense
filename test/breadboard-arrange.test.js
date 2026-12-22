import test from 'node:test';
import assert from 'node:assert/strict';

import { getLesson } from '../src/lessons/catalog.js';
import { UAT_STARTER_PROJECTS } from '../src/persistence/uat-starter-projects.js';
import { autoLayoutPhysicalStore, autoWirePhysicalStore } from '../src/physical/automation.js';
import { circuitSignature, clearFreePosition, newPartMount } from '../src/physical/breadboard-layout.js';
import { createHalfBreadboardSurface, getSurfaceDefinition } from '../src/physical/breadboard.js';
import { PhysicalCircuitStore } from '../src/physical/circuit-store.js';
import { ConnectivityResolver } from '../src/physical/connectivity.js';
import { defaultFootprintForComponent } from '../src/physical/footprints.js';
import { componentPinRef, createComponentInstance, createPhysicalProject } from '../src/physical/model.js';
import { componentRoutingObstacles, routeAllWires, routeSegments } from '../src/physical/routing.js';
import { validatePhysicalProject } from '../src/physical/validation.js';

const START = { x: 120, y: 30 };

function emptyBoard() {
    return createPhysicalProject({ surfaces: [createHalfBreadboardSurface({ x: 20, y: 20 })], components: [] });
}

/** Add a part the way a click in the library does. */
function addPart(project, definitionId, id = `${definitionId}-${project.components.length}`) {
    const component = createComponentInstance({ id, definitionId, footprintId: defaultFootprintForComponent(definitionId).id, ...START });
    component.placement.position = clearFreePosition(project, component, START);
    project.components.push(component);
    const mount = defaultFootprintForComponent(definitionId).placementMode === 'breadboard-rigid' &&
        newPartMount(project, component, project.surfaces[0]);
    if (mount) {
        component.footprintId = mount.footprintId || component.footprintId;
        component.placement = { type: 'surface', surfaceId: mount.surfaceId, rotation: mount.rotation, bindings: mount.bindings };
    }
    return component;
}

function place(component, surface, rotation, bindings) {
    component.placement = { type: 'surface', surfaceId: surface.id, rotation, bindings };
}

function storeFor(project) {
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    store.importProject(project);
    return store;
}

const mounts = project => Object.fromEntries(project.components.filter(item => item.placement.type === 'surface')
    .map(item => [item.id, item.placement.bindings]));

function overlapping(project, margin = .3) {
    const bodies = componentRoutingObstacles(project, { margin: 0 });
    return bodies.flatMap((a, index) => bodies.slice(index + 1).filter(b =>
        Math.min(a.right, b.right) - Math.max(a.left, b.left) > margin &&
        Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > margin).map(b => `${a.id} over ${b.id}`));
}

const errorsIn = project => validatePhysicalProject(project).errors.map(issue => issue.id);
const wireLength = project => [...routeAllWires(project).values()].flatMap(points => routeSegments(points))
    .reduce((total, { a, b }) => total + Math.hypot(a.x - b.x, a.y - b.y), 0);

function scatteredProject() {
    const project = emptyBoard();
    const [surface] = project.surfaces;
    addPart(project, 'arduino-uno');
    place(addPart(project, 'led', 'red'), surface, 0, { C: 'B4', A: 'B5' });
    place(addPart(project, 'led', 'green'), surface, 180, { C: 'H23', A: 'H22' });
    return project;
}

test('AW-11: a half-built circuit is finished with the resistor and wires that are already there', () => {
    const store = storeFor(structuredClone(UAT_STARTER_PROJECTS.find(item => item.task === 'T2').data));
    const handWires = store.project.wires.map(wire => wire.id);
    assert.equal(autoWirePhysicalStore(store).status, 'success');
    assert.equal(store.project.components.filter(item => item.definitionId === 'resistor').length, 1, 'no second resistor');
    assert.equal(store.project.wires.length, 3);
    for (const id of handWires) assert.ok(store.project.wires.some(wire => wire.id === id), 'the student\'s own wire stays');
    assert.deepEqual(errorsIn(store.project), []);
});

test('AW-11: pressing Auto Wire on a finished lesson changes nothing', () => {
    for (const id of ['traffic-light', 'button-led', 'knob-dimmer', 'doorbell', 'rgb-mixer']) {
        const store = storeFor(getLesson(id).build());
        const before = structuredClone(store.project);
        assert.equal(autoWirePhysicalStore(store).status, 'success', id);
        assert.deepEqual(store.project.components.map(item => item.id), before.components.map(item => item.id), id);
        assert.deepEqual(store.project.wires.map(wire => wire.id).sort(), before.wires.map(wire => wire.id).sort(), id);
    }
});

test('AW-11: parts keep their board pins when Auto Wire runs again after another part is added', () => {
    const project = emptyBoard();
    ['arduino-uno', 'led', 'pushbutton'].forEach(id => addPart(project, id));
    const store = storeFor(project);
    autoWirePhysicalStore(store);
    const pinOf = (componentId, pinId) => new ConnectivityResolver(store.project).netFor(componentPinRef(componentId, pinId))
        .find(ref => ref.componentId === 'arduino-uno-0')?.pinId;
    const before = pinOf('pushbutton-2', '1.l');
    assert.ok(before);
    store.transaction('add', next => { addPart(next, 'buzzer'); });
    autoWirePhysicalStore(store);
    assert.equal(pinOf('pushbutton-2', '1.l'), before);
});

test('AW-12: Auto Wire plugs in the three resistors an RGB LED needs and moves nothing', () => {
    const project = emptyBoard();
    addPart(project, 'arduino-uno');
    addPart(project, 'rgb-led');
    const store = storeFor(project);
    const before = structuredClone(store.project.components);
    assert.equal(autoWirePhysicalStore(store).status, 'success');
    const resistors = store.project.components.filter(item => item.definitionId === 'resistor');
    assert.equal(resistors.length, 3);
    for (const resistor of resistors) assert.equal(resistor.placement.type, 'surface', `${resistor.id} is left loose`);
    for (const part of before) assert.deepEqual(store.project.components.find(item => item.id === part.id).placement, part.placement);
    assert.deepEqual(errorsIn(store.project), []);
});

test('AL-04: Auto Layout gathers scattered breadboard parts into a tidy row in one undo step', () => {
    const store = storeFor(scatteredProject());
    const wired = storeFor(scatteredProject());
    autoWirePhysicalStore(wired);
    const before = structuredClone(store.project);
    assert.equal(autoLayoutPhysicalStore(store).status, 'success');

    const definition = getSurfaceDefinition(store.project.surfaces[0]);
    for (const id of ['red', 'green']) {
        assert.notDeepEqual(mounts(store.project)[id], mounts(before)[id], `${id} moved`);
        for (const holeId of Object.values(mounts(store.project)[id])) assert.equal(definition.getHole(holeId).bank, 'lower', 'legs face the Arduino');
    }
    assert.equal(circuitSignature(store.project), circuitSignature(wired.project), 'the circuit itself is the same');
    assert.ok(wireLength(store.project) < wireLength(wired.project), 'wires are shorter');
    assert.deepEqual(overlapping(store.project), []);
    assert.deepEqual(errorsIn(store.project), []);
    store.undo();
    assert.deepEqual(store.project, before);
});

test('AL-04: a second Auto Layout keeps the result of the first', () => {
    for (const parts of [['led', 'pushbutton'], ['potentiometer', 'led'], ['dht22', 'led'], ['pushbutton', 'buzzer', 'led'], ['rgb-led']]) {
        const project = emptyBoard();
        ['arduino-uno', ...parts].forEach(id => addPart(project, id));
        const store = storeFor(project);
        assert.equal(autoLayoutPhysicalStore(store).status, 'success', parts.join());
        assert.deepEqual(overlapping(store.project), [], parts.join());
        const first = structuredClone(store.project);
        autoLayoutPhysicalStore(store);
        assert.deepEqual(mounts(store.project), mounts(first), parts.join());
        assert.equal(store.project.wires.length, first.wires.length, parts.join());
    }
});

test('AL-09: Auto Layout leaves the parts of a tidy hand-built circuit in their holes', () => {
    const lessons = ['traffic-light', 'button-led', 'knob-dimmer', 'doorbell', 'night-light', 'rgb-mixer'].map(id => getLesson(id).build());
    const starters = UAT_STARTER_PROJECTS.map(item => structuredClone(item.data));
    for (const project of [...lessons, ...starters]) {
        const store = storeFor(project);
        const before = mounts(store.project);
        if (!Object.keys(before).length) continue;
        assert.equal(autoLayoutPhysicalStore(store).status, 'success');
        const after = mounts(store.project);
        for (const id of Object.keys(before)) assert.deepEqual(after[id], before[id], id);
    }
});

test('AL-09: hand-drawn wires keep their colour and stay the student\'s own when their part moves', () => {
    const project = scatteredProject();
    const [surface] = project.surfaces;
    // Stacked on the red LED, so the arrangement is not tidy.
    place(addPart(project, 'buzzer', 'buzzer'), surface, 0, { 1: 'C6', 2: 'C7' });
    project.wires.push({ id: 'mine', from: componentPinRef('buzzer', '1'), to: componentPinRef('arduino-uno-0', '8'),
        route: { mode: 'manual', waypoints: [{ x: 5, y: 5 }] }, color: '#123456', properties: {} });
    const store = storeFor(project);
    assert.equal(autoLayoutPhysicalStore(store).status, 'success');
    assert.notDeepEqual(mounts(store.project).buzzer, { 1: 'C6', 2: 'C7' });
    const mine = store.project.wires.find(wire => wire.id === 'mine');
    assert.equal(mine?.color, '#123456');
    assert.ok(!mine.properties?.generated);
    assert.ok(new ConnectivityResolver(store.project).areConnected(componentPinRef('buzzer', '1'), componentPinRef('arduino-uno-0', '8')));
});

test('AL-07: two breadboards for one Arduino end up beside each other, not stacked', () => {
    const project = createPhysicalProject({ components: [], surfaces: [
        createHalfBreadboardSurface({ id: 'one', x: 20, y: 20 }), createHalfBreadboardSurface({ id: 'two', x: 20, y: 90 }),
        createHalfBreadboardSurface({ id: 'empty', x: 20, y: 160 })] });
    addPart(project, 'arduino-uno');
    place(addPart(project, 'led', 'first'), project.surfaces[0], 0, { C: 'F5', A: 'F6' });
    place(addPart(project, 'led', 'second'), project.surfaces[1], 0, { C: 'F5', A: 'F6' });
    const store = storeFor(project);
    assert.equal(autoLayoutPhysicalStore(store).status, 'success');
    const boxes = store.project.surfaces.map(surface => ({ top: surface.transform.y, bottom: surface.transform.y + getSurfaceDefinition(surface).height }));
    boxes.sort((a, b) => a.top - b.top);
    for (let index = 1; index < boxes.length; index++) assert.ok(boxes[index].top > boxes[index - 1].bottom, 'breadboards are clear of each other');
    assert.deepEqual(errorsIn(store.project), []);
});

test('AL-10: quick-added parts sit apart, leave room for resistors and stay off the Arduino', () => {
    const project = emptyBoard();
    ['arduino-uno', 'led', 'led', 'pushbutton', 'hc-sr04', 'servo'].forEach(id => addPart(project, id));
    assert.deepEqual(overlapping(project), []);
    assert.ok(project.components.filter(item => ['led', 'pushbutton'].includes(item.definitionId)).every(item => item.placement.type === 'surface'));
    const store = storeFor(project);
    assert.equal(autoWirePhysicalStore(store).status, 'success');
    assert.deepEqual(overlapping(store.project), [], 'the added resistors fit in the space that was left');
});

test('CL-10: in Free mode automatic wires run straight and still go round the parts', () => {
    const project = emptyBoard();
    ['arduino-uno', 'led', 'potentiometer'].forEach(id => addPart(project, id));
    const store = storeFor(project);
    autoLayoutPhysicalStore(store);
    const straight = points => routeSegments(points).every(({ a, b }) => Math.abs(a.x - b.x) < 1e-6 || Math.abs(a.y - b.y) < 1e-6);
    assert.ok([...store.routes.values()].every(straight), 'Ortho keeps right angles');

    const corner = store.project.wires[0];
    const drawn = [{ x: 1, y: 1 }, { x: 1, y: 9 }, { x: 9, y: 9 }];
    store.setManualRoute(corner.id, drawn);
    const orthogonal = new Map(store.routes);
    store.toggleManualWireMode();
    assert.equal(store.manualWireMode, 'freestyle');
    assert.ok([...store.routes].some(([id, points]) => id !== corner.id && !straight(points)), 'Free draws diagonals');
    assert.deepEqual(store.routes.get(corner.id), orthogonal.get(corner.id), 'a hand-shaped wire keeps its shape');
    const bodies = componentRoutingObstacles(store.project, { margin: 0 });
    for (const [id, points] of store.routes) {
        if (id === corner.id) continue;
        assert.ok(points.length <= orthogonal.get(id).length, `${id} has no extra corners`);
        const wire = store.project.wires.find(item => item.id === id);
        const own = [wire.from.componentId, wire.to.componentId];
        for (const { a, b } of routeSegments(points)) for (let step = 0; step <= 40; step++) {
            const point = { x: a.x + (b.x - a.x) * step / 40, y: a.y + (b.y - a.y) * step / 40 };
            const hit = bodies.find(body => !own.includes(body.id) && point.x > body.left && point.x < body.right && point.y > body.top && point.y < body.bottom);
            assert.equal(hit, undefined, `${id} crosses ${hit?.id}`);
        }
    }
    store.toggleManualWireMode();
    assert.ok([...store.routes].every(([id, points]) => id === corner.id || straight(points)), 'and Ortho puts them back');
});
