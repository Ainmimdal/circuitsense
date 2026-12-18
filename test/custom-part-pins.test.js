import test from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';

import {
    detectSvgPins,
    guessPinType,
    layoutPinRow,
    migrateCustomPinRefs,
    nextPinName,
    rescalePins,
    validateBuilderPins,
    withExplicitSvgSize,
} from '../src/core/custom-part-pins.js';

const parse = text => new DOMParser().parseFromString(text, 'image/svg+xml');

test('pin types are guessed from the names printed on modules', () => {
    assert.equal(guessPinType('GND'), 'GND');
    assert.equal(guessPinType('vcc'), 'VCC');
    assert.equal(guessPinType('5V'), 'VCC');
    assert.equal(guessPinType('3V3'), 'VCC');
    assert.equal(guessPinType('SDA'), 'I2C_SDA');
    assert.equal(guessPinType('scl'), 'I2C_SCL');
    assert.equal(guessPinType('A0'), 'ANALOG');
    assert.equal(guessPinType('AO'), 'ANALOG');
    assert.equal(guessPinType('DO'), 'DIGITAL');
    assert.equal(guessPinType('OUT'), 'DIGITAL');
    assert.equal(guessPinType('PIN1'), 'SIGNAL');
    assert.equal(guessPinType(''), 'SIGNAL');
});

test('validation flags empty and duplicate pin names, ignoring case', () => {
    const result = validateBuilderPins([{ name: 'GND' }, { name: ' ' }, { name: 'gnd' }, { name: 'VCC' }]);
    assert.equal(result.ok, false);
    assert.equal(result.message, '3 pins need fixing.');
    assert.match(result.pinErrors[0], /already called/);
    assert.equal(result.pinErrors[1], 'Give this pin a name.');
    assert.match(result.pinErrors[2], /already called/);
    assert.equal(result.pinErrors[3], '');
    assert.deepEqual(validateBuilderPins([]), { ok: false, message: 'Add at least one pin.', pinErrors: [] });
    assert.equal(validateBuilderPins([{ name: 'A' }, { name: 'B' }]).ok, true);
});

test('default pin names skip names that are already taken', () => {
    assert.equal(nextPinName([]), 'PIN1');
    assert.equal(nextPinName([{ name: 'PIN1' }, { name: 'pin2' }]), 'PIN3');
});

test('a pin row spreads pins evenly from the first pin to the last', () => {
    const pins = layoutPinRow({ x: 10, y: 50 }, { x: 40, y: 50 }, 4, [{ name: 'PIN1' }]);
    assert.deepEqual(pins.map(pin => [pin.name, pin.x, pin.y]), [
        ['PIN2', 10, 50], ['PIN3', 20, 50], ['PIN4', 30, 50], ['PIN5', 40, 50],
    ]);
    assert.equal(layoutPinRow({ x: 1, y: 2 }, { x: 9, y: 9 }, 1).length, 1);
});

test('pins stay on the same spot of the artwork when the image is replaced', () => {
    const pins = rescalePins([{ name: 'A', x: 50, y: 20 }], { width: 100, height: 40 }, { width: 200, height: 80 });
    assert.deepEqual(pins, [{ name: 'A', x: 100, y: 40 }]);
});

test('renaming pins of a placed custom part keeps its wires, removing a pin drops its wires', () => {
    const project = {
        components: [{ id: 'c1', definitionId: 'custom-x' }, { id: 'c2', definitionId: 'led' }],
        wires: [
            { id: 'w1', from: { type: 'component-pin', componentId: 'c1', pinId: 'PIN1' }, to: { type: 'component-pin', componentId: 'c2', pinId: 'A' } },
            { id: 'w2', from: { type: 'component-pin', componentId: 'c1', pinId: 'PIN2' }, to: { type: 'component-pin', componentId: 'c2', pinId: 'C' } },
            { id: 'w3', from: { type: 'component-pin', componentId: 'c2', pinId: 'PIN1' }, to: { type: 'surface-hole', surfaceId: 's', holeId: 'a1' } },
        ],
    };
    const { project: next, changed, removedWires } = migrateCustomPinRefs(project, 'custom-x', { PIN1: 'VCC' }, ['PIN2']);
    assert.equal(changed, true);
    assert.equal(removedWires, 1);
    assert.deepEqual(next.wires.map(wire => wire.id), ['w1', 'w3']);
    assert.equal(next.wires[0].from.pinId, 'VCC');
    assert.equal(next.wires[1].from.pinId, 'PIN1', 'other parts keep their pin names');
    assert.equal(project.wires[0].from.pinId, 'PIN1', 'the original project is not mutated');
    assert.equal(migrateCustomPinRefs(project, 'custom-other', { PIN1: 'X' }).changed, false);
});

