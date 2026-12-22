// The planner behind the AI assistant: a request in loose words becomes a checked circuit, or an
// error that says what would work.
import test from 'node:test';
import assert from 'node:assert/strict';

import { boardPinOf, planCircuitChange } from '../src/ai/circuit-change.js';
import { findBoardPin, findPartId, findPartPin, pinNamesOf } from '../src/ai/part-names.js';
import { autoWirePhysicalStore } from '../src/physical/automation.js';
import { PhysicalCircuitStore } from '../src/physical/circuit-store.js';
import { ConnectivityResolver } from '../src/physical/connectivity.js';
import { validatePhysicalProject } from '../src/physical/validation.js';

function workspace(...requests) {
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    store.clear();
    const plan = request => planCircuitChange(store.project, request, { newWireId: () => store.newWireId() });
    const apply = request => {
        const result = plan(request);
        store.transaction('test', project => Object.assign(project, structuredClone(result.project)));
        return result;
    };
    requests.forEach(apply);
    return { store, plan, apply };
}
const part = (store, definitionId) => store.project.components.find(component => component.definitionId === definitionId);
const errorsOf = store => validatePhysicalProject(store.project).errors;
// Every part pin on the same net as this board pin.
function onBoardPin(store, pinId) {
    const nets = new ConnectivityResolver(store.project);
    const board = { type: 'component-pin', componentId: part(store, 'arduino-uno').id, pinId };
    return store.project.components.filter(item => item.definitionId !== 'arduino-uno').flatMap(item => pinNamesOf(item.definitionId)
        .filter(pin => nets.areConnected(board, { type: 'component-pin', componentId: item.id, pinId: pin })).map(() => item.definitionId));
}
const LED_9 = { add: [{ part: 'led', id: 'led1' }], wires: ['led1.A to uno.9'] };

test('names a beginner or a small model would write find the real part and pin', () => {
    for (const name of ['9', 'D9', 'd9', 'pin 9']) assert.equal(findBoardPin('arduino-uno', name), '9', name);
    assert.equal(findPartPin('led', 'anode'), 'A');
    assert.equal(findPartPin('led', 'cathode'), 'C');
    assert.equal(findPartId('LED'), 'led');
    assert.equal(findPartId('Arduino Uno'), 'arduino-uno');
});

test('an LED on pin 9 works however the pins are named', () => {
    for (const wires of [['led1.A to uno.9'], ['led1.anode to uno.D9'], ['uno.9 to led1.A'], ['led1.A to uno.9', 'led1.C to uno.GND']]) {
        const { store } = workspace({ ...LED_9, wires });
        assert.deepEqual(onBoardPin(store, '9'), ['resistor'], wires.join(', '));
        assert.deepEqual(errorsOf(store), [], wires.join(', '));
    }
});

test('an LED added to a circuit keeps the parts and wires that are there', () => {
    const { store, apply } = workspace(LED_9);
    const before = new Map(store.project.components.map(item => [item.id, JSON.stringify(item.placement ?? item.position)]));
    apply({ add: [{ part: 'led', id: 'led2' }], wires: ['led2.A to uno.10'] });
    assert.deepEqual(onBoardPin(store, '9'), ['resistor']);
    assert.deepEqual(onBoardPin(store, '10'), ['resistor']);
    for (const [id, place] of before) {
        const now = store.project.components.find(item => item.id === id);
        assert.equal(JSON.stringify(now.placement ?? now.position), place, `${id} did not move`);
    }
    assert.deepEqual(errorsOf(store), []);
});

test('a wired part moves to another pin and leaves the old one free', () => {
    const { store, apply } = workspace(LED_9);
    apply({ wires: ['led1.A to uno.10'] });
    assert.deepEqual(onBoardPin(store, '9'), []);
    assert.deepEqual(onBoardPin(store, '10'), ['resistor']);
    assert.equal(store.project.components.filter(item => item.definitionId === 'resistor').length, 1);
    assert.deepEqual(errorsOf(store), []);
});

test('a buzzer goes on any digital pin, because tone() needs no PWM', () => {
    const { store } = workspace({ add: [{ part: 'buzzer', id: 'bz1' }], wires: ['bz1 to uno.8'] });
    assert.ok(onBoardPin(store, '8').includes('buzzer'));
    assert.deepEqual(errorsOf(store), []);
});

