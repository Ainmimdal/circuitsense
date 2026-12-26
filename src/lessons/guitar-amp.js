import { createHalfBreadboardSurface } from '../physical/breadboard.js';
import { componentPinRef, createPhysicalProject, surfaceHoleRef } from '../physical/model.js';
import { PIN } from '../component-library.js';

// A 9 V guitar practice amplifier built around the LM386 (TI SNAS545):
// guitar jack -> 10 kΩ volume knob -> LM386 pin 3, gain 200 with 10 µF across
// pins 1 and 8, 10 µF bypass on pin 7, 220 µF output capacitor to an 8 Ω
// speaker, a 10 Ω + 100 nF Zobel network on the output (the datasheet shows
// 0.05 µF; Elera's ceramic part is drawn as a 104, 100 nF, which also works)
// and 100 µF across the battery. It uses no Arduino and no new built-in parts: the LM386, jack,
// speaker and battery are custom parts that travel inside the project file.

const BOARD = 'breadboard-1';
const POWER = '#ef4444';
const GROUND = '#111111';
const AUDIO = '#facc15';
const OUTPUT = '#22c55e';

const svgUrl = svg => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(/\s*\n\s*/g, ' ').trim())}`;

const JACK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="110" viewBox="0 0 160 110">
<rect x="4" y="22" width="104" height="54" rx="6" fill="#27272a" stroke="#52525b" stroke-width="2"/>
<rect x="108" y="32" width="30" height="34" rx="3" fill="#a1a1aa" stroke="#71717a" stroke-width="2"/>
<rect x="138" y="40" width="18" height="18" rx="2" fill="#d4d4d8" stroke="#71717a" stroke-width="2"/>
<circle cx="147" cy="49" r="4.5" fill="#18181b"/>
<text x="56" y="47" fill="#f4f4f5" font-family="Arial, sans-serif" font-size="15" font-weight="700" text-anchor="middle">GUITAR IN</text>
<text x="56" y="66" fill="#a1a1aa" font-family="Arial, sans-serif" font-size="11" text-anchor="middle">6.35 mm jack</text>
<rect x="31" y="76" width="8" height="30" fill="#d4d4d8"/>
<rect x="73" y="76" width="8" height="30" fill="#d4d4d8"/>
<text x="35" y="16" fill="#e4e4e7" font-family="Arial, sans-serif" font-size="12" text-anchor="middle">TIP</text>
<text x="77" y="16" fill="#e4e4e7" font-family="Arial, sans-serif" font-size="12" text-anchor="middle">SLEEVE</text>
</svg>`;

const SPEAKER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="150" height="170" viewBox="0 0 150 170">
<circle cx="75" cy="72" r="68" fill="#3f3f46" stroke="#71717a" stroke-width="3"/>
<circle cx="75" cy="72" r="54" fill="#18181b"/>
<circle cx="75" cy="72" r="40" fill="#27272a" stroke="#3f3f46" stroke-width="2"/>
<circle cx="75" cy="72" r="18" fill="#52525b"/>
<circle cx="13" cy="72" r="3" fill="#a1a1aa"/><circle cx="137" cy="72" r="3" fill="#a1a1aa"/>
<circle cx="75" cy="10" r="3" fill="#a1a1aa"/><circle cx="75" cy="134" r="3" fill="#a1a1aa"/>
<text x="75" y="76" fill="#e4e4e7" font-family="Arial, sans-serif" font-size="11" text-anchor="middle">8 Ω</text>
<rect x="49" y="138" width="8" height="28" fill="#dc2626"/>
<rect x="93" y="138" width="8" height="28" fill="#27272a" stroke="#a1a1aa"/>
<text x="38" y="158" fill="#fca5a5" font-family="Arial, sans-serif" font-size="15" font-weight="700" text-anchor="middle">+</text>
<text x="113" y="158" fill="#e4e4e7" font-family="Arial, sans-serif" font-size="15" font-weight="700" text-anchor="middle">−</text>
</svg>`;

const BATTERY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="110" height="190" viewBox="0 0 110 190">
<rect x="22" y="22" width="24" height="16" rx="3" fill="#d4d4d8" stroke="#71717a" stroke-width="2"/>
<polygon points="70,22 88,22 92,30 88,38 70,38 66,30" fill="#d4d4d8" stroke="#71717a" stroke-width="2"/>
<rect x="6" y="38" width="98" height="148" rx="8" fill="#1f2937" stroke="#4b5563" stroke-width="2"/>
<rect x="6" y="38" width="98" height="46" rx="8" fill="#f59e0b"/>
<rect x="6" y="70" width="98" height="14" fill="#f59e0b"/>
<text x="55" y="70" fill="#1f2937" font-family="Arial, sans-serif" font-size="28" font-weight="800" text-anchor="middle">9V</text>
<text x="55" y="120" fill="#f9fafb" font-family="Arial, sans-serif" font-size="13" text-anchor="middle">BATTERY</text>
<rect x="30" y="2" width="8" height="22" fill="#dc2626"/>
<rect x="75" y="2" width="8" height="22" fill="#111827" stroke="#9ca3af"/>
<text x="18" y="16" fill="#fca5a5" font-family="Arial, sans-serif" font-size="15" font-weight="700" text-anchor="middle">+</text>
<text x="96" y="16" fill="#e5e7eb" font-family="Arial, sans-serif" font-size="15" font-weight="700" text-anchor="middle">−</text>
</svg>`;