test('Fritzing connector ids become pins, preferring the terminal point and honouring transforms', () => {
    const doc = parse(`<svg xmlns="http://www.w3.org/2000/svg" width="1in" height="0.5in" viewBox="0 0 100 50">
        <g transform="translate(10 5)">
            <rect id="connector0pin" x="0" y="30" width="6" height="6"/>
            <rect id="connector1pin" x="20" y="30" width="6" height="6"/>
            <line id="connector1leg" x1="23" y1="36" x2="23" y2="45"/>
            <circle id="connector1terminal" cx="23" cy="40" r="0.5"/>
        </g>
    </svg>`);
    const result = detectSvgPins(doc);
    assert.equal(result.method, 'fritzing');
    assert.deepEqual(result.size, { width: 96, height: 48 });
    // User units are scaled by 0.96 to reach 96 px per inch.
    assert.deepEqual(result.pins.map(pin => [pin.name, pin.x, pin.y]), [
        ['PIN1', 12.5, 36.5],
        ['PIN2', 31.7, 43.2],
    ]);
});

test('elements labelled pin-NAME keep their names and get a guessed type', () => {
    const doc = parse(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40">
        <rect x="0" y="0" width="80" height="40"/>
        <circle id="pin-VCC" cx="10" cy="30" r="3"/>
        <circle id="pin_GND" cx="20" cy="30" r="3"/>
        <path data-pin="sda" d="M 28 27 l 4 0 l 0 6 l -4 0 z"/>
    </svg>`);
    const result = detectSvgPins(doc);
    assert.equal(result.method, 'labelled');
    assert.deepEqual(result.pins, [
        { name: 'VCC', x: 10, y: 30, type: 'VCC' },
        { name: 'GND', x: 20, y: 30, type: 'GND' },
        { name: 'SDA', x: 30, y: 30, type: 'I2C_SDA' },
    ]);
});

test('a plain drawing with a header row is detected and named from the printed labels', () => {
    const pads = [0, 1, 2, 3].map(i => `<circle cx="${50 + i * 25}" cy="100" r="6" fill="gold"/>`).join('');
    const labels = ['VCC', 'GND', 'SCL', 'SDA'].map((label, i) =>
        `<text x="${50 + i * 25}" y="88" font-size="8" text-anchor="middle">${label}</text>`).join('');
    const doc = parse(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120">
        <rect x="10" y="10" width="180" height="100" fill="#1565c0"/>
        <circle cx="30" cy="30" r="3"/>
        <text x="40" y="50">SENSOR</text>
        ${pads}${labels}
    </svg>`);
    const result = detectSvgPins(doc);
    assert.equal(result.method, 'pad-rows');
    assert.deepEqual(result.pins.map(pin => [pin.name, pin.type, pin.x, pin.y]), [
        ['VCC', 'VCC', 50, 100],
        ['GND', 'GND', 75, 100],
        ['SCL', 'I2C_SCL', 100, 100],
        ['SDA', 'I2C_SDA', 125, 100],
    ]);
});

test('artwork without pin-like shapes finds nothing instead of guessing', () => {
    const doc = parse(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120">
        <rect x="10" y="10" width="180" height="100"/>
        <circle cx="30" cy="30" r="4"/>
        <circle cx="150" cy="90" r="9"/>
    </svg>`);
    assert.deepEqual(detectSvgPins(doc).pins, []);
    assert.equal(detectSvgPins(parse('<html/>')).method, 'none');
});

test('SVGs with only a viewBox get an explicit pixel size', () => {
    const doc = parse('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect width="40" height="20"/></svg>');
    assert.deepEqual(withExplicitSvgSize(doc), { width: 40, height: 20 });
    const text = new XMLSerializer().serializeToString(doc);
    assert.match(text, /width="40"/);
    assert.match(text, /height="20"/);
    const inches = parse('<svg xmlns="http://www.w3.org/2000/svg" width="1in" height="0.5in"/>');
    assert.deepEqual(withExplicitSvgSize(inches), { width: 96, height: 48 });
    assert.equal(inches.documentElement.getAttribute('viewBox'), '0 0 1 0.5');
});
