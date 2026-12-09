import {
    AVRADC, AVRIOPort, AVRSPI, AVRTimer, AVRTWI, AVRUSART, CPU, PinState, avrInstruction,
} from 'avr8js';

import { CHIPS } from './chips.js';

// Runs a compiled sketch on a simulated ATmega328P (Arduino Uno and Nano) or
// ATmega2560 (Arduino Mega); chips.js describes each chip.
// It knows nothing about the circuit: it reports what each pin is doing and
// accepts the voltage on each pin from the outside.

export const CPU_HZ = 16_000_000;
// WS2812 timing at 16 MHz: a 1 is HIGH for about 13 cycles, a 0 for about 5; 50 us of LOW ends an update.
const PIXEL_ONE_CYCLES = 9;
const PIXEL_RESET_CYCLES = 800;

// Arduino pin name -> [port, bit] on an Uno.
export const SIMULATED_PINS = Object.freeze(Object.keys(CHIPS.atmega328p.pins));

/** Intel HEX text (what the Arduino compiler produces) to flash bytes. */
export function parseIntelHex(text, size = CHIPS.atmega328p.flashBytes, boardName = 'an Arduino Uno') {
    const flash = new Uint8Array(size);
    // Programs over 64 KB (Mega) set the upper address bits with record types 02 and 04.
    let base = 0;
    for (const line of String(text).split(/\r?\n/)) {
        if (!line.startsWith(':')) continue;
        const count = parseInt(line.slice(1, 3), 16);
        const type = parseInt(line.slice(7, 9), 16);
        if (type === 2) base = parseInt(line.slice(9, 13), 16) * 16;
        if (type === 4) base = parseInt(line.slice(9, 13), 16) * 0x10000;
        if (type !== 0) continue;
        const address = base + parseInt(line.slice(3, 7), 16);
        if (address + count > size) throw new RangeError(`The program is too big for ${boardName}.`);
        for (let index = 0; index < count; index++) {
            flash[address + index] = parseInt(line.slice(9 + index * 2, 11 + index * 2), 16);
        }
    }
    return flash;
}