const LM386_PINS = [
    ['1', 'GAIN', PIN.SIGNAL], ['2', '−INPUT', PIN.SIGNAL], ['3', '+INPUT', PIN.SIGNAL], ['4', 'GND', PIN.GND],
    ['5', 'VOUT', PIN.SIGNAL], ['6', 'VS', PIN.VCC], ['7', 'BYPASS', PIN.SIGNAL], ['8', 'GAIN', PIN.SIGNAL],
];

/** The custom parts the amplifier uses, as the component builder would save them. */
export const GUITAR_AMP_PARTS = Object.freeze({
    lm386: {
        id: 'custom-lm386-audio-amplifier',
        name: 'LM386 Audio Amplifier',
        chipLabel: 'LM386',
        chipPackage: 'dip8-300mil',
        description: 'Low-voltage audio power amplifier chip (TI LM386N-1): 4 V to 12 V supply, gain 20 to 200, drives an 8 Ω speaker.',
        keywords: ['lm386', 'audio', 'amplifier', 'amp', 'speaker', 'ic', 'chip'],
        currentDraw_mA: 4,
        size: { width: 46, height: 66 },
        pins: LM386_PINS.map(([id, label]) => ({ id, label: `${label} (pin ${id})` })),
        customPins: LM386_PINS.map(([name, , type]) => ({ name, type, x: 0, y: 0 })),
    },
    jack: {
        id: 'custom-guitar-jack-6-35mm',
        name: 'Guitar Jack (6.35 mm)',
        description: 'Mono 1/4 inch input socket for a guitar cable. TIP carries the guitar signal, SLEEVE is ground.',
        keywords: ['guitar', 'jack', 'socket', 'audio input', '1/4 inch', 'ts'],
        imageUrl: svgUrl(JACK_SVG),
        size: { width: 160, height: 110 },
        physicalSizeMm: { width: 28, height: 19 },
        isPassive: true,
        customPins: [
            { name: 'TIP', type: PIN.SIGNAL, x: 35, y: 106 },
            { name: 'SLEEVE', type: PIN.SIGNAL, x: 77, y: 106 },
        ],
    },
    speaker: {
        id: 'custom-speaker-8-ohm',
        name: 'Speaker (8 Ω)',
        description: '8 Ω, 0.5 W speaker. The output capacitor feeds +, and − goes to ground.',
        keywords: ['speaker', 'loudspeaker', '8 ohm', 'audio output', 'sound'],
        imageUrl: svgUrl(SPEAKER_SVG),
        size: { width: 150, height: 170 },
        physicalSizeMm: { width: 36, height: 41 },
        isPassive: true,
        customPins: [
            { name: '+', type: PIN.SIGNAL, x: 53, y: 166 },
            { name: '-', type: PIN.SIGNAL, x: 97, y: 166 },
        ],
    },
    battery: {
        id: 'custom-9v-battery',
        name: '9V Battery',
        description: '9 V battery with a snap clip. It powers the circuit by itself, so no Arduino is needed.',
        keywords: ['battery', '9v', 'power', 'pp3', 'supply'],
        imageUrl: svgUrl(BATTERY_SVG),
        size: { width: 110, height: 190 },
        physicalSizeMm: { width: 24, height: 41 },
        powerSource: { voltage: 9 },
        customPins: [
            { name: '+', type: PIN.VCC, x: 34, y: 3 },
            { name: '-', type: PIN.GND, x: 79, y: 3 },
        ],
    },
});

function mounted(id, definitionId, footprintId, rotation, bindings, properties = {}) {
    return { id, definitionId, footprintId, properties, placement: { type: 'surface', surfaceId: BOARD, rotation, bindings } };
}

function free(id, definitionId, x, y, rotation = 0) {
    return { id, definitionId, footprintId: `free:${definitionId}`, properties: {},
        placement: { type: 'free', position: { x, y }, rotation } };
}

const hole = id => surfaceHoleRef(BOARD, id);
const pin = (componentId, pinId) => componentPinRef(componentId, pinId);
const wire = (id, from, to, color) => ({ id, from, to, color, route: { mode: 'auto', waypoints: [] }, properties: {} });

/**
 * The finished amplifier. The LM386 straddles the centre gap in columns 14 to
 * 17, output side up, so the output, bypass and gain capacitors stand in the
 * top half and the volume knob feeds pin 3 along row I. The battery feeds the
 * bottom rails, joined to the top rails at the left end.
 */
