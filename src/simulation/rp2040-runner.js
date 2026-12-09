import { ConsoleLogger, GPIOPinState, LogLevel, RP2040, USBCDC } from 'rp2040js';

import { parseIntelHex } from './avr-runner.js';
import { bootromB1 } from './rp2040-bootrom.js';

// Runs a compiled sketch on a simulated RP2040 (Arduino Nano RP2040 Connect)
// with rp2040js. It offers the same methods as AvrRunner, so circuit-io.js,
// advance() and the parts in pin-devices.js work with either. Times given in
// "cycles" are ticks of a 16 MHz clock, as on the AVR boards; the RP2040 itself
// runs at whatever system clock the program sets up (200 MHz for Arduino sketches).

const TICK_HZ = 16_000_000;
const NANOS_PER_TICK = 1e9 / TICK_HZ;
const FLASH_BASE = 0x10000000;
const FLASH_BYTES = 16 * 1024 * 1024;
// WS2812: a HIGH longer than about 560 ns is a 1; 50 us of LOW ends an update.
const PIXEL_ONE_NANOS = 562;
const PIXEL_RESET_NANOS = 50_000;
const ADC_FIRST_GPIO = 26;

// Nano RP2040 Connect header pin -> RP2040 GPIO, from the board's pins_arduino.h.
export const NANO_RP2040_PINS = Object.freeze({
    TX: 0, RX: 1, D2: 25, D3: 15, D4: 16, D5: 17, D6: 18, D7: 19, D8: 20, D9: 21,
    D10: 5, D11: 7, D12: 4, D13: 6, A0: 26, A1: 27, A2: 28, A3: 29, A4: 12, A5: 13,
});

// PIO programs (Servo, tone) wait by counting a register down in a one-instruction loop.
// Running each turn would cost hundreds of millions of steps a second, so the loop is
// fast-forwarded: nothing outside the state machine can see a turn of it. Returns the
// cycles skipped (all but the last turn, which runs normally), or 0.
const JMP_X_DEC = 0b010;
const JMP_Y_DEC = 0b100;
function skipCountdown(machine, opcode) {
    if (machine.waiting || machine.execValid || opcode >>> 13 !== 0) return 0;
    const condition = (opcode >> 5) & 0b111;
    if ((opcode & 0x1f) !== machine.pc || (condition !== JMP_X_DEC && condition !== JMP_Y_DEC)) return 0;
    const register = condition === JMP_X_DEC ? 'x' : 'y';
    const turns = machine[register] >>> 0;
    if (turns < 2) return 0;
    const delay = ((opcode >> 8) & 0x1f) & ((1 << (5 - machine.sidesetCount)) - 1);
    machine[register] = 0;
    machine.cycles += turns * (1 + delay);
    return turns * (1 + delay);
}

// The PWM loop of the pico SDK (Servo uses it): `jmp x!=y noset` / `jmp skip side 1` /
// `noset: nop` / `skip: jmp y-- countloop`. Each turn takes 3 cycles and only the turn
// where Y equals X touches the pin, so the turns before it are skipped. Returns cycles skipped.
const JMP_X_NOT_Y = 0b101;
const NOP = 0xa042;
function skipPwmLoop(machine, instructions) {
    const start = machine.pc;
    const [compare, jump, nop, countdown] = [0, 1, 2, 3].map(offset => instructions[(start + offset) & 0x1f]);
    const plain = opcode => ((opcode >> 8) & 0x1f) === 0;
    if (machine.waiting || machine.execValid || !plain(compare) || !plain(nop) || !plain(countdown)) return 0;
    if (compare >>> 13 !== 0 || ((compare >> 5) & 0b111) !== JMP_X_NOT_Y || (compare & 0x1f) !== ((start + 2) & 0x1f)) return 0;
    if (jump >>> 13 !== 0 || ((jump >> 5) & 0b111) !== 0 || (jump & 0x1f) !== ((start + 3) & 0x1f) || nop !== NOP) return 0;
    if (countdown >>> 13 !== 0 || ((countdown >> 5) & 0b111) !== JMP_Y_DEC || (countdown & 0x1f) !== start) return 0;
    const x = machine.x >>> 0;
    const y = machine.y >>> 0;
    if (x === y) return 0;
    // Turns until Y reaches X, or until the last turn (Y = 0) that leaves the loop.
    const turns = y > x ? y - x : y;
    if (turns < 2) return 0;
    machine.y = (y - turns) >>> 0;
    machine.cycles += turns * 3;
    return turns * 3;
}

const isOutput = state => state === GPIOPinState.High || state === GPIOPinState.Low;

