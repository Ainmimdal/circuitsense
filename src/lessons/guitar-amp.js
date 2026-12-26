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

// Drawn in the same plain, lit style as Elera's own parts
// (src/components/basic-part-elements.js): real materials, soft highlights,
// no badges or big captions.
const JACK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="150" height="100" viewBox="0 0 150 100">
<defs>
<linearGradient id="m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#eef0f2"/><stop offset=".45" stop-color="#a9aeb5"/><stop offset="1" stop-color="#6b7178"/></linearGradient>
<linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a3a3c"/><stop offset="1" stop-color="#151516"/></linearGradient>
<linearGradient id="br" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#b8892e"/><stop offset=".5" stop-color="#f0cf7a"/><stop offset="1" stop-color="#a9791f"/></linearGradient>
</defs>
<rect x="6" y="33" width="44" height="26" rx="2" fill="url(#m)"/>
<g stroke="#5f656c" stroke-width="1.1" opacity=".55">
<path d="M12 33v26M17 33v26M22 33v26M27 33v26M32 33v26M37 33v26M42 33v26"/></g>
<ellipse cx="6" cy="46" rx="3" ry="13" fill="#8a9098"/><ellipse cx="6" cy="46" rx="1.6" ry="6.5" fill="#1b1b1c"/>
<path d="M50 24h12v44H50z" fill="url(#m)" stroke="#6b7178" stroke-width=".8"/>
<path d="M50 35h12M50 57h12" stroke="#6b7178" stroke-width=".8"/>
<rect x="62" y="28" width="66" height="36" rx="3" fill="url(#b)" stroke="#55555a" stroke-width="1"/>
<rect x="64" y="30" width="62" height="5" rx="2.5" fill="#fff" opacity=".12"/>
<path d="M78 64h8v24a4 4 0 0 1-8 0z" fill="url(#br)"/><circle cx="82" cy="80" r="2.2" fill="#1b1b1c"/>
<path d="M108 64h8v24a4 4 0 0 1-8 0z" fill="url(#m)"/><circle cx="112" cy="80" r="2.2" fill="#1b1b1c"/>
<text x="82" y="50" fill="#9ca3af" font-family="Arial, sans-serif" font-size="9" font-weight="700" text-anchor="middle">T</text>
<text x="112" y="50" fill="#9ca3af" font-family="Arial, sans-serif" font-size="9" font-weight="700" text-anchor="middle">S</text>
</svg>`;

const SPEAKER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="140" height="160" viewBox="0 0 140 160">
<defs>
<radialGradient id="c" cx=".42" cy=".38" r=".75"><stop offset="0" stop-color="#4a4a4d"/><stop offset=".6" stop-color="#232325"/><stop offset="1" stop-color="#121213"/></radialGradient>
<radialGradient id="d" cx=".38" cy=".34" r=".8"><stop offset="0" stop-color="#5c5c60"/><stop offset="1" stop-color="#1d1d1f"/></radialGradient>
<linearGradient id="f" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d9dce0"/><stop offset=".5" stop-color="#9aa0a7"/><stop offset="1" stop-color="#70767d"/></linearGradient>
</defs>
<path d="M18 4h104a14 14 0 0 1 14 14v96a14 14 0 0 1-14 14H18A14 14 0 0 1 4 114V18A14 14 0 0 1 18 4z" fill="url(#f)" stroke="#646a71" stroke-width="1"/>
<circle cx="16" cy="16" r="4" fill="#2a2a2c"/><circle cx="124" cy="16" r="4" fill="#2a2a2c"/>
<circle cx="16" cy="116" r="4" fill="#2a2a2c"/><circle cx="124" cy="116" r="4" fill="#2a2a2c"/>
<circle cx="70" cy="66" r="59" fill="#2b2b2d"/>
<circle cx="70" cy="66" r="56" fill="#1a1a1b" stroke="#3a3a3d" stroke-width="3"/>
<circle cx="70" cy="66" r="50" fill="url(#c)"/>
<circle cx="70" cy="66" r="40" fill="none" stroke="#000" stroke-opacity=".35" stroke-width="1"/>
<circle cx="70" cy="66" r="30" fill="none" stroke="#fff" stroke-opacity=".06" stroke-width="1"/>
<circle cx="70" cy="66" r="17" fill="url(#d)"/>
<ellipse cx="64" cy="59" rx="7" ry="4.5" fill="#fff" opacity=".12"/>
<rect x="44" y="126" width="52" height="12" rx="2" fill="#e8dcc0" stroke="#8d7b55" stroke-width=".8"/>
<path d="M54 138v18" stroke="#a8a8a8" stroke-width="3" stroke-linecap="round"/>
<path d="M86 138v18" stroke="#a8a8a8" stroke-width="3" stroke-linecap="round"/>
<text x="54" y="135.5" fill="#c0392b" font-family="Arial, sans-serif" font-size="9" font-weight="700" text-anchor="middle">+</text>
<text x="86" y="135.5" fill="#4a3b1c" font-family="Arial, sans-serif" font-size="9" font-weight="700" text-anchor="middle">−</text>
</svg>`;

