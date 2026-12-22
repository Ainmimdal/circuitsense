/** Small, pure descriptions of the project for the AI, so each request stays short. No DOM. */
import { getComponentDef } from '../component-library.js';
import { ConnectivityResolver } from '../physical/connectivity.js';
import { validatePhysicalProject } from '../physical/validation.js';
import { starterSketch } from '../simulation/compile.js';
import { boardProfile, SIMULATED_BOARDS } from '../simulation/simulated-boards.js';
import { ioPins, isController, partName, shortPinList } from './part-names.js';

const MAX_PARTS = 60;
const MAX_NETS = 60;
const MAX_ISSUES = 15;

/** A board's pins and which are taken, so the model uses names that exist: "uno = Arduino Uno (pins 2-13 ...; in use 9)". */
function boardPins(component, nets) {
    const used = nets.filter(net => net.length > 1).flat().filter(ref => ref.componentId === component.id).map(ref => ref.pinId);
    const catalog = getComponentDef(component.definitionId).autoWirePins;
    const signals = used.filter(pin => !catalog.power?.includes(pin) && !catalog.ground?.includes(pin));
    return ` (pins ${shortPinList(ioPins(component.definitionId))} ${(catalog.power || []).join(' ')} GND; ${signals.length ? `in use ${shortPinList(signals)}` : 'all free'})`;
}

/**
 * Parts and the pins that are joined (by wires or through the breadboard), as short text:
 * "uno.9, r1.1" instead of the raw project JSON with placements and hole ids.
 */
export function circuitPinMap(project) {
    const components = project?.components || [];
    if (!components.length) return 'Parts: none. The canvas is empty.';
    const pinNets = new ConnectivityResolver(project).nets().map(net => net.filter(ref => ref.type === 'component-pin'));
    const parts = components.slice(0, MAX_PARTS).map(component => `${component.id} = ${partName(component)}${isController(component) ? boardPins(component, pinNets) : ''}`);
    const lines = [`Parts (instance id = part): ${parts.join('; ')}${components.length > MAX_PARTS ? `; and ${components.length - MAX_PARTS} more` : ''}`];

    const nets = [];
    for (const net of pinNets) {
        const pins = net.map(ref => `${ref.componentId}.${ref.pinId}`);
        if (pins.length >= 2) nets.push(pins.sort().join(', '));
    }
    nets.sort();
    lines.push(nets.length
        ? `Connected pins, one group per line:\n${nets.slice(0, MAX_NETS).join('\n')}${nets.length > MAX_NETS ? `\n(and ${nets.length - MAX_NETS} more groups)` : ''}`
        : 'Connected pins: none yet.');
    return lines.join('\n');
}

/** Validation findings as short lines, errors first. */
export function validationLines(project) {
    const issues = validatePhysicalProject(project).all;
    if (!issues.length) return 'Problems: none.';
    const order = { error: 0, warning: 1, info: 2 };
    const sorted = [...issues].sort((a, b) => (order[a.severity] ?? 3) - (order[b.severity] ?? 3));
    const shown = sorted.slice(0, MAX_ISSUES)
        .map(issue => `- ${issue.severity}: ${issue.message}${issue.instanceId ? ` (${issue.instanceId})` : ''}`);
    return `Problems (${issues.length}):\n${shown.join('\n')}${issues.length > MAX_ISSUES ? `\n- and ${issues.length - MAX_ISSUES} more` : ''}`;
}

/** The board the code runs on, if the circuit has one. */
export function sketchBoard(project) {
    return (project?.components || []).find(component => SIMULATED_BOARDS.includes(component.definitionId)) || null;
}

/** The sketch in the Code tab: the student's own, or the starter code for the board. */
export function currentSketch(project) {
    const own = project?.properties?.sketch;
    if (own != null) return own;
    const board = sketchBoard(project);
    return starterSketch(boardProfile(board?.definitionId)?.compileBoard);
}

const CODE_WORDS = /\b(code|coding|sketch|program|programs|compil\w*|syntax|serial|librar(y|ies)|include|void|setup|loop|function|variable|millis|delay|digitalwrite|analogread|explain|blink\w*|faster|slower)\b|#include|\(\)/i;
const CIRCUIT_WORDS = /\b(build|wire|wires|wiring|rewire|connect\w*|place|add|remove|delete|circuit|breadboard|component|components|part|parts|led|resistor|button|sensor|arrange|layout|route|validate|clear|undo|pin|pins)\b/i;

const BUILD_WORDS = /\b(build|make me|add|place|put|wire|connect|circuit|attach|remove|delete|replace|move)\b/i;

/** True when a request asks for a circuit change, not only for code about the circuit. */
export function asksToBuild(prompt) {
    return BUILD_WORDS.test(String(prompt || ''));
}

/**
 * What a request is about, so only the tools it needs are sent:
 * 'code' (only the sketch), 'circuit', or 'both'.
 */
export function requestIntent(prompt) {
    const text = String(prompt || '');
    const code = CODE_WORDS.test(text);
    const circuit = CIRCUIT_WORDS.test(text);
    if (code && !circuit) return 'code';
    if (code && circuit) return 'both';
    return 'circuit';
}