test('an impossible request says what would work and leaves the project as it was', () => {
    const { store, plan } = workspace(LED_9);
    const before = JSON.stringify(store.project);
    assert.throws(() => plan({ add: [{ part: 'led', id: 'led2' }], wires: ['led2.A to uno.55'] }), /55[\s\S]*A5/);
    assert.throws(() => plan({ add: [{ part: 'servo', id: 's1' }], wires: ['s1.PWM to uno.8'] }), /PWM|pin 8/i);
    assert.throws(() => plan({ add: [{ part: 'flux capacitor', id: 'x' }] }), /flux capacitor/);
    assert.throws(() => plan({ add: [{ part: 'led', id: 'led2' }], wires: ['led2.A to uno.9'] }), /9/);
    assert.equal(JSON.stringify(store.project), before);
});

test('remove takes the part and its resistor wires away, and asking for what is already so changes nothing', () => {
    const { store, plan, apply } = workspace(LED_9);
    assert.equal(plan({ wires: ['led1.A to uno.9'] }).changed, false);
    apply({ remove: ['led1'] });
    assert.equal(part(store, 'led'), undefined);
    assert.deepEqual(errorsOf(store), []);
});

const joined = (store, a, b) => {
    const [from, to] = [a, b].map(([componentId, pinId]) => ({ type: 'component-pin', componentId, pinId }));
    return new ConnectivityResolver(store.project).areConnected(from, to);
};
const partsOnIoPins = store => Array.from({ length: 14 }, (_, pin) => onBoardPin(store, String(pin))).flat();

test('two parts swap pins in one request, also when the student drew the wires', () => {
    for (const byHand of [false, true]) {
        const { store, apply } = workspace(LED_9, { add: [{ part: 'led', id: 'led2' }], wires: ['led2.A to uno.10'] });
        if (byHand) store.transaction('test', project => {
            for (const wire of project.wires) wire.properties = {};
            for (const component of project.components) delete component.properties.provenance;
            project.properties.netlistIntent = [];
        });
        apply({ wires: ['led1.A to uno.10', 'led2.A to uno.9'] });
        const pinOf = id => ['9', '10'].filter(pin => boardPinOf(store.project, store.project.components.find(item => item.id === id), 'A')?.pinId === pin);
        assert.deepEqual([pinOf('led1'), pinOf('led2')], [['10'], ['9']], byHand ? 'drawn by hand' : 'wired by Elera');
        assert.deepEqual(errorsOf(store), []);
    }
    // A part that is not moving still keeps its pin.
    const { plan } = workspace(LED_9, { add: [{ part: 'led', id: 'led2' }], wires: ['led2.A to uno.10'] });
    assert.throws(() => plan({ wires: ['led1.A to uno.10'] }), /already used by led2/);
});

test('an LED works on an analog pin when asked, and stays there when Auto Wire runs again', () => {
    const { store, plan } = workspace({ add: [{ part: 'led', id: 'led1' }], wires: ['led1.A to uno.A0'] });
    assert.deepEqual(onBoardPin(store, 'A0'), ['resistor']);
    autoWirePhysicalStore(store);
    assert.deepEqual(onBoardPin(store, 'A0'), ['resistor']);
    assert.deepEqual(errorsOf(store), []);
    assert.throws(() => plan({ add: [{ part: 'servo', id: 's1' }], wires: ['s1.PWM to uno.A1'] }), /PWM/);
});

test('an LED on an I2C pin and an I2C display cannot share it', () => {
    const { plan } = workspace({ add: [{ part: 'led', id: 'led1' }], wires: ['led1.A to uno.A4'] });
    assert.throws(() => plan({ add: ['lcd1602'] }), /A4 carries the I2C signal/);
});