const BATTERY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="200" viewBox="0 0 100 200">
<defs>
<linearGradient id="k" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#1c1c1e"/><stop offset=".22" stop-color="#3b3b3f"/><stop offset=".5" stop-color="#232326"/><stop offset="1" stop-color="#111113"/></linearGradient>
<linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8a6a22"/><stop offset=".25" stop-color="#d8b45a"/><stop offset=".55" stop-color="#a5822f"/><stop offset="1" stop-color="#6e531a"/></linearGradient>
<linearGradient id="s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8d939a"/><stop offset=".3" stop-color="#e6e8eb"/><stop offset="1" stop-color="#7b8188"/></linearGradient>
</defs>
<path d="M38 4v22c0 8-6 10-6 18v6" fill="none" stroke="#c62828" stroke-width="3.2" stroke-linecap="round"/>
<path d="M62 4v22c0 8 6 10 6 18v6" fill="none" stroke="#6b6b70" stroke-width="4.8" stroke-linecap="round"/>
<path d="M62 4v22c0 8 6 10 6 18v6" fill="none" stroke="#1f1f21" stroke-width="3.2" stroke-linecap="round"/>
<path d="M38 2v5M62 2v5" stroke="#c9ccd0" stroke-width="3.2" stroke-linecap="round"/>
<rect x="16" y="46" width="68" height="17" rx="3" fill="#2a2a2d" stroke="#6b6b70" stroke-width="1"/>
<circle cx="32" cy="54.5" r="3" fill="#4b4b50"/><circle cx="68" cy="54.5" r="3" fill="#4b4b50"/>
<rect x="18" y="48" width="64" height="3" rx="1.5" fill="#fff" opacity=".12"/>
<rect x="8" y="62" width="84" height="12" rx="2" fill="url(#s)"/>
<rect x="8" y="74" width="84" height="122" rx="4" fill="url(#k)"/>
<rect x="8" y="150" width="84" height="46" rx="4" fill="url(#g)"/>
<rect x="8" y="150" width="84" height="6" fill="url(#g)"/>
<rect x="12" y="76" width="7" height="118" rx="3" fill="#fff" opacity=".08"/>
<text x="50" y="118" fill="#e5e7eb" font-family="Arial, sans-serif" font-size="20" font-weight="700" text-anchor="middle">9V</text>
<text x="50" y="134" fill="#9ca3af" font-family="Arial, sans-serif" font-size="7.5" letter-spacing=".5" text-anchor="middle">ALKALINE</text>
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
        size: { width: 150, height: 100 },
        physicalSizeMm: { width: 30, height: 20 },
        isPassive: true,
        customPins: [
            { name: 'TIP', type: PIN.SIGNAL, x: 82, y: 91 },
            { name: 'SLEEVE', type: PIN.SIGNAL, x: 112, y: 91 },
        ],
    },
    speaker: {
        id: 'custom-speaker-8-ohm',
        name: 'Speaker (8 Ω)',
        description: '8 Ω, 0.5 W speaker. The output capacitor feeds +, and − goes to ground.',
        keywords: ['speaker', 'loudspeaker', '8 ohm', 'audio output', 'sound'],
        imageUrl: svgUrl(SPEAKER_SVG),
        size: { width: 140, height: 160 },
        physicalSizeMm: { width: 34, height: 39 },
        isPassive: true,
        customPins: [
            { name: '+', type: PIN.SIGNAL, x: 54, y: 156 },
            { name: '-', type: PIN.SIGNAL, x: 86, y: 156 },
        ],
    },
    battery: {
        id: 'custom-9v-battery',
        name: '9V Battery',
        description: '9 V battery with a snap clip. It powers the circuit by itself, so no Arduino is needed.',
        keywords: ['battery', '9v', 'power', 'pp3', 'supply'],
        imageUrl: svgUrl(BATTERY_SVG),
        size: { width: 100, height: 200 },
        physicalSizeMm: { width: 22, height: 44 },
        powerSource: { voltage: 9 },
        customPins: [
            { name: '+', type: PIN.VCC, x: 38, y: 3 },
            { name: '-', type: PIN.GND, x: 62, y: 3 },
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
            free('jack', jack.id, 10, 92),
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
