// Measures the AI assistant on real requests: did the circuit come out right, how long did it take,
// how many model calls, which steps failed. It drives the real agent and store against the free model.
//
//   node scripts/ai-benchmark.mjs --runs 5 [--case led-pin-9] [--url https://.../api/ai] [--repo path] [--out file.json]
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean)
    .map(part => { const [key, ...rest] = part.trim().split(' '); return [key, rest.join(' ') || true]; }));
const repo = resolve(args.repo || join(dirname(fileURLToPath(import.meta.url)), '..'));
process.env.VITE_FREE_AI_URL = args.url || process.env.VITE_FREE_AI_URL || 'https://circuitsense.imad-addin.workers.dev/api/ai';
const load = path => import(pathToFileURL(join(repo, 'src', path)));

const { EleraAiAgent } = await load('ai/agent.js');
const { requestChatCompletion } = await load('ai/providers.js');
const { DEFAULT_AI_SETTINGS } = await load('ai/config.js');
const { PhysicalCircuitStore } = await load('physical/circuit-store.js');
const { ConnectivityResolver } = await load('physical/connectivity.js');
const { validatePhysicalProject } = await load('physical/validation.js');

const board = { id: 'breadboard-1', type: 'breadboard', definitionId: 'half-breadboard-400', transform: { x: 30, y: 12, rotation: 0 } };
const uno = { id: 'uno', definitionId: 'arduino-uno', footprintId: 'free:arduino-uno', properties: {}, placement: { type: 'free', position: { x: 42, y: 80 }, rotation: 0 } };
const unoOnBreadboard = { schemaVersion: 4, surfaces: [board], components: [uno], wires: [], properties: {} };

/** Which parts' pins share a net, treating a resistor as a wire (`through`). */
function reader(project) {
    const nets = new ConnectivityResolver(project).nets().map(net => net.filter(ref => ref.type === 'component-pin'));
    const netOf = (id, pin) => nets.findIndex(net => net.some(ref => ref.componentId === id && ref.pinId === pin));
    const byType = type => project.components.filter(component => component.definitionId === type);
    const reaches = (id, pin, test) => {
        const seen = new Set(), queue = [netOf(id, pin)];
        while (queue.length) {
            const index = queue.pop();
            if (index < 0 || seen.has(index)) continue;
            seen.add(index);
            for (const ref of nets[index]) {
                if (test(ref)) return true;
                const part = project.components.find(component => component.id === ref.componentId);
                if (part?.definitionId === 'resistor') queue.push(netOf(ref.componentId, ref.pinId === '1' ? '2' : '1'));
            }
        }
        return false;
    };
    const toBoard = (id, pin, boardPin) => reaches(id, pin, ref => ref.componentId === 'uno' && (boardPin === 'GND' ? /^GND/.test(ref.pinId) : ref.pinId === boardPin));
    return { byType, toBoard };
}
const ledOn = pin => project => {
    const { byType, toBoard } = reader(project);
    const leds = byType('led');
    return leds.length === 1 && toBoard(leds[0].id, 'A', pin) && toBoard(leds[0].id, 'C', 'GND') && byType('resistor').length >= 1;
};
const colorOn = (project, color, pin) => {
    const { byType, toBoard } = reader(project);
    return byType('led').some(led => led.properties?.color === color && toBoard(led.id, 'A', pin) && toBoard(led.id, 'C', 'GND'));
};
const buttonOn = pin => project => {
    const { byType, toBoard } = reader(project);
    const button = byType('pushbutton')[0] || byType('pushbutton-large')[0];
    return Boolean(button) && ['1.l', '2.l'].some(leg => toBoard(button.id, leg, pin));
};

const CASES = {
    'led-pin-9': { steps: [{ prompt: 'add an LED on pin 9', check: ledOn('9') }] },
    'connect-led-9': { steps: [{ prompt: 'connect led to pin 9', check: ledOn('9') }] },
    'led-then-move': { steps: [
        { prompt: 'Add an LED on pin 9 to my circuit', check: ledOn('9') },
        { prompt: 'move the led to pin 10', check: ledOn('10') },
    ] },
    'led-blink-code': { steps: [{ prompt: 'add an led on pin 9 and write code to make it blink', check: project => ledOn('9')(project) && /blink|digitalWrite/i.test(project.properties?.sketch || '') && /\b9\b/.test(project.properties?.sketch || '') }] },
    'button': { steps: [{ prompt: 'add a push button on pin 2', check: buttonOn('2') }] },
    'ultrasonic': { steps: [{ prompt: 'connect an ultrasonic sensor, trig on pin 7 and echo on pin 8', check: project => {
        const { byType, toBoard } = reader(project);
        const sensor = byType('hc-sr04')[0];
        return Boolean(sensor) && toBoard(sensor.id, 'TRIG', '7') && toBoard(sensor.id, 'ECHO', '8') && toBoard(sensor.id, 'VCC', '5V') && toBoard(sensor.id, 'GND', 'GND');
    } }] },
    'blink-button': { steps: [{ prompt: 'Build me an LED blink circuit with a push button to toggle it on and off', check: project => {
        const { byType } = reader(project);
        return byType('led').length === 1 && byType('pushbutton').length + byType('pushbutton-large').length === 1;
    } }] },
    'led-analog-pin': { steps: [{ prompt: 'connect an LED to pin A0', check: ledOn('A0') }] },
    'swap-leds': { steps: [
        { prompt: 'add a red LED on pin 9 and a green LED on pin 10', check: project => colorOn(project, 'red', '9') && colorOn(project, 'green', '10') },
        { prompt: 'swap the pins of the two LEDs', check: project => colorOn(project, 'red', '10') && colorOn(project, 'green', '9') },
    ] },
    // No code: the button itself switches the LED, so no signal pin may be used.
    'button-series': { steps: [{ prompt: 'wire a push button in series with an LED on 5V, without using any Arduino pin', check: project => {
        const { byType, toBoard } = reader(project);
        const [led] = byType('led'), [button] = byType('pushbutton');
        const pins = Array.from({ length: 14 }, (_, pin) => String(pin));
        return Boolean(led && button) && ['1.l', '2.l'].some(leg => toBoard(button.id, leg, '5V')) && toBoard(led.id, 'C', 'GND') &&
            byType('resistor').length === 1 && !pins.some(pin => toBoard(led.id, 'A', pin) || toBoard(button.id, '1.l', pin) || toBoard(button.id, '2.l', pin));
    } }] },
    'question': { steps: [{ prompt: 'why does an LED need a resistor?', check: project => project.components.length === 1 && project.wires.length === 0 }] },
};

