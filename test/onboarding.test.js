import test from 'node:test';
import assert from 'node:assert/strict';

import {
    TOUR_SEEN_KEY, TOUR_STEPS, besideBoard, buildTourScenes, cleanWiring, isOrthogonal, markTourSeen, messyWiring,
    polylineCrossesBox, polylineCrossings, projectRoutes, sceneBounds, shouldAutoShowTour, sketchExcerpt,
} from '../src/onboarding/tour.js';
import { getLesson } from '../src/lessons/catalog.js';
import { componentRoutingObstacles } from '../src/physical/routing.js';
import { validatePhysicalProject } from '../src/physical/validation.js';

function memoryStorage(initial = {}) {
    const values = new Map(Object.entries(initial));
    return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
}

const scenes = buildTourScenes({ preferences: { autoWireLedResistors: true } });
const ledBox = project => componentRoutingObstacles(project, { margin: 0 }).find(box => box.id === 'led');

test('the tour is short and covers the five things a beginner needs first', () => {
    assert.deepEqual(TOUR_STEPS.map(step => step.id), ['place', 'wire', 'tidy', 'learn', 'code']);
    for (const step of TOUR_STEPS) {
        assert.ok(step.title.length <= 40, step.id);
        assert.ok(step.body.split(/\s+/).length <= 40, `${step.id} body is too long to read at a glance`);
        assert.ok(scenes[step.id]?.frames.length >= 2, `${step.id} has real project states to switch between`);
    }
});

test('the tour opens by itself once, on a fresh canvas only', () => {
    const storage = memoryStorage();
    assert.equal(shouldAutoShowTour({ storage }), true);
    assert.equal(shouldAutoShowTour({ storage, hasWork: true }), false, 'someone with parts on the canvas is not new');
    assert.equal(shouldAutoShowTour({ storage, hash: '#p=abc' }), false, 'a share link opens a circuit instead');
    assert.equal(shouldAutoShowTour({ storage, hash: '#s=0123456789abcdef' }), false);
    markTourSeen(storage);
    assert.equal(storage.getItem(TOUR_SEEN_KEY), '1');
    assert.equal(shouldAutoShowTour({ storage }), false);
});

test('storage that refuses access never traps the student in the tour', () => {
    const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
    assert.equal(shouldAutoShowTour({ storage: broken }), false);
    assert.doesNotThrow(() => markTourSeen(broken));
    assert.equal(shouldAutoShowTour({ storage: null }), true);
});

test('every picture is a real schema-4 project with its parts seated in breadboard holes', () => {
    for (const [id, scene] of Object.entries(scenes)) {
        for (const [index, frame] of scene.frames.entries()) {
            assert.equal(frame.project.schemaVersion, 4, `${id}[${index}]`);
            const { errors } = validatePhysicalProject(frame.project);
            assert.deepEqual(errors, [], `${id}[${index}] is a valid circuit`);
            const led = frame.project.components.find(component => component.definitionId === 'led');
            if (led) assert.equal(led.placement.type, 'surface', `${id}[${index}] LED sits in the breadboard`);
            assert.ok(frame.caption, `${id}[${index}] says what it shows`);
        }
        assert.ok(scene.bounds.width > 0 && scene.bounds.height > 0, `${id} has one frame for all its pictures`);
    }
});

test('placing a part adds it to the board without wires, and Auto Wire then connects it', () => {
    const [empty, placed] = scenes.place.frames.map(frame => frame.project);
    assert.ok(!empty.components.some(component => component.definitionId === 'led'));
    assert.equal(placed.components.length, empty.components.length + 1);
    assert.equal(placed.wires.length, 0);
    assert.equal(scenes.place.frames[1].highlight, 'led', 'the new part is marked');

    const [before, after] = scenes.wire.frames.map(frame => frame.project);
    assert.deepEqual(before, placed);
    assert.equal(scenes.wire.frames[1].tool, 'autoWire');
    assert.ok(after.wires.length >= 2, 'Auto Wire added wires');
    assert.ok(after.wires.every(wire => wire.route.mode === 'auto'));
    // Auto Wire never moves parts.
    for (const component of before.components) {
        assert.deepEqual(after.components.find(item => item.id === component.id).placement, component.placement);
    }
    assert.match(scenes.wire.frames[1].caption, new RegExp(`${after.wires.length} wires`));
});