export class Rp2040Runner {
    constructor(hex, { onSerial = null, pins = NANO_RP2040_PINS, logicVolts = 3.3 } = {}) {
        this.chip = 'rp2040';
        this.pinMap = pins;
        this.logicVolts = logicVolts;
        this.mcu = new RP2040();
        // rp2040js reports every peripheral it does not model; only real errors matter here.
        this.mcu.logger = new ConsoleLogger(LogLevel.Error);
        this.mcu.loadBootrom(bootromB1);
        // The program is linked to run from flash at 0x10000000.
        const image = parseIntelHex(hex, FLASH_BASE + FLASH_BYTES, 'an Arduino Nano RP2040 Connect');
        this.mcu.flash.set(image.subarray(FLASH_BASE, FLASH_BASE + FLASH_BYTES));
        this.mcu.core.PC = FLASH_BASE;
        const runner = this;
        this.cpu = { get cycles() { return runner.mcu.clock.nanos / NANOS_PER_TICK; } };

        // Serial is the USB port on this board; Serial1 is the TX/RX pins.
        this.cdc = new USBCDC(this.mcu.usbCtrl);
        const decoder = new TextDecoder();
        this.cdc.onSerialData = bytes => onSerial?.(decoder.decode(bytes));
        this.mcu.uart[0].onByte = byte => onSerial?.(String.fromCharCode(byte));

        // I2C (Wire, on A4 and A5): bytes go to the device at the address; nobody there means no acknowledge.
        this.i2c = new Map();
        let device = null;
        for (const bus of this.mcu.i2c) {
            bus.onStart = () => bus.completeStart();
            bus.onConnect = address => {
                device = this.i2c.get(address) || null;
                device?.begin();
                bus.completeConnect(Boolean(device));
            };
            bus.onWriteByte = value => {
                device?.write(value);
                bus.completeWrite(Boolean(device));
            };
            bus.onReadByte = () => bus.completeRead(device ? device.read() : 0xff);
            bus.onStop = () => bus.completeStop();
        }
        // SPI: a byte goes to every device whose chip-select pin is held LOW.
        this.spiDevices = [];
        const pinIs = (name, wanted) => this.mcu.gpio[this.pinMap[name]].value === wanted;
        for (const bus of this.mcu.spi) {
            bus.onTransmit = value => {
                let answer = 0xff;
                for (const { select, command, device: part } of this.spiDevices) {
                    if (pinIs(select, GPIOPinState.Low)) answer = part.transfer(value, command ? pinIs(command, GPIOPinState.High) : true);
                }
                bus.completeTransmit(answer);
            };
        }

        this.tracks = Object.fromEntries(Object.keys(pins).map(name => [name, { mode: GPIOPinState.Input, high: false, since: 0, highNanos: 0, pulse: 0, lastRise: -Infinity, period: 0 }]));
        this.modesChanged = false;
        this.sampledAt = 0;
        this.echoes = [];
        this.driven = new Set();
        this.watchers = [];
        this.strips = [];
        for (const [name, gpio] of Object.entries(pins)) {
            this.mcu.gpio[gpio].addListener(state => this.#trackPin(name, state));
        }
        // rp2040js runs the PIO state machines (which drive Servo, tone and NeoPixels here) on a
        // timer, untimed. They are stepped here instead, each at its own clock divider, in step
        // with the processor, so the pulses they make have the right length.
        this.pioDue = new Map();
        for (const pio of this.mcu.pio) pio.run = () => {};
    }

    // One processor cycle, in nanoseconds, at the system clock the program has set up.
    get #cycleNanos() {
        const frequency = this.mcu.clocks.sysFreq || 125_000_000;
        if (frequency !== this.frequency) {
            this.frequency = frequency;
            this.cycleNanos = 1e9 / frequency;
        }
        return this.cycleNanos;
    }