async function runCase(name) {
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    store.importProject(structuredClone(unoOnBreadboard));
    const calls = [];
    const steps = [];
    let models = [], events = [];
    const agent = new EleraAiAgent({
        store, settings: { ...DEFAULT_AI_SETTINGS },
        request: async (settings, options) => {
            const started = performance.now();
            const entry = { model: null, ms: 0 };
            models.push(entry);
            try {
                const response = await requestChatCompletion(settings, { ...options, fetchImpl: async (url, init) => {
                    const reply = await fetch(url, init);
                    entry.model = reply.headers.get('x-elera-model');
                    entry.status = reply.status;
                    return reply;
                } });
                entry.tokens = [response.usage?.inputTokens, response.usage?.outputTokens];
                return response;
            } finally { entry.ms = Math.round(performance.now() - started); }
        },
        approve: async () => true,
        onEvent: event => {
            if (['tool-result', 'tool-retry'].includes(event.type)) events.push({ tool: event.name, status: event.status, ...(event.status === 'error' ? { args: event.args, error: event.result?.error } : {}) });
        },
    });
    for (const step of CASES[name].steps) {
        models = []; events = [];
        const started = performance.now();
        const result = { prompt: step.prompt };
        try { result.reply = (await agent.run(step.prompt)).text; } catch (error) { result.error = `${error.code || error.name}: ${error.message}`; }
        result.seconds = Math.round((performance.now() - started) / 100) / 10;
        const { errors, warnings } = validatePhysicalProject(store.project);
        Object.assign(result, { correct: Boolean(step.check(store.project)) && !errors.length, errors: errors.length, warnings: warnings.map(item => item.id),
            modelCalls: models.length, models, tools: events, failedTools: events.filter(event => event.status === 'error').length,
            parts: store.project.components.map(component => component.definitionId) });
        steps.push(result);
        calls.push(...models);
    }
    return steps;
}

const names = args.case ? String(args.case).split(',') : Object.keys(CASES);
const runs = Number(args.runs) || 3, pause = Number(args.pause ?? 4000);
const all = [];
for (let run = 0; run < runs; run++) {
    for (const name of names) {
        for (const step of await runCase(name)) {
            all.push({ case: name, run, ...step });
            console.log(`${step.correct ? 'ok  ' : 'FAIL'} ${name.padEnd(15)} ${String(step.seconds).padStart(5)}s  calls ${step.modelCalls}  failed steps ${step.failedTools}  ${step.models.map(model => `${model.model || model.status}:${model.ms}`).join(' ')}${step.error ? `  ${step.error}` : ''}`);
            for (const tool of step.tools.filter(item => item.error)) console.log(`       ${tool.tool}: ${tool.error}`);
        }
        await new Promise(done => setTimeout(done, pause));
    }
}
const median = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
console.log('\ncase / prompt | right | median s | max s | model calls | failed steps | tokens in/out');
for (const key of new Set(all.map(item => `${item.case} / ${item.prompt}`))) {
    const rows = all.filter(item => `${item.case} / ${item.prompt}` === key);
    const sum = index => Math.round(rows.reduce((total, row) => total + row.models.reduce((inner, model) => inner + (model.tokens?.[index] || 0), 0), 0) / rows.length);
    console.log(`${key} | ${rows.filter(row => row.correct).length}/${rows.length} | ${median(rows.map(row => row.seconds))} | ${Math.max(...rows.map(row => row.seconds))} | ${(rows.reduce((total, row) => total + row.modelCalls, 0) / rows.length).toFixed(1)} | ${rows.reduce((total, row) => total + row.failedTools, 0)} | ${sum(0)}/${sum(1)}`);
}
if (args.out) writeFileSync(args.out, JSON.stringify(all, null, 1));
