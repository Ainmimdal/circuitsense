import test from 'node:test';
import assert from 'node:assert/strict';

import { createHalfBreadboardSurface, holeWorldPosition } from '../src/physical/breadboard.js';
import { defaultFootprintForComponent, getFootprintDefinition, projectFootprintPoint } from '../src/physical/footprints.js';
import { applyTransform } from '../src/physical/geometry.js';
import {
    componentPinRef, createComponentInstance, createPhysicalProject, mountedComponentTransform, resolveConnectionWorldPoint, surfaceHoleRef,
} from '../src/physical/model.js';
import {
    buildLessonSteps, exploreStepFound, isLessonStepComplete, lessonBounds, lessonProgress, lessonStepBounds, lessonStepGhost, lessonStepHint, lessonStepMutation,
    lessonStepTitle, lessonSteps,
} from '../src/physical/lessons.js';
import { getSurfaceDefinition } from '../src/physical/breadboard.js';
import { BreadboardSnapSolver } from '../src/physical/placement.js';
import { validatePhysicalProject } from '../src/physical/validation.js';
import { getLesson, listLessons } from '../src/lessons/catalog.js';
import { UAT_STARTER_PROJECTS } from '../src/persistence/uat-starter-projects.js';

function part(id, definitionId) {
    return createComponentInstance({ id, definitionId, footprintId: defaultFootprintForComponent(definitionId).id });
}

function wire(id, from, to) {
    return { id, from, to, route: { mode: 'auto', waypoints: [] }, color: '#22d3ee', properties: {} };
}

// Blink: LED in C10/C11, signal from pin 13 to the anode strip, cathode strip to GND.
function blink() {
    const surface = createHalfBreadboardSurface();
    const led = part('led', 'led');
    led.placement = { type: 'surface', surfaceId: surface.id, rotation: 0, bindings: { C: 'C10', A: 'C11' } };
    return createPhysicalProject({
        surfaces: [surface],
        components: [led, part('uno', 'arduino-uno')],
        wires: [
            wire('sig', componentPinRef('uno', '13'), surfaceHoleRef(surface.id, 'A11')),
            wire('gnd', surfaceHoleRef(surface.id, 'A10'), componentPinRef('uno', 'GND.1')),
        ],
    });
}

test('lesson steps go breadboard, board, parts, then ground before signal wires', () => {
    const steps = buildLessonSteps(blink());
    assert.deepEqual(steps.map(step => step.id), [steps[0].id, 'uno', 'led', 'gnd', 'sig']);
    assert.equal(steps[0].kind, 'surface');
    assert.equal(steps[3].wireKind, 'ground');
    assert.equal(steps[4].wireKind, 'signal');
});

test('lesson progress accepts any hole in the right strip', () => {
    const target = blink();
    const steps = buildLessonSteps(target);
    const current = createPhysicalProject({ surfaces: target.surfaces, components: [part('uno', 'arduino-uno')] });
    assert.equal(lessonProgress(steps, target, current), 2);

    const led = part('led', 'led');
    led.placement = { ...target.components[0].placement, bindings: { C: 'E10', A: 'B11' } };
    current.components.push(led);
    assert.equal(lessonProgress(steps, target, current), 3);

    const surfaceId = target.surfaces[0].id;
    current.wires.push(wire('mine', surfaceHoleRef(surfaceId, 'D10'), componentPinRef('uno', 'GND.1')));
    assert.equal(lessonProgress(steps, target, current), 4);
    current.wires.push(wire('mine2', componentPinRef('uno', '13'), surfaceHoleRef(surfaceId, 'E11')));
    assert.equal(lessonProgress(steps, target, current), steps.length);
});

test('a resistor counts either way round, and wires to its legs follow', () => {
    const target = getLesson('blink').build();
    const want = target.components.find(component => component.definitionId === 'resistor');
    const step = buildLessonSteps(target).find(item => item.id === want.id);
    const current = structuredClone(target);
    const have = current.components.find(component => component.id === want.id);
    const [first, second] = Object.keys(have.placement.bindings);
    [have.placement.bindings[first], have.placement.bindings[second]] = [have.placement.bindings[second], have.placement.bindings[first]];
    assert.equal(isLessonStepComplete(step, target, current), true);
    assert.equal(lessonStepHint(step, target, current), null);
    assert.equal(lessonProgress(buildLessonSteps(target), target, current), buildLessonSteps(target).length);
    // An LED the wrong way round is still wrong.
    const led = current.components.find(component => component.definitionId === 'led');
    [led.placement.bindings.A, led.placement.bindings.C] = [led.placement.bindings.C, led.placement.bindings.A];
    assert.equal(isLessonStepComplete(buildLessonSteps(target).find(item => item.id === led.id), target, current), false);
});

