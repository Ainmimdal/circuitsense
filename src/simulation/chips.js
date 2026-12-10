import {
    adcConfig, ADCMuxInputType, attinyTimer1Config, ADCReference, portAConfig, portBConfig, portCConfig, portDConfig, portEConfig, portFConfig,
    portGConfig, portHConfig, portJConfig, portKConfig, portLConfig, spiConfig, timer0Config, timer1Config, timer2Config,
    twiConfig, usart0Config,
} from 'avr8js';

// The microcontrollers the simulator can run, described for avr8js.
// avr8js ships ATmega328P settings; the ATmega2560 (Arduino Mega) has the
// same peripherals at mostly the same registers, but more ports and timers
// and a different interrupt table. Vector addresses are the avr-libc vector
// number times two (each entry is a two-word JMP); see <avr/iom2560.h>.

const range = (count, make) => Object.fromEntries(Array.from({ length: count }, (_, index) => make(index)));

// Arduino Uno and Nano: digital 0-7 on port D, 8-13 on port B, A0-A5 on port C.
const ATMEGA328P = Object.freeze({
    id: 'atmega328p',
    name: 'Arduino Uno',
    flashBytes: 0x8000,
    sramBytes: 8192,
    ports: { B: portBConfig, C: portCConfig, D: portDConfig },
    pins: {
        ...range(8, bit => [String(bit), ['D', bit]]),
        ...range(6, bit => [String(bit + 8), ['B', bit]]),
        ...range(6, bit => [`A${bit}`, ['C', bit]]),
    },
    analogChannel: name => (/^A[0-5]$/.test(name) ? Number(name.slice(1)) : null),
    timers: [timer0Config, timer1Config, timer2Config],
    adc: adcConfig,
    usart: usart0Config,
    spi: spiConfig,
    twi: twiConfig,
});

// Mega pin numbers to [port, bit], from the Arduino core's variants/mega/pins_arduino.h.
const MEGA_PINS = ('E0 E1 E4 E5 G5 E3 H3 H4 H5 H6 B4 B5 B6 B7 J1 J0 H1 H0 D3 D2 D1 D0 A0 A1 A2 A3 A4 A5 A6 A7 '
    + 'C7 C6 C5 C4 C3 C2 C1 C0 D7 G2 G1 G0 L7 L6 L5 L4 L3 L2 L1 L0 B3 B2 B1 B0').split(' ');

const EXT_A = { EICR: 0x69, EIMSK: 0x3d, EIFR: 0x3c };
const EXT_B = { EICR: 0x6a, EIMSK: 0x3d, EIFR: 0x3c };
const externalInterrupt = (index, bank) => ({ ...bank, index, iscOffset: (index % 4) * 2, interrupt: (index + 1) * 2 });
const pinChange = (index, PCMSK) => ({ PCIE: index, PCICR: 0x68, PCIFR: 0x3b, PCMSK, pinChangeInterrupt: (9 + index) * 2, mask: 0xff, offset: 0 });

const megaPorts = {
    A: portAConfig,
    B: { ...portBConfig, pinChange: pinChange(0, 0x6b) },
    C: { ...portCConfig, pinChange: undefined },
    D: { ...portDConfig, pinChange: undefined, externalInterrupts: [0, 1, 2, 3].map(index => externalInterrupt(index, EXT_A)) },
    E: { ...portEConfig, externalInterrupts: [null, null, null, null, ...[4, 5, 6, 7].map(index => externalInterrupt(index, EXT_B))] },
    F: portFConfig,
    G: portGConfig,
    H: portHConfig,
    J: portJConfig,
    K: { ...portKConfig, pinChange: pinChange(2, 0x6d) },
    L: portLConfig,
};
const PORT = name => megaPorts[name].PORT;

const timerBits = { ...timer1Config, OCFC: 8, OCIEC: 8 };
const timer16 = (index, base, TIMSK, TIFR, firstVector, [compA, compB, compC, clock]) => ({
    ...timerBits,
    captureInterrupt: firstVector * 2,
    compAInterrupt: (firstVector + 1) * 2,
    compBInterrupt: (firstVector + 2) * 2,
    compCInterrupt: (firstVector + 3) * 2,
    ovfInterrupt: (firstVector + 4) * 2,
    TIFR, TIMSK,
    TCCRA: base, TCCRB: base + 1, TCCRC: base + 2, TCNT: base + 4, ICR: base + 6, OCRA: base + 8, OCRB: base + 10, OCRC: base + 12,
    compPortA: PORT(compA[0]), compPinA: compA[1],
    compPortB: PORT(compB[0]), compPinB: compB[1],
    compPortC: PORT(compC[0]), compPinC: compC[1],
    externalClockPort: PORT(clock[0]), externalClockPin: clock[1],
});

const megaChannels = {
    ...range(8, channel => [channel, { type: ADCMuxInputType.SingleEnded, channel }]),
    ...range(8, channel => [0x20 + channel, { type: ADCMuxInputType.SingleEnded, channel: channel + 8 }]),
    0x1e: { type: ADCMuxInputType.Constant, voltage: 1.1 },
    0x1f: { type: ADCMuxInputType.Constant, voltage: 0 },
};

