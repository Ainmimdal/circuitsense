/**
 * Turns the names a model (or a student) uses into Elera's own part and pin ids.
 * "D9", "pin 9" and "9" are the same Uno pin; "anode", "+" and "A" the same LED leg.
 * Pure, no DOM.
 */
import { getComponentDef, PIN } from '../component-library.js';
import { listPartDefinitions } from '../core/part-registry.js';
import { controllerPinMetadata, PIN_CAPABILITY } from '../core/pin-capabilities.js';
import { defaultFootprintForComponent } from '../physical/footprints.js';

const SUPPLY = new Set([PIN.VCC, PIN.GND]);
const BUS = new Set([PIN.I2C_SDA, PIN.I2C_SCL]);

// Everyday names that match more than one library part, with the one a beginner means.
const PART_ALIASES = {
    arduino: 'arduino-uno', uno: 'arduino-uno', nano: 'arduino-nano', mega: 'arduino-mega', esp32: 'esp32-devkit-v1',
    light: 'led', 'red led': 'led', button: 'pushbutton', 'push button': 'pushbutton', switch: 'slide-switch',
    ultrasonic: 'hc-sr04', 'ultrasonic sensor': 'hc-sr04', 'distance sensor': 'hc-sr04',
    lcd: 'lcd1602', 'lcd display': 'lcd1602', oled: 'ssd1306', knob: 'potentiometer', pot: 'potentiometer', joystick: 'analog-joystick',
    ldr: 'photoresistor', 'light sensor': 'photoresistor-sensor', 'motion sensor': 'pir-motion', pir: 'pir-motion',
    'temperature sensor': 'dht22', 'humidity sensor': 'dht22', motor: 'dc-motor', transistor: 'transistor-npn',
    'servo motor': 'servo', speaker: 'buzzer', 'piezo buzzer': 'buzzer', capacitor: 'capacitor-ceramic', relay: 'relay-dpdt',
};

const plain = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const tight = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9+-]/g, '');

/** Every part a student can place, except the internal ones. */
export function placeableParts() {
    return listPartDefinitions()
        .filter(definition => definition.category !== 'internal' && getComponentDef(definition.id) && defaultFootprintForComponent(definition.id))
        .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
}

export function isBreadboardName(text) {
    return /\bbreadboard\b/.test(plain(text));
}

/** The library id for a part name, or null. */
export function findPartId(text) {
    const wanted = plain(text);
    if (!wanted) return null;
    const parts = placeableParts();
    const exact = parts.find(part => part.id === String(text).trim()) || parts.find(part => plain(part.id) === wanted || plain(part.name) === wanted);
    if (exact) return exact.id;
    if (PART_ALIASES[wanted]) return PART_ALIASES[wanted];
    const words = wanted.split(' ').filter(word => !/^(a|an|the|\d+|ohm|k|red|green|blue|yellow|white|orange|module)$/.test(word));
    if (!words.length) return null;
    if (PART_ALIASES[words.join(' ')]) return PART_ALIASES[words.join(' ')];
    const named = parts.find(part => plain(part.id) === words.join(' ') || plain(part.name) === words.join(' '));
    if (named) return named.id;
    const matches = parts.filter(part => {
        const text = plain([part.id, part.name, ...(part.keywords || getComponentDef(part.id)?.keywords || [])].join(' '));
        return words.every(word => text.includes(word));
    });
    return matches.length === 1 ? matches[0].id : null;
}

/** Library parts whose names share a word with `text`, for "did you mean" errors. */
export function similarPartIds(text, limit = 6) {
    const words = plain(text).split(' ').filter(word => word.length > 2);
    return placeableParts()
        .filter(part => words.some(word => plain(`${part.id} ${part.name} ${part.description || ''}`).includes(word)))
        .slice(0, limit).map(part => part.id);
}

export function isController(component) {
    return Boolean(getComponentDef(component?.definitionId)?.autoWirePins);
}

export function partName(component) {
    return getComponentDef(component?.definitionId)?.name || component?.definitionId || 'part';
}

function pinIds(definitionId) {
    return (defaultFootprintForComponent(definitionId)?.pins || []).map(pin => pin.pinId);
}

/** The pins of a part that carry its signal: what a student chooses a board pin for. */
export function signalPins(definitionId) {
    return Object.entries(getComponentDef(definitionId)?.autoWire || {})
        .filter(([, role]) => !SUPPLY.has(role) && !BUS.has(role)).map(([pinId]) => pinId);
}

function pinWithRole(definitionId, wantedRole) {
    return Object.entries(getComponentDef(definitionId)?.autoWire || {}).find(([, role]) => role === wantedRole)?.[0] || null;
}

/** The leg Auto Wire uses for this leg: the two legs on one side of a push button are the same point. */
export function autoWireLeg(definitionId, pinId) {
    const definition = getComponentDef(definitionId);
    if (!definition?.autoWire || definition.autoWire[pinId]) return pinId;
    const group = (definition.pinGroups || []).find(pins => pins.includes(pinId));
    return group?.find(pin => definition.autoWire[pin]) || pinId;
}

