import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { getLesson, listLessons } from '../src/lessons/catalog.js';
import { advance, AvrRunner, CPU_HZ, parseIntelHex } from '../src/simulation/avr-runner.js';
import { createCircuitSimulation } from '../src/simulation/circuit-io.js';
import { compileSketch, DEFAULT_SKETCH, prebuiltHex } from '../src/simulation/compile.js';
import { writeSketch } from '../src/simulation/sketch-writer.js';
import { componentPinRef } from '../src/physical/model.js';

// Programs built by scripts/compile-test-programs.mjs; names starting "mega" are Mega builds.
const programs = JSON.parse(readFileSync(new URL('./fixtures/programs.json', import.meta.url), 'utf8'));

// A lesson circuit with its Uno swapped for a Mega; the pin names it uses exist on both.
function megaVersion(project) {
    const board = project.components.find(component => component.definitionId === 'arduino-uno');
    Object.assign(board, { definitionId: 'arduino-mega', footprintId: 'free:arduino-mega' });
    return project;
}

function circuit(boardId, parts, links) {
    const board = { id: 'board', definitionId: boardId, footprintId: `free:${boardId}`, properties: {}, placement: { type: 'free', position: { x: 0, y: 0 }, rotation: 0 } };
    const project = getLesson('blink').build();
    project.components = [board, ...parts.map(([id, definitionId]) => ({
        id, definitionId, footprintId: `free:${definitionId}`, properties: {}, placement: { type: 'free', position: { x: 0, y: 0 }, rotation: 0 },
    }))];
    project.wires = links.map(([a, b], index) => ({
        id: `w${index}`, from: componentPinRef(...a.split(':')), to: componentPinRef(...b.split(':')),
        color: '#fff', route: { mode: 'auto', waypoints: [] }, properties: {},
    }));
    return createCircuitSimulation(project);
}

// Runs the program, clearing the pin-mode stop that advance() normally handles.
function runFor(runner, seconds) {
    const end = runner.cpu.cycles + seconds * CPU_HZ;
    while (runner.cpu.cycles < end) {
        runner.modesChanged = false;
        runner.run(end - runner.cpu.cycles);
    }
}

test('a Mega program gets its timers, analog inputs, interrupts, I2C and Serial', () => {
    let serial = '';
    const runner = new AvrRunner(programs['mega:basics'], { chip: 'atmega2560', onSerial: text => { serial += text; } });
    const written = [];
    runner.i2c.set(0x3c, { begin() {}, write: value => written.push(value), read: () => 0 });
    runner.setInput('A0', .2);
    runner.setInput('A8', .8);
    runFor(runner, .05);
    // Five rising edges on pin 3 (INT5) while the sketch counts them.
    for (let edge = 0; edge < 5; edge++) {
        runner.drive('3', true);
        runFor(runner, .001);
        runner.drive('3', false);
        runFor(runner, .001);
    }
    runner.sample();
    runFor(runner, .4);
    const pins = runner.sample();

    assert.match(serial, /^mega ok i2c=0\r\n/);
    assert.deepEqual(written, [0x42]);
    assert.match(serial, /a0=20[45] a8=81[89] edges=5 ms=\d+/);
    // analogWrite on timers 5 (pin 44), 2 (pin 9) and 3 (pin 2), all at about 490 Hz.
    for (const [pin, level] of [['44', .25], ['9', .5], ['2', .75]]) {
        assert.ok(Math.abs(pins[pin].level - level) < .01, `pin ${pin} level ${pins[pin].level}`);
        assert.ok(Math.abs(pins[pin].frequency - 490) < 2, `pin ${pin} frequency ${pins[pin].frequency}`);
    }
    // Pins 13 (port B) and 22 (port A) blink: high about half the time.
    for (const pin of ['13', '22']) assert.ok(Math.abs(pins[pin].level - .5) < .02, `pin ${pin} level ${pins[pin].level}`);
});

test('the written code turns a servo from a knob on a Mega', () => {
    const project = megaVersion(getLesson('servo-knob').build());
    const written = writeSketch(project);
    assert.equal(written.error, undefined);
    assert.equal(written.code, writeSketch(megaVersion(getLesson('servo-knob').build())).code);
    const simulation = createCircuitSimulation(project);
    assert.equal(simulation.chip, 'atmega2560');
    assert.equal(simulation.compileBoard, 'mega');
    const runner = new AvrRunner(programs['mega-written:servo-knob'], { chip: simulation.chip });
    let state;
    for (let frame = 0; frame < 30; frame++) state = advance(runner, simulation, { pot: 1 }, CPU_HZ / 100);
    assert.ok(state.components.servo.angle >= 175, `angle ${state.components.servo.angle}`);
    for (let frame = 0; frame < 30; frame++) state = advance(runner, simulation, { pot: .5 }, CPU_HZ / 100);
    assert.ok(Math.abs(state.components.servo.angle - 90) <= 4, `angle ${state.components.servo.angle}`);
});