export function buildGuitarAmpProject() {
    const { lm386, jack, speaker, battery } = GUITAR_AMP_PARTS;
    return createPhysicalProject({
        surfaces: [createHalfBreadboardSurface({ id: BOARD, x: 40, y: 30 })],
        components: [
            // Turned round (180°): pins 5-8 in row E, pins 4-1 in row F.
            mounted('amp', lm386.id, 'dip8-300mil', 180, {
                5: 'E14', 6: 'E15', 7: 'E16', 8: 'E17', 4: 'F14', 3: 'F15', 2: 'F16', 1: 'F17',
            }),
            mounted('volume', 'potentiometer', 'pot-linear-3', 0, { GND: 'G4', SIG: 'G5', VCC: 'G6' }),
            mounted('c-out', 'capacitor-electrolytic', 'electrolytic-capacitor-2.54', 0, { '+': 'A11', '-': 'A12' }, { value: '220µF' }),
            mounted('r-zobel', 'resistor', 'axial-4', 180, { 1: 'C14', 2: 'C10' }, { value: '10' }),
            mounted('c-zobel', 'capacitor-ceramic', 'ceramic-capacitor-2.54', 0, { 1: 'A9', 2: 'A10' }, { value: '100nF' }),
            mounted('c-gain', 'capacitor-electrolytic', 'electrolytic-capacitor-2.54', 0, { '+': 'A18', '-': 'A19' }, { value: '10µF' }),
            mounted('c-bypass', 'capacitor-electrolytic', 'electrolytic-capacitor-2.54', 0, { '+': 'A21', '-': 'A22' }, { value: '10µF' }),
            mounted('c-supply', 'capacitor-electrolytic', 'electrolytic-capacitor-2.54', 0, { '+': 'F25', '-': 'F26' }, { value: '100µF' }),
            free('jack', jack.id, 6, 100),
            free('speaker', speaker.id, 132, 34),
            free('battery', battery.id, 104, 100),
        ],
        wires: [
            // Guitar -> volume knob -> LM386 +INPUT (pin 3).
            wire('w-tip', pin('jack', 'TIP'), hole('J6'), AUDIO),
            wire('w-sleeve', pin('jack', 'SLEEVE'), hole('I4'), GROUND),
            wire('w-volume', hole('I5'), hole('I15'), AUDIO),
            wire('w-volume-gnd', hole('J4'), hole('BN4'), GROUND),
            // GND (pin 4) and −INPUT (pin 2) to the ground rail.
            wire('w-pin4-gnd', hole('J14'), hole('BN12'), GROUND),
            wire('w-pin2-gnd', hole('J16'), hole('BN14'), GROUND),
            // Output (pin 5) -> 220 µF -> speaker, with the Zobel network (10 Ω + 100 nF) to ground.
            wire('w-out', hole('B14'), hole('B11'), OUTPUT),
            wire('w-speaker-plus', hole('D12'), pin('speaker', '+'), OUTPUT),
            wire('w-speaker-gnd', pin('speaker', '-'), hole('BN24'), GROUND),
            wire('w-zobel-gnd', hole('D9'), hole('TN6'), GROUND),
            // Gain 200: 10 µF between pin 1 (+) and pin 8.
            wire('w-gain-pin1', hole('C18'), hole('G17'), '#3b82f6'),
            wire('w-gain-pin8', hole('D17'), hole('D19'), '#3b82f6'),
            // Bypass (pin 7): 10 µF to ground.
            wire('w-bypass', hole('B16'), hole('B21'), '#a855f7'),
            wire('w-bypass-gnd', hole('D22'), hole('TN21'), GROUND),
            // Supply: 9 V on pin 6, 100 µF across the battery.
            wire('w-vs', hole('D15'), hole('TP13'), POWER),
            wire('w-supply-plus', hole('J25'), hole('BP21'), POWER),
            wire('w-supply-gnd', hole('J26'), hole('BN22'), GROUND),
            // Join the top and bottom rails, then the battery.
            wire('w-rail-plus', hole('TP1'), hole('BP1'), POWER),
            wire('w-rail-gnd', hole('TN2'), hole('BN2'), GROUND),
            wire('w-battery-plus', pin('battery', '+'), hole('BP25'), POWER),
            wire('w-battery-gnd', pin('battery', '-'), hole('BN25'), GROUND),
        ],
        properties: {
            title: 'Guitar amplifier (LM386)',
            notes: 'LM386 practice amp, 9 V. Values: volume 10 kΩ, gain cap 10 µF (pins 1-8), bypass 10 µF (pin 7), output 220 µF, Zobel 10 Ω + 100 nF, supply 100 µF, speaker 8 Ω. Elera checks the wiring; it does not simulate the sound.',
            customParts: Object.values(GUITAR_AMP_PARTS).map(part => structuredClone(part)),
        },
    });
}