export class AvrRunner {
    /** `chip` is a key of CHIPS: 'atmega328p' (Uno, Nano) or 'atmega2560' (Mega). */
    constructor(hex, { onSerial = null, chip = 'atmega328p' } = {}) {
        const spec = CHIPS[chip];
        if (!spec) throw new RangeError(`No simulator for the ${chip} chip.`);
        this.chip = chip;
        this.pinMap = spec.pins;
        this.analogChannel = spec.analogChannel;
        const flash = parseIntelHex(hex, spec.flashBytes, `an ${spec.name}`);
        this.cpu = new CPU(new Uint16Array(flash.buffer), spec.sramBytes);
        this.ports = Object.fromEntries(Object.entries(spec.ports).map(([name, config]) => [name, new AVRIOPort(this.cpu, config)]));
        this.timers = spec.timers.map(config => new AVRTimer(this.cpu, config));
        this.adc = new AVRADC(this.cpu, spec.adc);
        this.usart = new AVRUSART(this.cpu, spec.usart, CPU_HZ);
        this.usart.onByteTransmit = byte => onSerial?.(String.fromCharCode(byte));
        // SPI: a byte goes to every device whose chip-select pin is held LOW.
        this.spiDevices = [];
        this.spi = new AVRSPI(this.cpu, spec.spi, CPU_HZ);
        const pinIs = (name, wanted) => { const [port, bit] = this.pinMap[name]; return this.ports[port].pinState(bit) === wanted; };
        this.spi.onTransfer = value => {
            let answer = 0xff;
            for (const { select, command, device } of this.spiDevices) {
                if (pinIs(select, PinState.Low)) answer = device.transfer(value, command ? pinIs(command, PinState.High) : true);
            }
            return answer;
        };
        // I2C (Wire): bytes go to the device registered at the address; nobody home means no acknowledge.
        this.i2c = new Map();
        this.twi = new AVRTWI(this.cpu, spec.twi, CPU_HZ);
        let device = null;
        this.twi.eventHandler = {
            start: () => this.twi.completeStart(),
            stop: () => this.twi.completeStop(),
            connectToSlave: address => {
                device = this.i2c.get(address) || null;
                device?.begin();
                this.twi.completeConnect(Boolean(device));
            },
            writeByte: value => {
                device?.write(value);
                this.twi.completeWrite(Boolean(device));
            },
            readByte: () => this.twi.completeRead(device ? device.read() : 0xff),
        };
        // Per pin: cycles spent high since the last sample(), plus the last high pulse and the gap between rising edges.
        this.tracks = Object.fromEntries(Object.keys(this.pinMap).map(name => [name, { mode: PinState.Input, high: false, since: 0, highCycles: 0, pulse: 0, lastRise: -Infinity, period: 0 }]));
        // Set when a pin switches between input, pull-up and output, so the circuit can react before the next read.
        this.modesChanged = false;
        this.sampledAt = 0;
        // Ultrasonic sensors: echo pins are driven by timed events, not by the circuit's settled voltage.
        this.echoes = [];
        // Parts that set a pin's level themselves (see pin-devices.js); the circuit's voltage does not override them.
        this.driven = new Set();
        this.watchers = [];
        // NeoPixel strips: the bits clocked out on a data pin, collected until the line rests.
        this.strips = [];
        for (const [portName, port] of Object.entries(this.ports)) {
            port.addListener(() => this.#trackPort(portName));
        }
    }

    #trackPort(portName) {
        const now = this.cpu.cycles;
        for (const [name, [port, bit]] of Object.entries(this.pinMap)) {
            if (port !== portName) continue;
            const track = this.tracks[name];
            const state = this.ports[port].pinState(bit);
            const mode = state === PinState.Low ? PinState.High : state;
            if (mode !== track.mode) {
                track.mode = mode;
                this.modesChanged = true;
                for (const watcher of this.watchers) if (watcher.pin === name) watcher.mode?.(mode === PinState.High);
            }
            const high = state === PinState.High;
            if (high === track.high) continue;
            for (const watcher of this.watchers) if (watcher.pin === name) watcher.edge?.(high);
            if (high) {
                track.period = now - track.lastRise;
                track.lastRise = now;
                for (const strip of this.strips) if (strip.pin === name && now - track.since > PIXEL_RESET_CYCLES) this.#showPixels(strip);
                for (const entry of this.spiDevices) if (entry.select === name) entry.device.deselect();
            } else {
                track.pulse = now - track.since;
                // WS2812: a long HIGH is a 1, a short HIGH is a 0.
                for (const strip of this.strips) if (strip.pin === name) strip.bits.push(track.pulse > PIXEL_ONE_CYCLES ? 1 : 0);
                track.highCycles += now - Math.max(track.since, this.sampledAt);
                for (const echo of this.echoes) if (echo.trigger === name) this.#ping(echo);
            }
            track.high = high;
            track.since = now;
        }
    }

    watch(pin, handlers) {
        this.watchers.push({ pin, ...handlers });
    }

    drive(name, high) {
        const [port, bit] = this.pinMap[name];
        this.driven.add(name);
        this.ports[port].setPin(bit, high);
    }

    after(micros, callback) {
        this.cpu.addClockEvent(callback, Math.max(1, Math.round(micros * CPU_HZ / 1e6)));
    }

    /** true or false while the sketch drives the pin, null while it is an input. */
    outputLevel(name) {
        const [port, bit] = this.pinMap[name];
        const state = this.ports[port].pinState(bit);
        return state === PinState.High ? true : state === PinState.Low ? false : null;
    }

    get micros() {
        return this.cpu.cycles * 1e6 / CPU_HZ;
    }

    /** NeoPixels on `pin`: `show(bytes)` receives the colour bytes (green, red, blue per pixel) of each update. */
    addPixels(pin, show) {
        this.strips.push({ pin, show, bits: [] });
    }

