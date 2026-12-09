import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { getLesson } from '../src/lessons/catalog.js';
import { advance, CPU_HZ } from '../src/simulation/avr-runner.js';
import { createCircuitSimulation } from '../src/simulation/circuit-io.js';
import { prebuiltHex, starterSketch } from '../src/simulation/compile.js';
import { createRunner } from '../src/simulation/runners.js';
import { boardProfile, pinNumberHint } from '../src/simulation/simulated-boards.js';
import { writeSketch } from '../src/simulation/sketch-writer.js';

// Programs built by scripts/compile-test-programs.mjs; names starting "franzininho" are ATtiny85 builds.
const programs = JSON.parse(readFileSync(new URL('./fixtures/programs.json', import.meta.url), 'utf8'));

// A lesson circuit with its Uno swapped for a Franzininho: A0 moves to PB2 (read as A1), pin 9 to PB4.
const FRANZININHO_PIN = { '5V': 'VCC.1', 'GND.1': 'GND.1', A0: 'PB2', 9: 'PB4', 13: 'PB1', 2: 'PB3' };
function franzininhoVersion(project) {
    const board = project.components.find(component => component.definitionId === 'arduino-uno');
    Object.assign(board, { definitionId: 'franzininho', footprintId: 'free:franzininho' });
    for (const wire of project.wires) for (const end of [wire.from, wire.to]) {
        if (end.componentId === board.id) end.pinId = FRANZININHO_PIN[end.pinId];
    }
    return project;
}

function runFor(runner, seconds) {
    const end = runner.cpu.cycles + seconds * CPU_HZ;
    while (runner.cpu.cycles < end) {
        runner.modesChanged = false;
        runner.run(end - runner.cpu.cycles);
    }
}

test('an ATtiny85 program gets its pins, PWM, analog input, INT0 and software Serial', async () => {
    let serial = '';
    const runner = await createRunner('attiny85', programs['franzininho:basics'], { onSerial: text => { serial += text; } });
    runner.setInput('PB3', .25);
    runFor(runner, .3);
    for (let press = 0; press < 3; press++) {
        runner.drive('PB2', true);
        runFor(runner, .002);
        runner.drive('PB2', false);
        runFor(runner, .002);
    }
    runner.sample();
    runFor(runner, .8);
    const pins = runner.sample();

    // The core sends Serial by timing PB0 itself; the runner reads it back at 9600 baud.
    // PB3 is both the pulled-up input and analog input 3: a quarter of 5 V reads 256.
    assert.match(serial, /a3=25[56] d3=0 presses=3 ms=\d+\r\n/);
    assert.ok(Math.abs(pins.PB4.level - .25) < .01, `PB4 level ${pins.PB4.level}`);
    assert.ok(Math.abs(pins.PB4.frequency - 977) < 2, `PB4 frequency ${pins.PB4.frequency}`);
    // HIGH for 100 ms, then LOW for 100 ms plus the time printing takes at 9600 baud.
    assert.ok(pins.PB1.level > .38 && pins.PB1.level < .48, `PB1 level ${pins.PB1.level}`);
    assert.equal(pins.PB3.pullup, true);
});

test('tone and PWM on PB1 use the ATtiny85 timers', async () => {
    const runner = await createRunner('attiny85', programs['franzininho:tone']);
    runFor(runner, .1);
    runner.sample();
    runFor(runner, .2);
    const pins = runner.sample();
    assert.ok(Math.abs(pins.PB3.frequency - 440) < 1, `tone ${pins.PB3.frequency}`);
    // Tone takes Timer 1, so PB1's PWM stops as on a real chip; it stays at its last level.
    assert.equal(pins.PB1.output, true);
});