/** A controller's pin id for names such as "D9", "pin 9", "GND", "VCC", "5v" or "SDA", or null. */
export function findBoardPin(definitionId, text) {
    const catalog = getComponentDef(definitionId)?.autoWirePins;
    if (!catalog) return null;
    const ids = pinIds(definitionId);
    const raw = String(text ?? '').trim().replace(/^(?:digital |analog |analogue )?pin\s*/i, '').replace(/^~/, '');
    const same = ids.find(id => id === raw) || ids.find(id => tight(id) === tight(raw));
    if (same) return same;
    const name = tight(raw);
    const digits = /^(?:d|gpio|io|pin)?(\d+)$/.exec(name)?.[1];
    if (digits !== undefined) return ids.find(id => id === digits || id === `D${digits}`) || null;
    if (/^(gnd|ground|-|minus|negative)\d*$/.test(name)) return catalog.ground?.[0] || null;
    if (/^(\+?5v|5volts?)$/.test(name)) return ids.find(id => id === '5V') || (catalog.logicVoltage === 5 ? catalog.power?.[0] : null) || null;
    if (/^(3v3|33v|3v)$/.test(name)) return ids.find(id => /^3(\.3V|V3)$/.test(id)) || null;
    if (/^(vcc|v\+|power|\+|plus|vin)$/.test(name)) return catalog.power?.[0] || null;
    if (name === 'sda') return catalog.i2c?.sda || null;
    if (name === 'scl') return catalog.i2c?.scl || null;
    if (name === 'rx') return catalog.uart?.rx?.[0] || null;
    if (name === 'tx') return catalog.uart?.tx?.[0] || null;
    return null;
}

/** A part's pin id for names such as "anode", "+", "signal" or "trig", or null. An empty name means its one signal pin. */
export function findPartPin(definitionId, text) {
    const ids = pinIds(definitionId);
    const raw = String(text ?? '').trim();
    const signals = signalPins(definitionId);
    if (!raw) return signals.length === 1 ? signals[0] : ids.length === 1 ? ids[0] : null;
    const same = ids.find(id => id === raw) || ids.find(id => tight(id) === tight(raw))
        || ids.find(id => tight(id).replace(/[+-]/g, '') === tight(raw).replace(/[+-]/g, '') && /[a-z0-9]/.test(tight(raw)));
    if (same) return same;
    const name = tight(raw.replace(/\s*(pin|leg)$/i, ''));
    if (ids.includes('A') && ids.includes('C')) {
        if (/^(anode|\+|plus|positive|long|longleg|vcc|signal|in)$/.test(name)) return 'A';
        if (/^(cathode|kathode|k|-|minus|negative|short|shortleg|gnd|ground)$/.test(name)) return 'C';
    }
    if (/^(gnd|ground|-|minus|negative|vss)$/.test(name)) return pinWithRole(definitionId, PIN.GND) || ids.find(id => /^gnd/i.test(id)) || null;
    if (/^(vcc|vdd|vin|v\+|\+|5v|3v3|33v|power|plus|positive)$/.test(name)) return pinWithRole(definitionId, PIN.VCC) || (signals.length === 1 ? signals[0] : null);
    if (/^(signal|sig|s|data|dat|out|output|in|input|pwm|do|dout|din|pin)$/.test(name) && signals.length === 1) return signals[0];
    // Buttons: "1", "a" and "1a" are one side, "2", "b" and "2a" the other.
    if (ids.includes('1.l')) {
        if (/^(1|a|in|signal)/.test(name)) return '1.l';
        if (/^(2|b|out)/.test(name)) return '2.l';
    }
    if (ids.includes('1') && ids.includes('2')) {
        if (/^(a|left|leg1|pin1)$/.test(name)) return '1';
        if (/^(b|right|leg2|pin2)$/.test(name)) return '2';
    }
    return ids.find(id => tight(id).startsWith(name) && name.length > 2) || null;
}

export function pinNamesOf(definitionId) {
    return pinIds(definitionId);
}

/** Runs such as 2 3 4 5 become 2-5, so a board's pins fit on one short line. */
export function shortPinList(pins) {
    const out = [];
    for (const pin of pins) {
        const match = /^(\D*)(\d+)$/.exec(pin);
        const last = out.at(-1);
        if (match && last?.prefix === match[1] && last.to + 1 === Number(match[2])) last.to++;
        else out.push(match ? { prefix: match[1], from: Number(match[2]), to: Number(match[2]) } : { text: pin });
    }
    return out.map(run => run.text ?? (run.to > run.from ? `${run.prefix}${run.from}-${run.prefix}${run.to}` : `${run.prefix}${run.from}`)).join(' ');
}

/** I/O pins of a controller, in the order the library lists them, without the serial pins. */
export function ioPins(definitionId) {
    return controllerPinMetadata(getComponentDef(definitionId))
        .filter(pin => pin.capabilities.some(capability => [PIN_CAPABILITY.DIGITAL, PIN_CAPABILITY.ANALOG].includes(capability)))
        .filter(pin => !pin.constraints.some(constraint => constraint.type === 'serial_reserved'))
        .map(pin => pin.pinId);
}

let cachedList = { key: '', text: '' };

/** The whole library in a few short lines, so the model never has to look a part up. */
export function partListForPrompt() {
    const parts = placeableParts();
    const key = parts.map(part => part.id).join();
    if (cachedList.key === key) return cachedList.text;
    const boards = [], wired = [], manual = [];
    for (const part of parts) {
        const label = plain(part.name) === plain(part.id) ? part.id : `${part.id} (${part.name})`;
        const definition = getComponentDef(part.id);
        if (definition.autoWirePins) boards.push(label);
        else if (definition.autoWire) wired.push(signalPins(part.id).length ? `${label}: ${signalPins(part.id).join(' ')}` : `${label}: I2C`);
        else if (pinIds(part.id).length) manual.push(`${label}: ${pinIds(part.id).join(' ')}`);
        else manual.push(label);
    }
    cachedList = { key, text: [
        `Boards: ${boards.join(', ')}.`,
        `Parts Elera wires by itself, with the signal pins you may give a board pin: ${wired.join('; ')}.`,
        `Parts you must wire pin by pin, with all their pins: ${manual.join('; ')}.`,
    ].join('\n') };
    return cachedList.text;
}