// Arduino Mega 2560: 256 KB flash, 8 KB RAM after 512 bytes of registers, six timers, A0-A15.
const ATMEGA2560 = Object.freeze({
    id: 'atmega2560',
    name: 'Arduino Mega',
    flashBytes: 0x40000,
    // avr8js counts 256 bytes of registers; the 2560 has 512, so RAM ends at 0x21FF as the compiler expects.
    sramBytes: 8192 + 0x100,
    ports: megaPorts,
    pins: {
        ...Object.fromEntries(MEGA_PINS.map((spec, pin) => [String(pin), [spec[0], Number(spec[1])]])),
        ...range(8, bit => [`A${bit}`, ['F', bit]]),
        ...range(8, bit => [`A${bit + 8}`, ['K', bit]]),
    },
    analogChannel: name => (/^A([0-9]|1[0-5])$/.test(name) ? Number(name.slice(1)) : null),
    timers: [
        {
            ...timer0Config, compAInterrupt: 21 * 2, compBInterrupt: 22 * 2, ovfInterrupt: 23 * 2,
            compPortA: PORT('B'), compPinA: 7, compPortB: PORT('G'), compPinB: 5, externalClockPort: PORT('D'), externalClockPin: 7,
        },
        timer16(1, 0x80, 0x6f, 0x36, 16, [['B', 5], ['B', 6], ['B', 7], ['D', 6]]),
        {
            ...timer2Config, compAInterrupt: 13 * 2, compBInterrupt: 14 * 2, ovfInterrupt: 15 * 2,
            compPortA: PORT('B'), compPinA: 4, compPortB: PORT('H'), compPinB: 6,
        },
        timer16(3, 0x90, 0x71, 0x38, 31, [['E', 3], ['E', 4], ['E', 5], ['E', 6]]),
        timer16(4, 0xa0, 0x72, 0x39, 41, [['H', 3], ['H', 4], ['H', 5], ['H', 7]]),
        timer16(5, 0x120, 0x73, 0x3a, 46, [['L', 3], ['L', 4], ['L', 5], ['L', 2]]),
    ],
    adc: {
        ...adcConfig,
        adcInterrupt: 29 * 2,
        numChannels: 16,
        muxInputMask: 0x3f,
        muxChannels: megaChannels,
        adcReferences: [ADCReference.AREF, ADCReference.AVCC, ADCReference.Internal1V1, ADCReference.Internal2V56],
    },
    usart: { ...usart0Config, rxCompleteInterrupt: 25 * 2, dataRegisterEmptyInterrupt: 26 * 2, txCompleteInterrupt: 27 * 2 },
    spi: { ...spiConfig, spiInterrupt: 24 * 2 },
    twi: { ...twiConfig, twiInterrupt: 39 * 2 },
});

// ATtiny85 (Franzininho): one port, PB0-PB5 (pins 0-5 in code). Its interrupt
// table uses one-word RJMP entries, so vector addresses are the vector number.
// GIMSK (0x5B) and GIFR (0x5A) hold both INT0 and the pin-change interrupt;
// `sharedFlags` tells the runner to clear both from one write.
const ATTINY85_PORT_B = {
    PIN: 0x36, DDR: 0x37, PORT: 0x38,
    pinChange: { PCIE: 5, PCICR: 0x5b, PCIFR: 0x5a, PCMSK: 0x35, pinChangeInterrupt: 2, mask: 0x3f, offset: 0 },
    externalInterrupts: [null, null, { EICR: 0x55, EIMSK: 0x5b, EIFR: 0x5a, index: 6, iscOffset: 0, interrupt: 1 }],
};

const ATTINY85 = Object.freeze({
    id: 'attiny85',
    name: 'Franzininho',
    flashBytes: 0x2000,
    // 512 bytes of RAM after 96 bytes of registers; avr8js counts 256 bytes of registers.
    sramBytes: 512 - 0xa0,
    ports: { B: ATTINY85_PORT_B },
    pins: range(6, bit => [`PB${bit}`, ['B', bit]]),
    // ADC0 is PB5 (the reset pin), ADC1 PB2, ADC2 PB4, ADC3 PB3; code reads them as A0 ... A3.
    analogChannel: name => ({ PB5: 0, PB2: 1, PB4: 2, PB3: 3 })[name] ?? null,
    timers: [
        {
            ...timer0Config,
            TCCRA: 0x4a, TCCRB: 0x53, TCNT: 0x52, OCRA: 0x49, OCRB: 0x48, TIMSK: 0x59, TIFR: 0x58,
            ovfInterrupt: 5, compAInterrupt: 10, compBInterrupt: 11,
            TOV: 0x02, TOIE: 0x02, OCFA: 0x10, OCIEA: 0x10, OCFB: 0x08, OCIEB: 0x08,
            compPortA: 0x38, compPinA: 0, compPortB: 0x38, compPinB: 1, externalClockPort: 0x38, externalClockPin: 2,
        },
        { ...attinyTimer1Config, attiny: true },
    ],
    adc: {
        ...adcConfig,
        ADMUX: 0x27, ADCSRA: 0x26, ADCH: 0x25, ADCL: 0x24, ADCSRB: 0x23, DIDR0: 0x34,
        adcInterrupt: 8,
        numChannels: 4,
        muxInputMask: 0x0f,
        muxChannels: {
            ...range(4, channel => [channel, { type: ADCMuxInputType.SingleEnded, channel }]),
            12: { type: ADCMuxInputType.Constant, voltage: 1.1 },
            13: { type: ADCMuxInputType.Constant, voltage: 0 },
        },
        adcReferences: [ADCReference.AVCC, ADCReference.AREF, ADCReference.Internal1V1, ADCReference.Reserved],
    },
    // No hardware serial: the Arduino core sends Serial in software on PB0.
    softSerialPin: 'PB0',
    sharedFlags: 0x5a,
});

export const CHIPS = Object.freeze({ atmega328p: ATMEGA328P, atmega2560: ATMEGA2560, attiny85: ATTINY85 });