    /** Nanos until the next PIO step, or Infinity when no state machine runs. */
    #stepPio(now) {
        let next = Infinity;
        for (const pio of this.mcu.pio) {
            if (pio.stopped) continue;
            for (const machine of pio.machines) {
                if (!machine.enabled) continue;
                let due = this.pioDue.get(machine) ?? now;
                const divider = ((machine.clockDivInt || 65536) + machine.clockDivFrac / 256) * this.#cycleNanos;
                while (due <= now) {
                    // A countdown loop (`jmp x-- here`) only burns time: skip to its last turn at once.
                    const skipped = skipCountdown(machine, pio.instructions[machine.pc]) || skipPwmLoop(machine, pio.instructions);
                    if (skipped) {
                        due += skipped * divider;
                        continue;
                    }
                    const before = machine.cycles;
                    machine.step();
                    pio.checkChangedPins();
                    due += Math.max(1, machine.cycles - before) * divider;
                }
                this.pioDue.set(machine, due);
                next = Math.min(next, due - now);
            }
        }
        return next;
    }

    #trackPin(name, state) {
        const now = this.mcu.clock.nanos;
        const track = this.tracks[name];
        const mode = isOutput(state) ? GPIOPinState.High : state;
        if (mode !== track.mode) {
            track.mode = mode;
            this.modesChanged = true;
            for (const watcher of this.watchers) if (watcher.pin === name) watcher.mode?.(mode === GPIOPinState.High);
        }
        const high = state === GPIOPinState.High;
        if (high === track.high) return;
        for (const watcher of this.watchers) if (watcher.pin === name) watcher.edge?.(high);
        if (high) {
            track.period = now - track.lastRise;
            track.lastRise = now;
            for (const strip of this.strips) if (strip.pin === name && now - track.since > PIXEL_RESET_NANOS) this.#showPixels(strip);
            for (const entry of this.spiDevices) if (entry.select === name) entry.device.deselect();
        } else {
            track.pulse = now - track.since;
            for (const strip of this.strips) if (strip.pin === name) strip.bits.push(track.pulse > PIXEL_ONE_NANOS ? 1 : 0);
            track.highNanos += now - Math.max(track.since, this.sampledAt);
            for (const echo of this.echoes) if (echo.trigger === name) this.#ping(echo);
        }
        track.high = high;
        track.since = now;
    }

    #gpio(name) {
        return this.mcu.gpio[this.pinMap[name]];
    }

    watch(pin, handlers) {
        this.watchers.push({ pin, ...handlers });
    }

    drive(name, high) {
        this.driven.add(name);
        this.#gpio(name).setInputValue(high);
    }

    after(micros, callback) {
        this.mcu.clock.createAlarm(callback).schedule(Math.max(1, micros * 1000));
    }

    /** true or false while the sketch drives the pin, null while it is an input. */
    outputLevel(name) {
        const state = this.#gpio(name).value;
        return state === GPIOPinState.High ? true : state === GPIOPinState.Low ? false : null;
    }

    get micros() {
        return this.mcu.clock.nanos / 1000;
    }

    get seconds() {
        return this.mcu.clock.nanos / 1e9;
    }

    addPixels(pin, show) {
        this.strips.push({ pin, show, bits: [] });
    }

    #showPixels(strip) {
        const bytes = new Uint8Array(strip.bits.length >> 3);
        strip.bits.forEach((bit, index) => { bytes[index >> 3] |= bit << (7 - (index & 7)); });
        strip.bits = [];
        if (bytes.length) strip.show(bytes);
    }

    flushPixels() {
        for (const strip of this.strips) {
            const track = this.tracks[strip.pin];
            if (strip.bits.length && !track.high && this.mcu.clock.nanos - track.since > PIXEL_RESET_NANOS) this.#showPixels(strip);
        }
    }

    /** HC-SR04: a pulse on `trigger` is answered by `echo` held HIGH for the sound's round trip (58 us per cm). */
    addEcho(trigger, echo, centimetres) {
        this.echoes.push({ trigger, echo, centimetres });
        this.driven.add(echo);
    }

    #ping(echo) {
        this.after(450, () => {
            this.#gpio(echo.echo).setInputValue(true);
            this.after(echo.centimetres() * 58, () => this.#gpio(echo.echo).setInputValue(false));
        });
    }

    /** Advance the program by up to `cycles` 16 MHz ticks, stopping early after `budgetMs` or when a pin changes mode. */
    run(cycles, budgetMs = Infinity) {
        const { mcu } = this;
        const { clock, core } = mcu;
        const target = clock.nanos + cycles * NANOS_PER_TICK;
        const deadline = performance.now() + budgetMs;
        while (clock.nanos < target && !this.modesChanged) {
            for (let burst = 0; burst < 20_000 && clock.nanos < target && !this.modesChanged; burst++) {
                const pioNext = this.#stepPio(clock.nanos);
                if (core.waiting) {
                    // Asleep until the next timer, interrupt or PIO step: jump straight there.
                    const alarm = clock.nanosToNextAlarm;
                    clock.tick(Math.min(alarm > 0 ? alarm : Infinity, pioNext, target - clock.nanos));
                } else {
                    clock.tick(core.executeInstruction() * this.#cycleNanos);
                }
            }
            if (performance.now() > deadline) break;
        }
    }

    /** What every pin did since the previous call, in the same shape as AvrRunner.sample(). */
    sample({ reset = true } = {}) {
        const now = this.mcu.clock.nanos;
        const elapsed = Math.max(1, now - this.sampledAt);
        const pins = {};
        for (const name of Object.keys(this.pinMap)) {
            const track = this.tracks[name];
            const state = this.#gpio(name).value;
            const highNanos = track.highNanos + (track.high ? now - Math.max(track.since, this.sampledAt) : 0);
            pins[name] = {
                output: isOutput(state),
                pullup: state === GPIOPinState.InputPullUp,
                level: highNanos / elapsed,
                frequency: now - track.lastRise < 5e7 && track.period < 5e7 ? 1e9 / track.period : 0,
                pulseMicros: track.pulse / 1000,
            };
            if (reset) track.highNanos = 0;
        }
        if (reset) this.sampledAt = now;
        return pins;
    }

    /** Apply the voltage the circuit puts on a pin, as a share of the board's 3.3 V (null = nothing connected). */
    setInput(name, level) {
        if (!(name in this.pinMap) || this.driven.has(name)) return;
        const gpio = this.pinMap[name];
        this.mcu.gpio[gpio].setInputValue((level ?? 0) > .5);
        if (gpio >= ADC_FIRST_GPIO) this.mcu.adc.channelValues[gpio - ADC_FIRST_GPIO] = Math.round(Math.min(1, Math.max(0, level ?? 0)) * 4095);
    }
}