test('a part in the wrong strip does not complete its step', () => {
    const target = blink();
    const led = part('led', 'led');
    led.placement = { ...target.components[0].placement, bindings: { C: 'C12', A: 'C13' } };
    const current = createPhysicalProject({ surfaces: target.surfaces, components: [led] });
    const step = buildLessonSteps(target).find(item => item.id === 'led');
    assert.equal(isLessonStepComplete(step, target, current), false);
});

test('a build with fresh ids from the sidebar still completes every step', () => {
    const target = blink();
    const steps = buildLessonSteps(target);
    const board = createHalfBreadboardSurface({ id: 'bb-7' });
    const led = part('part-42', 'led');
    led.placement = { type: 'surface', surfaceId: 'bb-7', rotation: 0, bindings: { C: 'D10', A: 'D11' } };
    const current = createPhysicalProject({
        surfaces: [board],
        components: [part('part-41', 'arduino-uno'), led],
        wires: [
            wire('x1', componentPinRef('part-41', 'GND.1'), surfaceHoleRef('bb-7', 'B10')),
            wire('x2', componentPinRef('part-41', '13'), componentPinRef('part-42', 'A')),
        ],
    });
    assert.equal(lessonProgress(steps, target, current), steps.length);
});

test('every preset lesson is a valid circuit whose steps all complete on itself', () => {
    for (const lesson of listLessons()) {
        const target = lesson.build();
        for (const component of target.components.filter(item => item.placement.type === 'surface')) {
            const footprint = getFootprintDefinition(component.footprintId);
            const transform = mountedComponentTransform(target, component);
            for (const footprintPin of footprint.pins) {
                const expected = applyTransform(projectFootprintPoint(footprint, footprintPin), transform);
                const actual = holeWorldPosition(target.surfaces[0], component.placement.bindings[footprintPin.pinId]);
                assert.ok(Math.hypot(expected.x - actual.x, expected.y - actual.y) < 1e-6,
                    `${lesson.id}: ${component.id} pin ${footprintPin.pinId} is not where its footprint puts it`);
            }
        }
        const errors = validatePhysicalProject(target).all.filter(item => item.severity === 'error');
        assert.deepEqual(errors.map(item => item.id), [], lesson.id);
        const steps = buildLessonSteps(target);
        assert.equal(lessonProgress(steps, target, target), steps.length, lesson.id);
        assert.ok(lesson.code.includes('void loop()'), lesson.id);
    }
});

test('show me completes each step of a lesson from an empty workspace', () => {
    const target = listLessons().find(lesson => lesson.id === 'traffic-light').build();
    const steps = buildLessonSteps(target);
    let counter = 0;
    const ids = { surface: () => `bb-${++counter}`, component: () => `part-${++counter}`, wire: () => `wire-${++counter}` };
    const current = createPhysicalProject({});
    for (let index = 0; index < steps.length; index++) {
        assert.equal(lessonProgress(steps, target, current), index);
        assert.ok(lessonStepGhost(steps[index], target, current), `ghost for ${steps[index].id}`);
        lessonStepMutation(steps[index], target, current, ids)(current);
    }
    assert.equal(lessonProgress(steps, target, current), steps.length);
});

test('a misplaced LED gets a hint naming the leg and column', () => {
    const target = blink();
    const led = part('led', 'led');
    led.placement = { ...target.components[0].placement, bindings: { C: 'C12', A: 'C13' } };
    const current = createPhysicalProject({ surfaces: target.surfaces, components: [led] });
    const step = buildLessonSteps(target).find(item => item.id === 'led');
    assert.match(lessonStepHint(step, target, current), /short leg belongs in column 10/);
});