test('the messy wiring breaks every rule and Clean\'s result keeps them all', () => {
    const [messy, tidy] = scenes.tidy.frames.map(frame => frame.project);
    assert.deepEqual(scenes.tidy.frames.map(frame => frame.view), ['messy', 'tidy']);
    assert.deepEqual(messy.wires.map(wire => [wire.id, wire.from, wire.to]), tidy.wires.map(wire => [wire.id, wire.from, wire.to]),
        'the same connections, only routed differently');
    assert.deepEqual(messy.components, tidy.components, 'Clean only touches routes');

    const messyRoutes = projectRoutes(messy);
    assert.ok(polylineCrossings(messyRoutes).length >= 1, 'messy wires cross');
    assert.ok(messyRoutes.some(points => !isOrthogonal(points)), 'messy wires cut corners');
    assert.ok(messyRoutes.some(points => polylineCrossesBox(points, ledBox(messy))), 'a messy wire runs over the LED');

    const tidyRoutes = projectRoutes(tidy);
    assert.equal(polylineCrossings(tidyRoutes).length, 0, 'tidy wires never cross');
    assert.ok(tidyRoutes.every(isOrthogonal), 'tidy wires only use square corners');
    assert.ok(!tidyRoutes.some(points => polylineCrossesBox(points, ledBox(tidy))), 'tidy wires stay off the LED');
    assert.ok(tidy.wires.every(wire => wire.route.mode === 'auto'));
    assert.deepEqual(scenes.wire.frames[1].project.wires, tidy.wires, 'Clean gives back Auto Wire\'s own routes');
});

test('messyWiring and cleanWiring are real route changes on wire objects', () => {
    const wired = scenes.wire.frames[1].project;
    const messy = messyWiring(wired, 'led');
    assert.ok(messy.wires.some(wire => wire.route.mode === 'manual' && wire.route.waypoints.length));
    assert.ok(cleanWiring(messy).wires.every(wire => wire.route.mode === 'auto' && !wire.route.waypoints.length));
    assert.notEqual(messy, wired, 'the original project is not changed');
    assert.ok(wired.wires.every(wire => wire.route.mode === 'auto'));
});

test('the lesson step builds the Blink lesson one checked step at a time', () => {
    const frames = scenes.learn.frames;
    const target = besideBoard(getLesson('blink').build());
    const total = target.surfaces.length + target.components.length + target.wires.length;
    assert.equal(frames.length, total);
    frames.forEach((frame, index) => {
        const count = frame.project.surfaces.length + frame.project.components.length + frame.project.wires.length;
        assert.equal(count, index + 1, 'each step adds one thing');
        assert.match(frame.caption, new RegExp(`^Step ${index + 1} of ${total}: `));
    });
    assert.deepEqual(frames.at(-1).project.wires, target.wires);
});

test('the code step blinks the real LED and shows the lesson\'s loop', () => {
    const states = scenes.code.frames.map(frame => frame.simulation.led.value);
    assert.deepEqual(states, [false, true]);
    assert.match(scenes.code.code, /^void loop\(\) \{/);
    assert.match(scenes.code.code, /digitalWrite\(LED_PIN, HIGH\);/);
    assert.ok(!scenes.code.code.includes('//'), 'comments are dropped so lines fit');
    assert.equal(sketchExcerpt('int x;\nvoid loop() {\n  go(); // note\n}'), 'void loop() {\n  go();\n}');
});

test('the tour shows the Uno beside the breadboard so the picture is wide', () => {
    const moved = besideBoard(getLesson('blink').build());
    const [board] = componentRoutingObstacles(moved, { margin: 0 }).filter(box => box.id === 'uno');
    const breadboard = moved.surfaces[0].transform;
    assert.ok(board.right <= breadboard.x, 'the Uno sits left of the breadboard');
    const bounds = sceneBounds([moved]);
    assert.ok(bounds.width > bounds.height * 2);
});

test('crossing helpers count real crossings only', () => {
    // Wires that meet at an end do not count as crossing.
    assert.equal(polylineCrossings([[{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 10, y: 0 }, { x: 10, y: 10 }]]).length, 0);
    assert.deepEqual(polylineCrossings([[{ x: 0, y: 0 }, { x: 10, y: 10 }], [{ x: 0, y: 10 }, { x: 10, y: 0 }]]), [{ x: 5, y: 5 }]);
    const box = { left: 4, right: 6, top: 4, bottom: 6 };
    assert.equal(polylineCrossesBox([{ x: 0, y: 5 }, { x: 10, y: 5 }], box), true);
    assert.equal(polylineCrossesBox([{ x: 0, y: 5 }, { x: 5, y: 5 }], box), false, 'a wire ending at a leg inside the part is fine');
});