test('a button in line with an LED is wired as asked, with a resistor and no board pin', () => {
    const wirings = [
        ['uno.5V to b.1.l', 'b.2.l to a.A', 'a.C to uno.GND'],
        ['uno.5V to b.1.l', 'b.2.l to a.A'],
        ['5V to b', 'b to a'],
        // Both legs named are on the same side of the button.
        ['uno.5V to b.1.l', 'b.1.r to a.A', 'a.C to uno.GND'],
        ['a.A to b.2.l', 'b.2.l to uno.5V', 'a.C to uno.GND'],
    ];
    for (const wires of wirings) {
        const { store } = workspace({ add: [{ part: 'led', id: 'a' }, { part: 'pushbutton', id: 'b' }], wires });
        const check = when => {
            const name = `${wires.join(', ')} ${when}`;
            const resistor = part(store, 'resistor');
            assert.equal(store.project.components.filter(item => item.definitionId === 'resistor').length, 1, name);
            assert.deepEqual(partsOnIoPins(store), [], name);
            const [power, load] = joined(store, ['b', '1.l'], [part(store, 'arduino-uno').id, '5V']) ? ['1.l', '2.l'] : ['2.l', '1.l'];
            assert.ok(joined(store, ['b', power], [part(store, 'arduino-uno').id, '5V']), name);
            assert.ok(['1', '2'].some(pin => joined(store, ['b', load], [resistor.id, pin])), name);
            assert.ok(['1', '2'].some(pin => joined(store, ['a', 'A'], [resistor.id, pin])), name);
            assert.ok(boardPinOf(store.project, part(store, 'led'), 'C').pinId.startsWith('GND'), name);
            assert.deepEqual(validatePhysicalProject(store.project).all.filter(item => item.severity !== 'info'), [], name);
        };
        check('after the change');
        // Auto Wire used to ground the button here, which shorts 5V when it is pressed.
        autoWirePhysicalStore(store);
        check('after Auto Wire');
    }
});

test('a button put in line with an LED that is already wired takes it off its pin', () => {
    const { store, apply } = workspace(LED_9, { add: [{ part: 'pushbutton', id: 'b' }], wires: ['b to uno.2'] });
    apply({ wires: ['5V to b.1.l', 'b.2.l to led1.A'] });
    assert.deepEqual(partsOnIoPins(store), []);
    assert.equal(store.project.components.filter(item => item.definitionId === 'resistor').length, 1);
    assert.deepEqual(errorsOf(store), []);
    apply({ remove: ['led1'] });
    assert.equal(part(store, 'resistor'), undefined, 'the resistor goes with the LED it was added for');
});

test('an LED switched by a transistor keeps its ground through the transistor', () => {
    const { store } = workspace({
        add: [{ part: 'led', id: 'a' }, { part: 'transistor-npn', id: 'q' }, { part: 'resistor', id: 'r', value: '1k' }],
        wires: ['uno.9 to r.1', 'r.2 to q.B', 'q.E to uno.GND', 'a.C to q.C', 'a.A to uno.5V'],
    });
    autoWirePhysicalStore(store);
    assert.equal(boardPinOf(store.project, part(store, 'led'), 'C'), null);
    assert.deepEqual(validatePhysicalProject(store.project).all.filter(item => item.severity !== 'info'), []);
});

test('a motor straight on a pin is refused with what to use instead', () => {
    const { plan } = workspace({ add: ['arduino-uno'] });
    assert.throws(() => plan({ add: [{ part: 'dc-motor', id: 'm' }], wires: ['m.+ to uno.9', 'm.- to uno.GND'] }), /transistor/);
});

test('every segment of a display gets its resistor, and a parts-only keypad is reported as not wired', () => {
    const { store, plan } = workspace({
        add: [{ part: 'seven-segment', id: 's' }], wires: ['s.A to uno.2', 's.B to uno.3', 's.C to uno.4', 's.COM.2 to uno.GND'],
    });
    assert.equal(store.project.components.filter(item => item.definitionId === 'resistor').length, 3);
    assert.deepEqual(['2', '3', '4'].map(pin => onBoardPin(store, pin)), [['resistor'], ['resistor'], ['resistor']]);
    assert.match(plan({ add: ['membrane-keypad'] }).notes.join(' '), /Not wired yet: Membrane Keypad/);
});

test('the preview names the board when a part or a wire goes to another one', () => {
    const { plan } = workspace(LED_9);
    assert.ok(plan({ remove: ['uno'], add: [{ part: 'arduino-nano', id: 'nano' }], wires: ['led1.A to nano.9'] }).lines
        .includes('Move LED long leg (+) to pin 9 on the Arduino Nano'));
    assert.ok(plan({ add: [{ part: 'arduino-uno', id: 'uno2' }], wires: ['uno.10 to uno2.11'] }).lines
        .includes('Connect Arduino Uno (uno) 10 to Arduino Uno (uno2) 11'));
});