test('every step has a close-up area inside the circuit that contains what it places', () => {
    for (const lesson of listLessons()) {
        const target = lesson.build();
        const whole = lessonBounds(target, 30);
        for (const step of buildLessonSteps(target)) {
            const area = lessonStepBounds(step, target);
            assert.ok(area.width >= 48 && area.height >= 34, `${lesson.id}: ${step.id} too tight`);
            assert.ok(area.x + area.width > whole.x && area.x < whole.x + whole.width && area.y + area.height > whole.y && area.y < whole.y + whole.height,
                `${lesson.id}: ${step.id} is off the circuit`);
            if (step.kind !== 'wire') continue;
            const wire = target.wires.find(item => item.id === step.id);
            for (const ref of [wire.from, wire.to]) {
                const point = resolveConnectionWorldPoint(target, ref);
                assert.ok(point.x > area.x && point.x < area.x + area.width && point.y > area.y && point.y < area.y + area.height, `${lesson.id}: ${step.id} end outside`);
            }
        }
    }
});

test('every LED in the lessons and UAT starters stands dome up, like the part picture', () => {
    const projects = [...listLessons().map(lesson => [lesson.id, lesson.build()]), ...UAT_STARTER_PROJECTS.map(item => [item.task, item.data])];
    for (const [name, project] of projects) {
        for (const led of project.components.filter(component => component.definitionId === 'led' && component.placement.type === 'surface')) {
            // Rotation 0 keeps the dome above the legs; 180 would hang it over the resistor below.
            assert.equal(led.placement.rotation, 0, `${name}: ${led.id}`);
        }
    }
});

// Blink with the LED turned to point down (rotation 180) instead of up: the long
// leg stays in the resistor's column 9 and the short leg moves to column 10.
function blinkWithLed(bindings, rotation = 180) {
    const target = getLesson('blink').build();
    const current = structuredClone(target);
    current.wires = [];
    const led = current.components.find(component => component.definitionId === 'led');
    led.placement = { ...led.placement, rotation, bindings };
    return { target, current, steps: buildLessonSteps(target), led };
}

function assertFootprintFits(project, component) {
    const footprint = getFootprintDefinition(component.footprintId);
    const transform = mountedComponentTransform(project, component);
    for (const footprintPin of footprint.pins) {
        const expected = applyTransform(projectFootprintPoint(footprint, footprintPin), transform);
        const actual = holeWorldPosition(project.surfaces[0], component.placement.bindings[footprintPin.pinId]);
        assert.ok(Math.hypot(expected.x - actual.x, expected.y - actual.y) < 1e-6, `pin ${footprintPin.pinId}`);
    }
}

test('an LED pointing down but wired the same way completes the Blink LED step', () => {
    const { target, current, steps, led } = blinkWithLed({ C: 'G10', A: 'G9' });
    assertFootprintFits(current, led);
    const step = steps.find(item => item.id === led.id);
    assert.equal(isLessonStepComplete(step, target, current), true);
    assert.equal(lessonStepHint(step, target, current), null);
    assert.equal(lessonProgress(steps, target, current), steps.indexOf(step) + 1);
});

