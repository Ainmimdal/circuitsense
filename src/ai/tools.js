/**
 * What the AI assistant can do in Elera. There are few tools on purpose: one
 * change_circuit call carries a whole request, and circuit-change.js turns it
 * into a checked plan, so a simple request takes one model call.
 */
import { getComponentDef } from '../component-library.js';
import { planCircuitChange } from './circuit-change.js';
import { circuitPinMap, currentSketch, sketchBoard, validationLines } from './context.js';

const MAX_SKETCH_CHARS = 20000;

function objectArgs(value, toolName) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError(`${toolName} expects a JSON object.`);
    }
    return value;
}

/**
 * group: which requests need the tool. 'circuit' tools are left out of a code-only request.
 * prepare(args): works out the change without applying it. It returns the `preview` lines the
 *   student approves, and throws when the change is not possible, before anyone is asked.
 * execute(args, { prepared }): applies it and returns the result for the model.
 * finish(result, args): the closing reply, so a request that worked needs no second model call.
 */
function tool(name, description, parameters, { mutating = false, alwaysConfirm = false, noApproval = false, group = 'circuit', prepare = null, execute, finish = null }) {
    return { name, description, parameters, mutating, alwaysConfirm, noApproval, group, prepare, execute, finish };
}

const strings = description => ({ type: 'array', items: { type: 'string' }, description });

function closingReply(reply, fallback, { notes = [], warnings = [] } = {}) {
    const text = String(reply || '').trim() || fallback;
    const extra = [...notes, ...(warnings.length ? [`Elera noticed: ${warnings.join(' ')}`] : [])];
    return [text, ...extra].join('\n\n');
}