    #showPixels(strip) {
        const bytes = new Uint8Array(strip.bits.length >> 3);
        strip.bits.forEach((bit, index) => { bytes[index >> 3] |= bit << (7 - (index & 7)); });
        strip.bits = [];
        if (bytes.length) strip.show(bytes);
    }

    /** Hand over any update whose data line has gone quiet. */
    flushPixels() {
        for (const strip of this.strips) {
            const track = this.tracks[strip.pin];
            if (strip.bits.length && !track.high && this.cpu.cycles - track.since > PIXEL_RESET_CYCLES) this.#showPixels(strip);
        }
    }

    /** HC-SR04: a pulse on `trigger` is answered by `echo` held HIGH for the sound's round trip (58 us per cm). */
    addEcho(trigger, echo, centimetres) {
        this.echoes.push({ trigger, echo, centimetres });
        this.driven.add(echo);
    }

    #ping(echo) {
        const [port, bit] = this.pinMap[echo.echo];
        const micros = value => Math.round(value * CPU_HZ / 1e6);
        this.cpu.addClockEvent(() => {
            this.ports[port].setPin(bit, true);
            this.cpu.addClockEvent(() => this.ports[port].setPin(bit, false), micros(echo.centimetres() * 58));
        }, micros(450));
    }

    /** Advance the program by up to `cycles`, stopping early after `budgetMs` of real time or when a pin changes mode. */
    run(cycles, budgetMs = Infinity) {
        const cpu = this.cpu;
        const target = cpu.cycles + cycles;
        const deadline = performance.now() + budgetMs;
        while (cpu.cycles < target && !this.modesChanged) {
            // Checking the clock every instruction would cost more than the instruction.
            for (let burst = 0; burst < 20_000 && cpu.cycles < target && !this.modesChanged; burst++) {
                avrInstruction(cpu);
                cpu.tick();
            }
            if (performance.now() > deadline) break;
        }
    }

    get seconds() {
        return this.cpu.cycles / CPU_HZ;
    }

    /**
     * What every pin did since the previous call: `level` is the share of time
     * it was HIGH (so PWM reads as brightness), `frequency` is in Hz and
     * `pulseMicros` is the length of the last HIGH pulse (servo signal).
     */
    sample({ reset = true } = {}) {
        const now = this.cpu.cycles;
        const elapsed = Math.max(1, now - this.sampledAt);
        const pins = {};
        for (const [name, [port, bit]] of Object.entries(this.pinMap)) {
            const track = this.tracks[name];
            const state = this.ports[port].pinState(bit);
            const highCycles = track.highCycles + (track.high ? now - Math.max(track.since, this.sampledAt) : 0);
            pins[name] = {
                output: state === PinState.High || state === PinState.Low,
                pullup: state === PinState.InputPullUp,
                level: highCycles / elapsed,
                // A signal slower than 20 Hz, or one that has stopped, counts as no signal.
                frequency: now - track.lastRise < CPU_HZ / 20 && track.period < CPU_HZ / 20 ? CPU_HZ / track.period : 0,
                pulseMicros: track.pulse * 1e6 / CPU_HZ,
            };
            if (reset) track.highCycles = 0;
        }
        if (reset) this.sampledAt = now;
        return pins;
    }

    /** Apply the voltage the circuit puts on a pin, as a share of 5 V (null = nothing connected). */
    setInput(name, level) {
        const [port, bit] = this.pinMap[name] || [];
        if (!port || this.driven.has(name)) return;
        this.ports[port].setPin(bit, (level ?? 0) > .5);
        const channel = this.analogChannel(name);
        if (channel !== null) this.adc.channelValues[channel] = (level ?? 0) * 5;
    }
}

/**
 * Run the program for `cycles` against a circuit from createCircuitSimulation
 * and return what the parts should show. `values` holds the button and dial
 * positions. Stops early after `budgetMs` of real time on slow machines.
 */
export function advance(runner, circuit, values, cycles, budgetMs = Infinity) {
    const target = runner.cpu.cycles + cycles;
    const deadline = performance.now() + budgetMs;
    runner.values = values;
    if (!runner.circuit) {
        runner.circuit = circuit;
        for (const echo of circuit.echoes || []) runner.addEcho(echo.trigger, echo.echo, () => echo.centimetres(runner.values));
        runner.spiDevices.push(...(circuit.spi || []));
        for (const { device } of circuit.pinDevices || []) device.attach(runner);
        for (const strip of circuit.pixelStrips || []) runner.addPixels(strip.pin, strip.show);
        for (const { address, device } of circuit.i2c || []) if (!runner.i2c.has(address)) runner.i2c.set(address, device);
    }
    for (const { device, read } of circuit.pinDevices || []) device.tick?.(index => read(values, index));
    const started = runner.cpu.cycles;
    // Capacitors move on by the simulated time since the last full frame; mid-frame settles take no time.
    const settle = (pins, seconds = 0) => {
        const state = circuit.evaluate(pins, values, seconds);
        for (const [pin, level] of Object.entries(state.pinLevels)) runner.setInput(pin, level);
        return state;
    };
    while (runner.cpu.cycles < target && performance.now() < deadline) {
        runner.run(target - runner.cpu.cycles, deadline - performance.now());
        if (!runner.modesChanged) break;
        // pinMode(INPUT_PULLUP) must read HIGH on the very next digitalRead, not a frame later.
        runner.modesChanged = false;
        settle(runner.sample({ reset: false }));
    }
    runner.flushPixels();
    return settle(runner.sample(), (runner.cpu.cycles - started) / CPU_HZ);
}