test('Blink can be finished by hand with the LED pointing down', () => {
    const { target, current, steps } = blinkWithLed({ C: 'G10', A: 'G9' });
    const surfaceId = target.surfaces[0].id;
    const ledGround = steps.find(item => item.id === 'w-led-gnd');
    // The ground wire's step follows the short leg to column 10.
    assert.match(lessonStepTitle(ledGround, target, current), /^Wire column 10 \(the red LED's short leg\) to the bottom blue − rail$/);
    assert.equal(lessonStepTitle(steps.find(item => item.id === 'w-sig'), target, current), steps.find(item => item.id === 'w-sig').title);
    const ghost = lessonStepGhost(ledGround, target, current);
    assert.deepEqual(ghost.from, resolveConnectionWorldPoint(current, surfaceHoleRef(surfaceId, 'J10')));

    current.wires.push(wire('a', componentPinRef('uno', 'GND.1'), surfaceHoleRef(surfaceId, 'BN2')));
    current.wires.push(wire('b', surfaceHoleRef(surfaceId, 'I10'), surfaceHoleRef(surfaceId, 'BN9')));
    current.wires.push(wire('c', componentPinRef('uno', '13'), surfaceHoleRef(surfaceId, 'J5')));
    assert.equal(lessonProgress(steps, target, current), steps.length);
    // The same wire to the reference's column 8 goes nowhere now, so it does not count.
    current.wires[1] = wire('b', surfaceHoleRef(surfaceId, 'J8'), surfaceHoleRef(surfaceId, 'BN9'));
    assert.equal(lessonProgress(steps, target, current), steps.indexOf(ledGround));
});

test('show me finishes Blink after the LED was placed pointing down', () => {
    const { target, current, steps } = blinkWithLed({ C: 'G10', A: 'G9' });
    let counter = 0;
    const ids = { surface: () => `bb-${++counter}`, component: () => `part-${++counter}`, wire: () => `wire-${++counter}` };
    for (let index = lessonProgress(steps, target, current); index < steps.length; index = lessonProgress(steps, target, current)) {
        assert.ok(lessonStepGhost(steps[index], target, current), `ghost for ${steps[index].id}`);
        lessonStepMutation(steps[index], target, current, ids)(current);
        assert.ok(lessonProgress(steps, target, current) > index, `show me finished ${steps[index].id}`);
    }
    assert.equal(lessonProgress(steps, target, current), steps.length);
    const errors = validatePhysicalProject(current).all.filter(item => item.severity === 'error');
    assert.deepEqual(errors.map(item => item.id), []);
});

test('an LED pointing down the wrong way round, or with its legs shorted, still fails', () => {
    for (const [bindings, rotation] of [
        [{ C: 'G9', A: 'G8' }, 180], // short leg in the resistor's column
        [{ C: 'G8', A: 'G7' }, 180], // short leg where the reference has it, long leg away from the resistor
        [{ C: 'F9', A: 'G9' }, 90], // both legs in one strip
    ]) {
        const { target, current, steps, led } = blinkWithLed(bindings, rotation);
        assertFootprintFits(current, led);
        const step = steps.find(item => item.id === led.id);
        assert.equal(isLessonStepComplete(step, target, current), false, JSON.stringify(bindings));
    }
});

test('a turned part cannot move a leg into a strip the lesson uses for something else', () => {
    const target = getLesson('blink').build();
    // Pretend the lesson also runs a wire into column 10, so the short leg has nowhere free to go there.
    target.wires.push(wire('extra', surfaceHoleRef(target.surfaces[0].id, 'J10'), surfaceHoleRef(target.surfaces[0].id, 'BP5')));
    const current = structuredClone(target);
    current.wires = [];
    const led = current.components.find(component => component.definitionId === 'led');
    led.placement = { ...led.placement, rotation: 180, bindings: { C: 'G10', A: 'G9' } };
    const step = buildLessonSteps(target).find(item => item.id === led.id);
    assert.equal(isLessonStepComplete(step, target, current), false);
});

test('the course starts with the two Start here lessons, and Blink keeps its id and build', () => {
    const lessons = listLessons();
    assert.deepEqual(lessons.slice(0, 3).map(lesson => lesson.id), ['meet-the-parts', 'breadboard', 'blink']);
    assert.ok(lessons.slice(0, 2).every(lesson => lesson.level === 'Start here' && lesson.skippable && lesson.finish));
    const blinkSteps = buildLessonSteps(getLesson('blink').build()).map(step => step.title);
    assert.deepEqual(blinkSteps, [
        'Place the breadboard', 'Place the Arduino Uno', 'Place the resistor', 'Place the red LED',
        'Wire Arduino GND to the bottom blue − rail', "Wire column 8 (the red LED's short leg) to the bottom blue − rail",
        'Wire Arduino pin 13 to column 5 (the resistor)',
    ]);
});

test('meet the parts closes a loop from 5V to GND with the last wire', () => {
    const lesson = getLesson('meet-the-parts');
    const target = lesson.build();
    const steps = lessonSteps(target, lesson);
    assert.deepEqual(steps.map(step => step.kind), ['component', 'component', 'component', 'wire', 'wire', 'wire']);
    assert.equal(target.surfaces.length, 0);
    assert.equal(steps.at(-1).id, 'w-loop');
    assert.equal(steps[3].title, 'Wire Arduino 5V to the resistor');
});

test('a free-standing resistor wired the other way round still counts', () => {
    const target = getLesson('meet-the-parts').build();
    const current = structuredClone(target);
    current.wires.find(item => item.id === 'w-5v').to.pinId = '2';
    current.wires.find(item => item.id === 'w-loop').from.pinId = '1';
    const steps = buildLessonSteps(target);
    assert.equal(lessonProgress(steps, target, current), steps.length);
    // Halfway through, the last wire's ghost starts at the free end the student left.
    current.wires = current.wires.filter(item => item.id !== 'w-loop');
    const ghost = lessonStepGhost(steps.at(-1), target, current);
    const freeEnd = resolveConnectionWorldPoint(current, componentPinRef('r1', '1'));
    assert.deepEqual(ghost.from, freeEnd);
});

test('free parts are shown, and placed by show me, next to wherever the student put the board', () => {
    const target = getLesson('meet-the-parts').build();
    const current = createPhysicalProject({ surfaces: [], components: [structuredClone(target.components[0])], wires: [] });
    current.components[0].placement.position = { x: 100, y: 50 };
    const steps = buildLessonSteps(target);
    const resistorStep = steps.find(step => step.id === 'r1');
    const ghost = lessonStepGhost(resistorStep, target, current);
    const want = target.components.find(item => item.id === 'r1').placement.position;
    assert.deepEqual(ghost.component.placement.position, { x: want.x + 70, y: want.y + 36 });
    let next = 0;
    lessonStepMutation(resistorStep, target, current, { component: () => `part-${++next}` })(current);
    assert.deepEqual(current.components.at(-1).placement.position, { x: want.x + 70, y: want.y + 36 });
});

test('breadboard basics asks the student to find a column, the other half and a power rail first', () => {
    const lesson = getLesson('breadboard');
    const target = lesson.build();
    const steps = lessonSteps(target, lesson);
    assert.deepEqual(steps.slice(0, 4).map(step => step.kind), ['surface', 'explore', 'explore', 'explore']);
    const holes = getSurfaceDefinition(target.surfaces[0]);
    const [column, otherHalf, rail] = steps.slice(1, 4);
    assert.ok(exploreStepFound(column, holes.getHole('C7')));
    assert.ok(!exploreStepFound(column, holes.getHole('H7')));
    assert.ok(exploreStepFound(otherHalf, holes.getHole('H7')));
    assert.ok(exploreStepFound(rail, holes.getHole('BP4')) && exploreStepFound(rail, holes.getHole('TP4')));
    assert.ok(!exploreStepFound(rail, holes.getHole('BN4')));
    // Finding things leaves no trace in the circuit, so the engine never ticks them off by itself.
    assert.equal(isLessonStepComplete(column, target, target), false);
    assert.equal(lessonStepGhost(column, target, target), null);
    assert.equal(lessonStepMutation(column, target, target, {}), null);
});

// A push button as it comes off the parts shelf lands turned half round from
// the lesson's (rotation 270, not 90) over the same four holes: each side of
// the switch swaps with the other, which is the same circuit.
function buttonTurnedRound(lessonId) {
    const target = getLesson(lessonId).build();
    const current = structuredClone(target);
    current.wires = [];
    const button = current.components.find(component => component.definitionId === 'pushbutton');
    button.placement = { ...button.placement, rotation: 270, bindings: { '1.l': 'F20', '1.r': 'E20', '2.l': 'F22', '2.r': 'E22' } };
    return { target, current, steps: buildLessonSteps(target), button };
}

test('a push button turned half round still completes its step and the lesson', () => {
    for (const lessonId of ['button-led', 'doorbell']) {
        const { target, current, steps, button } = buttonTurnedRound(lessonId);
        assertFootprintFits(current, button);
        const step = steps.find(item => item.id === button.id);
        assert.equal(isLessonStepComplete(step, target, current), true, lessonId);
        assert.equal(lessonStepHint(step, target, current), null, lessonId);
        // The wires the lesson asks for still land where it says.
        for (const wire of target.wires) current.wires.push({ ...structuredClone(wire), id: `mine-${wire.id}` });
        assert.equal(lessonProgress(steps, target, current), steps.length, lessonId);
    }
});

test('show me finishes a lesson after the push button went in turned half round', () => {
    const { target, current, steps } = buttonTurnedRound('button-led');
    let counter = 0;
    const ids = { surface: () => `bb-${++counter}`, component: () => `part-${++counter}`, wire: () => `wire-${++counter}` };
    for (let index = lessonProgress(steps, target, current); index < steps.length; index = lessonProgress(steps, target, current)) {
        lessonStepMutation(steps[index], target, current, ids)(current);
        assert.ok(lessonProgress(steps, target, current) > index, `show me finished ${steps[index].id}`);
    }
    const errors = validatePhysicalProject(current).all.filter(item => item.severity === 'error');
    assert.deepEqual(errors.map(item => item.id), []);
});

test('a free push button wired to the other side still counts, and wires follow it', () => {
    const target = getLesson('button-led').build();
    const button = target.components.find(component => component.definitionId === 'pushbutton');
    const current = structuredClone(target);
    current.wires = [];
    const mine = current.components.find(component => component.id === button.id);
    mine.placement = { type: 'free', position: { x: 150, y: 40 }, rotation: 0 };
    target.components.find(component => component.id === button.id).placement = structuredClone(mine.placement);
    target.wires = target.wires.filter(wire => !wire.id.startsWith('w-btn'));
    target.wires.push(wire('w-btn', componentPinRef('uno', '2'), componentPinRef(button.id, '1.l')));
    target.wires.push(wire('w-btn-gnd', componentPinRef(button.id, '2.l'), componentPinRef('uno', 'GND.2')));
    const steps = buildLessonSteps(target);
    // The student wires pin 2 to the button's other side and ground to the first.
    current.wires = target.wires.filter(item => !item.id.startsWith('w-btn')).map(item => ({ ...structuredClone(item), id: `mine-${item.id}` }));
    current.wires.push(wire('a', componentPinRef('uno', '2'), componentPinRef(button.id, '2.r')));
    assert.equal(lessonProgress(steps, target, current), steps.findIndex(step => step.id === 'w-btn-gnd'));
    current.wires.push(wire('b', componentPinRef(button.id, '1.r'), componentPinRef('uno', 'GND.2')));
    assert.equal(lessonProgress(steps, target, current), steps.length);
});

test('every breadboard part of every lesson counts when dropped on its outline as it comes off the shelf', () => {
    const solver = new BreadboardSnapSolver();
    for (const lesson of listLessons()) {
        const target = lesson.build();
        const steps = lessonSteps(target, lesson);
        for (const want of target.components.filter(component => component.placement?.type === 'surface')) {
            const surface = target.surfaces.find(item => item.id === want.placement.surfaceId);
            const definition = getSurfaceDefinition(surface);
            const strips = placement => new Set(Object.values(placement.bindings).map(holeId => definition.getHole(holeId).electricalGroup));
            const wantStrips = [...strips(want.placement)].sort().join();
            const step = steps.find(item => item.id === want.id);
            let landed = 0;
            // Drop it with the pointer over each of the outline's holes.
            for (const holeId of Object.values(want.placement.bindings)) {
                const current = structuredClone(target);
                current.wires = [];
                const index = current.components.findIndex(component => component.id === want.id);
                const fresh = createComponentInstance({ id: want.id, definitionId: want.definitionId,
                    footprintId: defaultFootprintForComponent(want.definitionId).id, properties: want.properties });
                current.components[index] = fresh;
                const candidate = solver.solve({ project: current, component: fresh, pointerWorld: holeWorldPosition(surface, holeId),
                    surfaceId: surface.id, preferredRotation: fresh.placement.rotation });
                if (!candidate || [...strips(candidate)].sort().join() !== wantStrips) continue;
                fresh.footprintId = candidate.footprintId;
                fresh.placement = { type: 'surface', surfaceId: surface.id, rotation: candidate.rotation, bindings: candidate.bindings };
                landed += 1;
                assert.equal(isLessonStepComplete(step, target, current), true,
                    `${lesson.id} ${want.id} dropped at ${holeId} (rotation ${candidate.rotation})`);
                for (const wire of target.wires) current.wires.push({ ...structuredClone(wire), id: `mine-${wire.id}` });
                assert.equal(lessonProgress(steps.filter(item => item.kind !== 'explore'), target, current),
                    steps.filter(item => item.kind !== 'explore').length, `${lesson.id} ${want.id} wires at ${holeId}`);
            }
            assert.ok(landed > 0, `${lesson.id} ${want.id} lands on its outline somewhere`);
        }
    }
});