export function createEleraToolRegistry(store) {
    if (!store?.project || typeof store.transaction !== 'function') {
        throw new TypeError('The Elera AI tools require a physical circuit store.');
    }

    const planChange = args => planCircuitChange(store.project, objectArgs(args, 'change_circuit'), { newWireId: () => store.newWireId() });

    const tools = [
        tool('change_circuit',
            'Make every circuit change of this request in ONE call: add, remove, wire, move to another pin, recolor or tidy parts. Elera places the parts, adds power, ground and LED resistors, and checks the result. All or nothing: if it is not possible, nothing changes and the error says what would work.', {
                type: 'object',
                properties: {
                    add: {
                        type: 'array', description: 'New parts.',
                        items: {
                            type: 'object',
                            properties: {
                                part: { type: 'string', description: 'Part id from the library, e.g. "led".' },
                                id: { type: 'string', description: 'Short name you give it, e.g. "led1".' },
                                color: { type: 'string', description: 'LED color.' },
                                value: { type: 'string', description: 'Resistor value, e.g. "10k".' },
                                unwired: { type: 'boolean', description: 'true to place it without wiring it.' },
                            },
                            required: ['part', 'id'],
                        },
                    },
                    wires: strings('Only the connections the student chose or your code needs, as "led1.A to uno.9". For a part that is already wired this moves it to the new pin.'),
                    remove: strings('Ids of parts to delete, with their wires.'),
                    disconnect: strings('Pins to unplug, as "led1.A".'),
                    set: {
                        type: 'array', description: 'Changes to parts already in the circuit.',
                        items: {
                            type: 'object',
                            properties: { part: { type: 'string', description: 'Id of the part.' }, color: { type: 'string' }, value: { type: 'string' } },
                            required: ['part'],
                        },
                    },
                    auto_wire: strings('Ids of parts already in the circuit that Elera should wire, or "all".'),
                    tidy: { type: 'boolean', description: 'true to arrange the whole circuit neatly. A new circuit is always arranged.' },
                    reply: { type: 'string', description: 'One or two short, friendly sentences for the student, shown when the change is applied.' },
                },
                required: ['reply'],
            }, {
                mutating: true,
                prepare(args) {
                    const plan = planChange(args);
                    return { ...plan, preview: plan.lines };
                },
                async execute(args, { prepared } = {}) {
                    // The student may have edited the circuit while deciding, so a stale plan is made again.
                    const plan = prepared?.base === store.project ? prepared : planChange(args);
                    if (plan.changed) {
                        store.transaction('ai-change-circuit', project => Object.assign(project, structuredClone(plan.project)));
                        await store.whenRoutesSettled?.();
                    }
                    return {
                        status: 'success',
                        changed: plan.changed,
                        done: plan.lines,
                        ...(plan.notes.length ? { notes: plan.notes } : {}),
                        ...(plan.warnings.length ? { warnings: plan.warnings } : {}),
                        circuit: circuitPinMap(store.project),
                        problems: validationLines(store.project),
                        next: 'If the student also asked for code, call write_sketch now. If not, answer in one short sentence.',
                    };
                },
                finish(result, args) {
                    // A call that carries only a reply is the model talking, not a change that did nothing.
                    const asked = Object.keys(args).some(key => key !== 'reply' && [].concat(args[key] ?? []).length);
                    if (!result.changed && asked) return 'Your circuit is already like that, so I changed nothing.';
                    return closingReply(args.reply, `Done: ${result.done.join('. ')}.`, result);
                },
            }),
        tool('write_sketch',
            'Put a complete Arduino sketch into the Code tab, replacing the code there. Use this for every code request instead of pasting code in your reply. Use the pins the parts are really on.', {
                type: 'object',
                properties: {
                    code: { type: 'string', description: 'The whole sketch, with setup() and loop().' },
                    summary: { type: 'string', description: 'One or two short sentences for the student on what the code does.' },
                },
                required: ['code', 'summary'],
            }, {
                mutating: true,
                noApproval: true,
                group: 'code',
                execute(args) {
                    const input = objectArgs(args, 'write_sketch');
                    const code = String(input.code || '').replace(/\r\n/g, '\n').trim();
                    if (!code) throw new TypeError('code must contain the sketch.');
                    if (code.length > MAX_SKETCH_CHARS) throw new TypeError(`The sketch is longer than ${MAX_SKETCH_CHARS} characters.`);
                    const previousCode = store.project.properties?.sketch ?? null;
                    if (typeof store.setSketch !== 'function') throw new TypeError('This project cannot hold code.');
                    store.setSketch(`${code}\n`);
                    return {
                        status: 'success',
                        message: 'The sketch is in the Code tab. Do not repeat the code in your reply.',
                        lines: code.split('\n').length,
                        // The chat panel uses this for its Undo button; it is not sent to the model.
                        ui: { previousCode, summary: String(input.summary || '').trim() },
                    };
                },
                finish: (result, args) => closingReply(args.summary, 'The code is in the Code tab.'),
            }),
        tool('read_sketch',
            'Read the Arduino sketch that is in the Code tab now.', { type: 'object', properties: {} }, {
                group: 'code',
                execute() {
                    const board = sketchBoard(store.project);
                    return { board: board ? getComponentDef(board.definitionId)?.name || board.definitionId : 'none', code: currentSketch(store.project) };
                },
            }),
        tool('undo_last_change',
            'Undo the most recent circuit change, when the student asks to undo.', { type: 'object', properties: {} }, {
                mutating: true,
                prepare: () => ({ preview: ['Undo the last circuit change'] }),
                execute: () => ({ status: store.undo() ? 'success' : 'nothing-to-undo' }),
                finish: result => (result.status === 'success' ? 'I undid the last change.' : 'There is nothing to undo.'),
            }),
        tool('clear_circuit',
            'Remove every part and wire. Call only when the student clearly asks to start over or empty the circuit.', { type: 'object', properties: {} }, {
                mutating: true,
                alwaysConfirm: true,
                prepare: () => ({ preview: [`Remove all ${store.project.components.length} parts and ${store.project.wires.length} wires`] }),
                execute() {
                    const counts = { components: store.project.components.length, wires: store.project.wires.length };
                    store.transaction('ai-clear-circuit', project => {
                        project.components = [];
                        project.wires = [];
                    });
                    return { status: 'success', removed: counts };
                },
                finish: () => 'The circuit is empty now. Undo brings it back.',
            }),
    ];

    return new Map(tools.map(entry => [entry.name, entry]));
}

/** Tool definitions for the provider. intent 'code' keeps only the code tools. */
export function toolDefinitions(registry, intent = 'both') {
    return [...registry.values()].filter(entry => intent !== 'code' || entry.group !== 'circuit').map(entry => ({
        type: 'function',
        function: {
            name: entry.name,
            description: entry.description,
            parameters: entry.parameters,
        },
    }));
}
