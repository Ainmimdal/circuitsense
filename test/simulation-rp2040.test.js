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

// Programs built by scripts/compile-test-programs.mjs; names starting "rp2040" are Nano RP2040 Connect builds.
const programs = JSON.parse(readFileSync(new URL('./fixtures/programs.json', import.meta.url), 'utf8'));

// A lesson circuit with its Uno swapped for a Nano RP2040 Connect, whose pins are named D2 ... D13.
function rp2040Version(project) {
    const board = project.components.find(component => component.definitionId === 'arduino-uno');
    Object.assign(board, { definitionId: 'nano-rp2040-connect', footprintId: 'free:nano-rp2040-connect' });
    for (const wire of project.wires) for (const end of [wire.from, wire.to]) {
        if (end.componentId === board.id && /^\d+$/.test(end.pinId)) end.pinId = `D${end.pinId}`;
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

test('an RP2040 program gets its pins, PWM, analog input, interrupts, I2C and USB Serial', async () => {
    let serial = '';
    const runner = await createRunner('rp2040', programs['rp2040:basics'], { onSerial: text => { serial += text; } });
    const written = [];
    runner.i2c.set(0x3c, { begin() {}, write: value => written.push(value), read: () => 0 });
    runner.setInput('A0', .25);
    runFor(runner, .3);
    for (let edge = 0; edge < 5; edge++) {
        runner.drive('D2', true);
        runFor(runner, .001);
        runner.drive('D2', false);
        runFor(runner, .001);
    }
    runner.sample();
    runFor(runner, .4);
    const pins = runner.sample();

    assert.match(serial, /rp2040 ok i2c=0\r\n/);
    assert.deepEqual(written, [0x42]);
    // analogRead is 10-bit by default: a quarter of 3.3 V reads 256.
    assert.match(serial, /a0=25[56] edges=5\r\n/);
    for (const [pin, level] of [['D9', .25], ['D3', .75]]) {
        assert.ok(Math.abs(pins[pin].level - level) < .01, `pin ${pin} level ${pins[pin].level}`);
        assert.ok(Math.abs(pins[pin].frequency - 1000) < 2, `pin ${pin} frequency ${pins[pin].frequency}`);
    }
    assert.ok(Math.abs(pins.D13.level - .5) < .02, `D13 level ${pins.D13.level}`);
    assert.equal(pins.D4.pullup, true);
});

test('Servo and tone, which the RP2040 makes with its PIO, keep their timing', async () => {
    const runner = await createRunner('rp2040', programs['rp2040:servoAndTone']);
    runFor(runner, .3);
    runner.sample();
    runFor(runner, .2);
    const pins = runner.sample();
    assert.ok(Math.abs(pins.D9.pulseMicros - 1500) < 5, `servo pulse ${pins.D9.pulseMicros}`);
    assert.ok(Math.abs(pins.D9.frequency - 50) < .5, `servo frequency ${pins.D9.frequency}`);
    assert.ok(Math.abs(pins.D8.frequency - 440) < 1, `tone ${pins.D8.frequency}`);
});

test('the written code turns a servo from a knob on a Nano RP2040 Connect', async () => {
    const project = rp2040Version(getLesson('servo-knob').build());
    const written = writeSketch(project);
    assert.equal(written.error, undefined);
    assert.match(written.code, /servo\.attach\(D9\)/);
    const simulation = createCircuitSimulation(project);
    assert.equal(simulation.chip, 'rp2040');
    assert.equal(simulation.compileBoard, 'nano_rp2040');
    const runner = await createRunner(simulation.chip, programs['rp2040-written:servo-knob']);
    // arduino-pico's Servo sends 1000 to 2000 us for 0 to 180 degrees (the AVR library: 544 to 2400),
    // so a full turn of the knob moves a typical servo about 140 degrees, as on a real board.
    const turn = (pot, frames) => {
        let state;
        for (let frame = 0; frame < frames; frame++) state = advance(runner, simulation, { pot }, CPU_HZ / 100);
        return { angle: state.components.servo.angle, pulse: runner.sample({ reset: false }).D9.pulseMicros };
    };
    const full = turn(1, 40);
    assert.ok(Math.abs(full.pulse - 2000) < 5, `pulse ${full.pulse}`);
    // The lesson's knob sits on the 5 V rail, so halfway gives 2.5 V: three quarters of this board's 3.3 V.
    const half = turn(.5, 40);
    assert.ok(Math.abs(half.pulse - (1000 + 1000 * 2.5 / 3.3)) < 10, `pulse ${half.pulse}`);
    assert.ok(full.angle > half.angle + 20, `angles ${full.angle} ${half.angle}`);
});

test('the RP2040 starter code is ready to run and blinks D13', async () => {
    const code = starterSketch('nano_rp2040');
    assert.match(code, /LED_PIN = D13;/);
    const runner = await createRunner('rp2040', prebuiltHex(code, 'nano_rp2040'));
    runFor(runner, .6);
    runner.sample();
    runFor(runner, 2);
    assert.ok(Math.abs(runner.sample().D13.level - .5) < .02);
});

test('bare pin numbers on the RP2040 get a plain warning', () => {
    const profile = boardProfile('nano-rp2040-connect');
    assert.match(pinNumberHint(profile, 'const int LED_PIN = 13;\nvoid setup() { pinMode(LED_PIN, OUTPUT); }'), /D13 instead of 13/);
    assert.equal(pinNumberHint(profile, starterSketch('nano_rp2040')), null);
    assert.equal(pinNumberHint(boardProfile('arduino-uno'), 'pinMode(13, OUTPUT);'), null);
});