test('an LCD on the Mega I2C pins shows text, from pins 20 and 21 or the SDA and SCL header', () => {
    for (const [sda, scl] of [['20', '21'], ['SDA', 'SCL']]) {
        const simulation = circuit('arduino-mega', [['lcd', 'lcd1602']], [
            ['lcd:VCC', 'board:5V'], ['lcd:GND', 'board:GND.1'], ['lcd:SDA', `board:${sda}`], ['lcd:SCL', `board:${scl}`],
        ]);
        const runner = new AvrRunner(programs['mega:lcdAndClock'], { chip: simulation.chip });
        let state;
        for (let frame = 0; frame < 50; frame++) state = advance(runner, simulation, {}, CPU_HZ / 100);
        assert.equal(String.fromCharCode(...state.components.lcd.characters), 'Hello           OK              ', `${sda}/${scl}`);
    }
    // The Uno's I2C pins mean nothing on a Mega.
    const wrong = circuit('arduino-mega', [['lcd', 'lcd1602']], [
        ['lcd:VCC', 'board:5V'], ['lcd:GND', 'board:GND.1'], ['lcd:SDA', 'board:A4'], ['lcd:SCL', 'board:A5'],
    ]);
    assert.deepEqual(wrong.i2c, []);
});

test('written code for a Mega uses its own PWM pins', () => {
    const project = megaVersion(getLesson('blink').build());
    const toLed = project.wires.find(wire => wire.from.componentId === 'uno' && wire.from.pinId === '13');
    const rewire = pinId => {
        toLed.from.pinId = pinId;
        return writeSketch(project).code;
    };
    assert.match(rewire('44'), /analogWrite\(LED_PIN/);
    assert.match(rewire('22'), /digitalWrite\(LED_PIN/);
});

test('boards the simulator cannot run say so in plain words', () => {
    const esp32 = circuit('esp32-devkit-v1', [], []);
    assert.match(esp32.error, /Uno, Nano or Mega/);
    assert.equal(circuit('arduino-nano', [], []).chip, 'atmega328p');
});

test('programs are read past 64 KB and checked against the right chip', () => {
    // Extended linear address record 0x0001, then one byte at 0x10000.
    const hex = ':020000040001F9\n:0100000042BD\n:00000001FF\n';
    assert.equal(parseIntelHex(hex, 0x40000)[0x10000], 0x42);
    assert.throws(() => parseIntelHex(hex), /too big for an Arduino Uno/);
    assert.throws(() => new AvrRunner(hex), /too big for an Arduino Uno/);
    assert.equal(new AvrRunner(hex, { chip: 'atmega2560' }).chip, 'atmega2560');
});

test('code is built for the board on the canvas', async () => {
    const lessonCode = getLesson('blink').code;
    assert.notEqual(prebuiltHex(lessonCode, 'mega'), prebuiltHex(lessonCode));
    const blink = `${lessonCode}\n// changed`;
    assert.equal(prebuiltHex(blink, 'mega'), null);
    const sent = [];
    const fetchImpl = async (url, options) => {
        sent.push(JSON.parse(options.body));
        return { json: async () => ({ hex: ':00000001FF' }) };
    };
    assert.deepEqual(await compileSketch(blink, { board: 'mega', server: 'https://compile.test', fetchImpl }), { hex: ':00000001FF' });
    assert.deepEqual(sent, [{ sketch: blink, board: 'mega' }]);
});

test('every lesson still runs instantly after swapping its Uno for a Mega', () => {
    for (const code of [DEFAULT_SKETCH, ...listLessons().map(lesson => lesson.code)]) {
        assert.ok(prebuiltHex(code, 'mega'), `run "node scripts/compile-lesson-sketches.mjs <compile server>" after editing lesson code:\n${code.split('\n')[0]}`);
    }
    const lesson = getLesson('button-led');
    const simulation = createCircuitSimulation(megaVersion(lesson.build()));
    const runner = new AvrRunner(prebuiltHex(lesson.code, 'mega'), { chip: simulation.chip });
    const step = values => {
        let state;
        for (let frame = 0; frame < 20; frame++) state = advance(runner, simulation, values, CPU_HZ / 100);
        return state.components.led.value;
    };
    assert.equal(step({}), false);
    assert.equal(step({ btn: 1 }), true);
    assert.equal(step({}), false);
});