test('the written code dims an LED from a knob on a Franzininho', async () => {
    const project = franzininhoVersion(getLesson('knob-dimmer').build());
    const written = writeSketch(project);
    assert.equal(written.error, undefined);
    // analogRead takes the A name (A1 is PB2); analogWrite takes the pin number.
    assert.match(written.code, /KNOB_PIN = A1;/);
    assert.match(written.code, /LED_PIN = 4;/);
    assert.match(written.code, /analogWrite\(LED_PIN/);
    const simulation = createCircuitSimulation(project);
    assert.equal(simulation.chip, 'attiny85');
    assert.equal(simulation.compileBoard, 'franzininho');
    const runner = await createRunner(simulation.chip, programs['franzininho-written:knob-dimmer']);
    const turn = (pot, frames) => {
        let state;
        for (let frame = 0; frame < frames; frame++) state = advance(runner, simulation, { pot }, CPU_HZ / 100);
        return { led: state.components.led, pulse: runner.sample({ reset: false }).PB4.pulseMicros };
    };
    // 977 Hz PWM: each period is 1024 us, so the HIGH pulse grows with the knob.
    const low = turn(.1, 30);
    const high = turn(.9, 30);
    assert.ok(Math.abs(low.pulse - 102) < 10, `pulse ${low.pulse}`);
    assert.ok(Math.abs(high.pulse - 916) < 10, `pulse ${high.pulse}`);
    assert.ok(high.led.brightness > low.led.brightness, `brightness ${low.led.brightness} ${high.led.brightness}`);
    // The board's own LED is on PB1, which this circuit leaves alone; its power light is on.
    const board = advance(runner, simulation, { pot: .9 }, CPU_HZ / 100).components.uno;
    assert.deepEqual(board, { ledPower: true, led1: false });
});

test('the written code turns a servo from a knob on a Franzininho', async () => {
    const project = franzininhoVersion(getLesson('servo-knob').build());
    const written = writeSketch(project);
    assert.match(written.code, /#include <Servo_ATTinyCore.h>/);
    assert.match(written.code, /servo\.attach\(4\)/);
    assert.match(written.code, /No Serial Monitor: on the Franzininho printing pauses the servo/);
    assert.doesNotMatch(written.code, /Serial\./);
    const simulation = createCircuitSimulation(project);
    const runner = await createRunner(simulation.chip, programs['franzininho-written:servo-knob']);
    const turn = (pot, frames) => {
        let state;
        for (let frame = 0; frame < frames; frame++) state = advance(runner, simulation, { pot }, CPU_HZ / 100);
        return { angle: state.components.servo.angle, pulse: runner.sample({ reset: false }).PB4.pulseMicros };
    };
    // Servo.attach on ATTinyCore waits a second before the first pulse.
    turn(0, 110);
    const none = turn(0, 30);
    const full = turn(1, 30);
    // ATTinyCore's Servo sends about 544 to 2400 us; its interrupt trims a few tens of microseconds.
    assert.ok(Math.abs(none.pulse - 544) < 50, `pulse ${none.pulse}`);
    assert.ok(Math.abs(full.pulse - 2400) < 50, `pulse ${full.pulse}`);
    assert.ok(full.angle > none.angle + 120, `angles ${none.angle} ${full.angle}`);
});

test('written code leaves Serial out when a part sits on the pins it borrows', () => {
    const project = franzininhoVersion(getLesson('blink').build());
    const { code } = writeSketch(project);
    assert.match(code, /LED_PIN = 1;/);
    assert.match(code, /No Serial Monitor: on the Franzininho it would share pin PB1 with your parts/);
    assert.doesNotMatch(code, /Serial\./);
});

test('the Franzininho starter code is ready to run and blinks its own LED on PB1', async () => {
    const code = starterSketch('franzininho');
    assert.match(code, /LED_PIN = 1;/);
    const runner = await createRunner('attiny85', prebuiltHex(code, 'franzininho'));
    runFor(runner, .6);
    runner.sample();
    runFor(runner, 2);
    assert.ok(Math.abs(runner.sample().PB1.level - .5) < .02);
});

test('analogRead with a pin number on the Franzininho gets a plain warning', () => {
    const profile = boardProfile('franzininho');
    assert.match(pinNumberHint(profile, 'int v = analogRead(2);'), /Write analogRead\(A1\) to read PB2/);
    assert.match(pinNumberHint(profile, 'int v = analogRead(PB4);'), /Write analogRead\(A2\) to read PB4/);
    assert.equal(pinNumberHint(profile, 'pinMode(1, OUTPUT); analogRead(A1);'), null);
});
