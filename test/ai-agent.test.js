import test from 'node:test';
import assert from 'node:assert/strict';

import { buildEleraProjectContext, buildEleraSystemPrompt, EleraAiAgent, REJECTED_REQUEST_TEXT } from '../src/ai/agent.js';
import {
    AI_KEY_SESSION_STORAGE_KEY,
    AI_SETTINGS_STORAGE_KEY,
    aiSettingsReady,
    chatCompletionsUrl,
    loadAiSettings,
    modelsUrl,
    normalizeAiSettings,
    saveAiSettings,
} from '../src/ai/config.js';
import {
    AiProviderError,
    listProviderModels,
    normalizeProviderModels,
    normalizeTokenUsage,
    requestChatCompletion,
} from '../src/ai/providers.js';
import { PhysicalCircuitStore } from '../src/physical/circuit-store.js';
import { ConnectivityResolver } from '../src/physical/connectivity.js';
import { validatePhysicalProject } from '../src/physical/validation.js';

class MemoryStorage {
    constructor() { this.values = new Map(); }
    getItem(key) { return this.values.get(key) ?? null; }
    setItem(key, value) { this.values.set(key, String(value)); }
    removeItem(key) { this.values.delete(key); }
}

function emptyStore() {
    const store = new PhysicalCircuitStore({ load: false, routingWorker: null });
    store.clear();
    return store;
}

test('AI settings persist configuration but keep API keys in session storage', () => {
    const local = new MemoryStorage();
    const session = new MemoryStorage();
    saveAiSettings({
        provider: 'gemini', model: 'gemini-test-flash', apiKey: 'secret-key', maxToolRounds: 32,
    }, { local, session });

    const persisted = JSON.parse(local.getItem(AI_SETTINGS_STORAGE_KEY));
    assert.equal(persisted.provider, 'gemini');
    assert.equal(persisted.model, 'gemini-test-flash');
    assert.equal(persisted.maxToolRounds, 32);
    assert.equal('apiKey' in persisted, false);
    assert.equal(session.getItem(AI_KEY_SESSION_STORAGE_KEY), 'secret-key');
    assert.equal(loadAiSettings({ local, session }).apiKey, 'secret-key');
});

test('AI tool-round preference is bounded to the supported BYOK range', () => {
    assert.equal(normalizeAiSettings({ maxToolRounds: 1 }).maxToolRounds, 5);
    assert.equal(normalizeAiSettings({ maxToolRounds: 27.6 }).maxToolRounds, 28);
    assert.equal(normalizeAiSettings({ maxToolRounds: 500 }).maxToolRounds, 50);
    assert.equal(normalizeAiSettings({ maxToolRounds: 'invalid' }).maxToolRounds, 20);
});

test('loading legacy settings migrates a persisted key into tab storage', () => {
    const local = new MemoryStorage();
    const session = new MemoryStorage();
    local.setItem(AI_SETTINGS_STORAGE_KEY, JSON.stringify({ provider: 'deepseek', apiKey: 'legacy-secret' }));
    assert.equal(loadAiSettings({ local, session }).apiKey, 'legacy-secret');
    assert.equal(session.getItem(AI_KEY_SESSION_STORAGE_KEY), 'legacy-secret');
    assert.equal('apiKey' in JSON.parse(local.getItem(AI_SETTINGS_STORAGE_KEY)), false);
});

test('provider URLs support DeepSeek, Gemini, and a custom OpenAI-compatible endpoint', () => {
    assert.equal(chatCompletionsUrl({ provider: 'deepseek' }), 'https://api.deepseek.com/chat/completions');
    assert.equal(chatCompletionsUrl({ provider: 'gemini' }), 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    assert.equal(chatCompletionsUrl({ provider: 'custom', baseUrl: 'http://localhost:11434/v1/' }), 'http://localhost:11434/v1/chat/completions');
    assert.throws(() => chatCompletionsUrl({ provider: 'custom', baseUrl: 'http://example.com/v1' }), /HTTPS/);
});

test('provider model URLs use official discovery endpoints and request tool-capable OpenRouter models', () => {
    assert.equal(modelsUrl({ provider: 'deepseek' }), 'https://api.deepseek.com/models');
    assert.equal(modelsUrl({ provider: 'gemini' }), 'https://generativelanguage.googleapis.com/v1beta/openai/models');
    assert.equal(
        modelsUrl({ provider: 'custom', baseUrl: 'http://localhost:11434/v1/chat/completions' }),
        'http://localhost:11434/v1/models',
    );
    const openRouter = new URL(modelsUrl({ provider: 'openrouter' }));
    assert.equal(openRouter.origin + openRouter.pathname, 'https://openrouter.ai/api/v1/models');
    assert.equal(openRouter.searchParams.get('output_modalities'), 'text');
    assert.equal(openRouter.searchParams.get('supported_parameters'), 'tools');
});

test('provider model discovery filters non-chat models and keeps tool-capable catalog entries', async () => {
    let captured;
    const fetchImpl = async (url, options) => {
        captured = { url, options };
        return new Response(JSON.stringify({ data: [
            { id: 'vendor/tool-model', name: 'Tool Model', supported_parameters: ['tools', 'temperature'] },
            { id: 'vendor/plain-model', name: 'Plain Model', supported_parameters: ['temperature'] },
            { id: 'vendor/image-model', name: 'Image Model', supported_parameters: ['tools'] },
        ] }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const models = await listProviderModels({ provider: 'openrouter', apiKey: 'or-key' }, { fetchImpl });

    assert.equal(captured.options.method, 'GET');
    assert.equal(captured.options.headers.Authorization, 'Bearer or-key');
    assert.deepEqual(models, [{ id: 'vendor/tool-model', label: 'Tool Model' }]);
});

test('Gemini model discovery accepts chat models from native and OpenAI-compatible response shapes', () => {
    assert.deepEqual(normalizeProviderModels('gemini', { models: [
        { name: 'models/gemini-3.7-flash', displayName: 'Gemini 3.7 Flash' },
        { name: 'models/gemini-embedding-001', displayName: 'Gemini Embedding' },
    ] }), [{ id: 'gemini-3.7-flash', label: 'Gemini 3.7 Flash' }]);
});

test('a new student gets the free built-in model, which needs no key', () => {
    const settings = loadAiSettings({ local: new MemoryStorage(), session: new MemoryStorage() });
    assert.equal(settings.provider, 'free');
    assert.equal(settings.apiKey, '');
    assert.equal(aiSettingsReady(settings), true);
    assert.equal(aiSettingsReady({ provider: 'deepseek', apiKey: '' }), false);
});

test('settings saved before the free model move to it unless the tab has a key', () => {
    const local = new MemoryStorage();
    local.setItem(AI_SETTINGS_STORAGE_KEY, JSON.stringify({ provider: 'deepseek', model: 'deepseek-v4-flash' }));
    assert.equal(loadAiSettings({ local, session: new MemoryStorage() }).provider, 'free');

    const withKey = new MemoryStorage();
    withKey.setItem(AI_KEY_SESSION_STORAGE_KEY, 'my-key');
    assert.equal(loadAiSettings({ local, session: withKey }).provider, 'deepseek');

    // A provider chosen after the free model existed stays chosen.
    const chosen = new MemoryStorage();
    saveAiSettings({ provider: 'openai', model: 'gpt-5.6-luna' }, { local: chosen, session: new MemoryStorage() });
    assert.equal(loadAiSettings({ local: chosen, session: new MemoryStorage() }).provider, 'openai');
});

test('provider adapter sends OpenAI-compatible tool calls without exposing configuration fields', async () => {
    let captured;
    const fetchImpl = async (url, options) => {
        captured = { url, options, body: JSON.parse(options.body) };
        return new Response(JSON.stringify({
            choices: [{ message: { role: 'assistant', content: 'ready' } }],
            usage: { total_tokens: 4 },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const result = await requestChatCompletion({
        provider: 'deepseek', model: 'deepseek-test', apiKey: 'ds-test', reasoning: 'fast',
    }, {
        messages: [{ role: 'user', content: 'hello' }],
        tools: [{ type: 'function', function: { name: 'inspect', description: 'Inspect', parameters: { type: 'object' } } }],
        fetchImpl,
    });

    assert.equal(captured.url, 'https://api.deepseek.com/chat/completions');
    assert.equal(captured.options.headers.Authorization, 'Bearer ds-test');
    assert.equal(captured.body.model, 'deepseek-test');
    assert.equal(captured.body.tool_choice, 'auto');
    assert.equal(captured.body.apiKey, undefined);
    assert.equal(result.message.content, 'ready');
    assert.equal(result.usage.totalTokens, 4);
});

test('token usage normalization covers chat, Responses, Gemini, and cache-specific fields', () => {
    assert.deepEqual(normalizeTokenUsage('deepseek', {
        prompt_tokens: 100, prompt_cache_hit_tokens: 70, completion_tokens: 20, total_tokens: 120,
    }), {
        provider: 'deepseek', inputTokens: 100, cachedInputTokens: 70, cacheWriteTokens: 0,
        outputTokens: 20, reasoningTokens: 0, totalTokens: 120, cost: null,
    });
    assert.equal(normalizeTokenUsage('openai', {
        input_tokens: 90, input_tokens_details: { cached_tokens: 64, cache_write_tokens: 8 },
        output_tokens: 15, output_tokens_details: { reasoning_tokens: 5 }, total_tokens: 105,
    }).cachedInputTokens, 64);
    assert.deepEqual(normalizeTokenUsage('gemini', {
        total_input_tokens: 80, total_cached_tokens: 50, total_output_tokens: 12,
        total_thought_tokens: 4, total_tokens: 96,
    }), {
        provider: 'gemini', inputTokens: 80, cachedInputTokens: 50, cacheWriteTokens: 0,
        outputTokens: 12, reasoningTokens: 4, totalTokens: 96, cost: null,
    });
});

test('OpenAI Responses transport continues by response ID and sends only incremental input', async () => {
    const requests = [];
    const fetchImpl = async (url, options) => {
        const body = JSON.parse(options.body);
        requests.push({ url, options, body });
        const index = requests.length;
        return new Response(JSON.stringify({
            id: `resp-${index}`,
            output: [{
                type: 'message', role: 'assistant',
                content: [{ type: 'output_text', text: index === 1 ? 'Hello.' : 'I remember.' }],
            }],
            usage: {
                input_tokens: index === 1 ? 20 : 6,
                input_tokens_details: { cached_tokens: index === 1 ? 0 : 4 },
                output_tokens: 3,
                total_tokens: index === 1 ? 23 : 9,
            },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const settings = { provider: 'openai', model: 'gpt-5.6-sol', apiKey: 'oa-key' };
    const firstMessages = [
        { role: 'system', content: 'Stable instructions.' },
        { role: 'user', content: 'Remember me.' },
    ];
    const first = await requestChatCompletion(settings, {
        messages: firstMessages, tools: [], sessionId: 'chat-cache-key', fetchImpl,
    });
    const secondMessages = [...firstMessages, first.message, { role: 'user', content: 'Do you remember?' }];
    const second = await requestChatCompletion(settings, {
        messages: secondMessages, tools: [], state: first.state, sessionId: 'chat-cache-key', fetchImpl,
    });

    assert.match(requests[0].url, /\/responses$/);
    assert.equal(requests[0].body.instructions, 'Stable instructions.');
    assert.equal(requests[0].body.prompt_cache_key, 'chat-cache-key');
    assert.equal(requests[0].body.input.length, 1);
    assert.equal(requests[1].body.previous_response_id, 'resp-1');
    assert.deepEqual(requests[1].body.input, [{ role: 'user', content: 'Do you remember?' }]);
    assert.equal(second.message.content, 'I remember.');
    assert.equal(second.usage.cachedInputTokens, 4);
});

test('expired native continuation replays preserved provider output without losing the turn', async () => {
    const requests = [];
    const fetchImpl = async (_url, options) => {
        const body = JSON.parse(options.body);
        requests.push(body);
        if (requests.length === 2) {
            return new Response(JSON.stringify({ error: { message: 'Response expired', code: 'not_found' } }), {
                status: 404, headers: { 'content-type': 'application/json' },
            });
        }
        const text = requests.length === 1 ? 'First reply.' : 'Recovered reply.';
        return new Response(JSON.stringify({
            id: `resp-${requests.length}`,
            output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
            usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const settings = { provider: 'openai', model: 'gpt-5.6-sol', apiKey: 'oa-key' };
    const firstMessages = [{ role: 'system', content: 'Stable.' }, { role: 'user', content: 'First turn.' }];
    const first = await requestChatCompletion(settings, { messages: firstMessages, fetchImpl });
    const secondMessages = [...firstMessages, first.message, { role: 'user', content: 'Second turn.' }];
    const second = await requestChatCompletion(settings, {
        messages: secondMessages, state: first.state, fetchImpl,
    });

    assert.equal(requests.length, 3);
    assert.equal(requests[1].previous_response_id, 'resp-1');
    assert.equal(requests[2].previous_response_id, undefined);
    assert.ok(requests[2].input.some(item => item.type === 'message'
        && item.content?.[0]?.text === 'First reply.'));
    assert.deepEqual(requests[2].input.at(-1), { role: 'user', content: 'Second turn.' });
    assert.equal(second.message.content, 'Recovered reply.');
});

test('Gemini Interactions transport continues tool calls by interaction ID', async () => {
    const requests = [];
    const fetchImpl = async (url, options) => {
        const body = JSON.parse(options.body);
        requests.push({ url, options, body });
        const first = requests.length === 1;
        return new Response(JSON.stringify(first ? {
            id: 'int-1', status: 'requires_action',
            steps: [{ type: 'function_call', id: 'call-1', name: 'inspect_circuit', arguments: {} }],
            usage: { total_input_tokens: 30, total_cached_tokens: 10, total_output_tokens: 4, total_tokens: 34 },
        } : {
            id: 'int-2', status: 'completed',
            steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Circuit inspected.' }] }],
            usage: { total_input_tokens: 8, total_cached_tokens: 6, total_output_tokens: 3, total_tokens: 11 },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const tools = [{ type: 'function', function: {
        name: 'inspect_circuit', description: 'Inspect', parameters: { type: 'object', properties: {} },
    } }];
    const settings = { provider: 'gemini', model: 'gemini-3.5-flash', apiKey: 'gem-key' };
    const firstMessages = [
        { role: 'system', content: 'Stable instructions.' },
        { role: 'user', content: 'Inspect it.' },
    ];
    const first = await requestChatCompletion(settings, { messages: firstMessages, tools, fetchImpl });
    const secondMessages = [
        ...firstMessages,
        first.message,
        { role: 'tool', tool_call_id: 'call-1', name: 'inspect_circuit', content: '{"valid":true}' },
    ];
    const second = await requestChatCompletion(settings, {
        messages: secondMessages, tools, state: first.state, fetchImpl,
    });

    assert.match(requests[0].url, /\/v1beta\/interactions$/);
    assert.equal(requests[0].options.headers['x-goog-api-key'], 'gem-key');
    assert.equal(requests[0].body.tools[0].name, 'inspect_circuit');
    assert.equal(requests[1].body.previous_interaction_id, 'int-1');
    assert.deepEqual(requests[1].body.input, [{
        type: 'function_result', call_id: 'call-1', name: 'inspect_circuit',
        result: [{ type: 'text', text: '{"valid":true}' }],
    }]);
    assert.equal(second.message.content, 'Circuit inspected.');
    assert.equal(second.usage.cachedInputTokens, 6);
});

test('OpenRouter stateless transport keeps full history and sets a sticky cache session', async () => {
    let captured;
    const fetchImpl = async (url, options) => {
        captured = { url, body: JSON.parse(options.body) };
        return new Response(JSON.stringify({
            choices: [{ message: { role: 'assistant', content: 'ok' } }],
            usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12,
                prompt_tokens_details: { cached_tokens: 7 } },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const messages = [
        { role: 'system', content: 'Stable.' },
        { role: 'user', content: 'First.' },
        { role: 'assistant', content: 'Reply.' },
        { role: 'user', content: 'Second.' },
    ];
    const result = await requestChatCompletion({
        provider: 'openrouter', model: 'google/gemini-2.5-flash', apiKey: 'or-key',
    }, { messages, sessionId: 'elera-session', fetchImpl });

    assert.deepEqual(captured.body.messages, messages);
    assert.equal(captured.body.session_id, 'elera-session');
    assert.equal(result.usage.cachedInputTokens, 7);
});

test('provider adapter returns useful API errors', async () => {
    const fetchImpl = async () => new Response(JSON.stringify({ error: { message: 'invalid key', code: 'bad_key' } }), {
        status: 401, headers: { 'content-type': 'application/json' },
    });
    await assert.rejects(
        requestChatCompletion({ provider: 'gemini', model: 'gemini-test', apiKey: 'bad' }, {
            messages: [{ role: 'user', content: 'hello' }], fetchImpl,
        }),
        error => error instanceof AiProviderError && error.status === 401 && error.message === 'invalid key',
    );
});

// A reply that calls tools, the way a provider returns it.
const toolReply = (...calls) => ({ message: { role: 'assistant', content: null, tool_calls: calls.map(([name, args], index) => ({
    id: `${name}-${index}`, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) },
})) } });
const textReply = content => ({ message: { role: 'assistant', content } });

// An agent whose model gives these replies in order.
function scriptedAgent(replies, { store = emptyStore(), settings = {}, approve = async () => true, ...options } = {}) {
    const requests = [], events = [], approvals = [];
    const agent = new EleraAiAgent({
        store,
        settings: { provider: 'free', actionMode: 'ask-before-apply', ...settings },
        request: async (_settings, request) => {
            requests.push(structuredClone({ messages: request.messages, tools: request.tools }));
            return replies.shift() || textReply('Done.');
        },
        approve: async approval => { approvals.push(approval); return approve(approval); },
        onEvent: event => events.push(event),
        ...options,
    });
    return { agent, store, requests, events, approvals };
}
const connected = (store, a, b) => {
    const ref = text => ({ type: 'component-pin', componentId: text.split('.')[0], pinId: text.split('.').slice(1).join('.') });
    return new ConnectivityResolver(store.project).areConnected(ref(a), ref(b));
};
const partOf = (store, definitionId) => store.project.components.find(component => component.definitionId === definitionId)?.id;
const LED_ON_9 = { add: [{ part: 'led', id: 'led1' }], wires: ['led1.A to uno.9'], reply: 'I added an LED on pin 9.' };

test('"add an LED on pin 9" takes one model call, one approval in plain words and one undo step', async () => {
    const { agent, store, requests, events, approvals } = scriptedAgent([toolReply(['change_circuit', LED_ON_9])]);
    const historyBefore = store.history.length;
    const result = await agent.run('Add an LED on pin 9');

    assert.equal(requests.length, 1);
    assert.match(result.text, /^I added an LED on pin 9\./);
    assert.equal(approvals.length, 1);
    assert.ok(approvals[0].preview.some(line => /LED/.test(line)) && approvals[0].preview.some(line => /pin 9/.test(line)));
    assert.equal(store.history.length, historyBefore + 1);
    assert.equal(validatePhysicalProject(store.project).errors.length, 0);
    const uno = partOf(store, 'arduino-uno'), resistor = partOf(store, 'resistor');
    assert.ok(resistor, 'the LED gets its resistor');
    assert.ok(['1', '2'].some(pin => connected(store, `${uno}.9`, `${resistor}.${pin}`)));
    assert.ok(events.some(event => event.type === 'tool-result' && event.status === 'done'));
});

test('a plan that cannot be made goes back to the model before the student is asked', async () => {
    const { agent, store, requests, events, approvals } = scriptedAgent([
        toolReply(['change_circuit', { ...LED_ON_9, wires: ['led1.A to uno.55'] }]),
        toolReply(['change_circuit', LED_ON_9]),
    ]);
    await agent.run('Add an LED on pin 9');

    assert.equal(requests.length, 2);
    const answer = requests[1].messages.find(message => message.role === 'tool').content;
    assert.match(answer, /55/);
    assert.match(answer, /A5/, 'the error lists the pins that exist');
    assert.equal(approvals.length, 1);
    assert.equal(events.filter(event => event.type === 'tool-retry').length, 1);
    assert.ok(!events.some(event => event.type === 'tool-result' && event.status === 'error'), 'the student sees no failed action');
    assert.ok(partOf(store, 'led'));
});

test('after three changes that cannot be made the model explains, with no tools left', async () => {
    const bad = pin => toolReply(['change_circuit', { ...LED_ON_9, wires: [`led1.A to uno.${pin}`] }]);
    const { agent, store, requests } = scriptedAgent([bad(55), bad(56), bad(57), textReply('The Uno has no pin 55. Try pin 9.')]);
    const result = await agent.run('Add an LED on pin 55');
    assert.equal(requests.length, 4);
    assert.deepEqual(requests[3].tools, []);
    assert.equal(result.text, 'The Uno has no pin 55. Try pin 9.');
    assert.equal(store.project.components.length, 0);
});

test('broken arguments and unknown tools are retried quietly', async () => {
    const { agent, events, store } = scriptedAgent([
        toolReply(['change_circuit', '{"add":[']), toolReply(['place_components', {}]), toolReply(['change_circuit', LED_ON_9]),
    ]);
    await agent.run('Add an LED on pin 9');
    assert.deepEqual(events.filter(event => event.type === 'tool-retry').map(event => event.result.code), ['INVALID_TOOL_ARGUMENTS', 'UNKNOWN_TOOL']);
    assert.ok(partOf(store, 'led'));
});

test('a request for a circuit and its code goes on until both are done', async () => {
    const sketch = 'void setup() { pinMode(9, OUTPUT); }\nvoid loop() {}';
    const { agent, store, requests } = scriptedAgent([
        toolReply(['change_circuit', LED_ON_9]),
        toolReply(['write_sketch', { code: sketch, summary: 'It blinks the LED.' }]),
    ]);
    const result = await agent.run('Add an LED on pin 9 and write code to blink it');
    assert.equal(requests.length, 2);
    assert.equal(store.project.properties.sketch, `${sketch}\n`);
    assert.match(result.text, /LED on pin 9[\s\S]*It blinks the LED/);
});

test('one approval covers a request, a new request asks again, and clearing always asks', async () => {
    const { agent, store, approvals } = scriptedAgent([
        toolReply(['change_circuit', LED_ON_9], ['change_circuit', { wires: ['led1.A to uno.10'], reply: 'Moved.' }], ['clear_circuit', {}]),
        toolReply(['change_circuit', LED_ON_9]),
    ]);
    await agent.run('Build an LED circuit, then empty it');
    assert.deepEqual(approvals.map(approval => approval.name), ['change_circuit', 'clear_circuit']);
    assert.equal(store.project.components.length, 0);

    approvals.length = 0;
    await agent.run('Add an LED on pin 9');
    assert.equal(approvals.length, 1);
});

test('a rejection stops the whole request, so the model cannot make the change another way', async () => {
    const { agent, store, requests, events, approvals } = scriptedAgent([
        toolReply(['clear_circuit', {}], ['change_circuit', LED_ON_9]),
    ], { approve: async ({ name }) => name !== 'clear_circuit' });
    const result = await agent.run('Start over');
    assert.equal(result.stopped, true);
    assert.equal(result.text, REJECTED_REQUEST_TEXT);
    assert.equal(requests.length, 1, 'the model is not asked again');
    assert.equal(approvals.length, 1);
    assert.equal(store.project.components.length, 0);
    assert.ok(!events.some(event => event.type === 'tool-call' && event.name === 'change_circuit'));
    assert.ok(agent.history.every(message => message.role !== 'tool'));
});

test('suggest-only mode describes the change and leaves the circuit alone', async () => {
    const { agent, store, requests, approvals } = scriptedAgent([toolReply(['change_circuit', LED_ON_9])], { settings: { actionMode: 'suggest-only' } });
    const result = await agent.run('Suggest an LED circuit');
    assert.equal(store.project.components.length, 0);
    assert.equal(approvals.length, 0);
    assert.equal(requests.length, 1);
    assert.match(result.text, /pin 9[\s\S]*Nothing was changed/);
});

test('the prompt carries the whole parts library, so the model never has to look a part up', () => {
    const prompt = buildEleraSystemPrompt(emptyStore(), { apiKey: 'key' });
    const context = buildEleraProjectContext(emptyStore(), { apiKey: 'key' });
    for (const id of ['arduino-uno', 'led', 'servo', 'buzzer']) assert.match(prompt, new RegExp(`\\b${id}\\b`));
    assert.ok(prompt.length < 6500, `free models allow few tokens a minute, and the prompt is ${prompt.length} characters`);
    assert.doesNotMatch(prompt, /Current Elera project context/);
    assert.match(context, /Current Elera project context[\s\S]*Parts: none/);
});

test('tool-round limit reserves one final provider request with tools disabled', async () => {
    const { agent, requests } = scriptedAgent([
        toolReply(['read_sketch', {}]), toolReply(['read_sketch', { again: true }]), textReply('I read the code, but wiring remains.'),
    ], { maxToolRounds: 2 });
    const result = await agent.run('Build a circuit');
    assert.equal(requests.length, 3);
    assert.ok(requests[1].tools.length > 0);
    assert.deepEqual(requests[2].tools, []);
    assert.match(requests[2].messages.at(-1).content, /limit of 2 tool rounds/);
    assert.equal(result.text, 'I read the code, but wiring remains.');
    assert.equal(result.toolRounds, 2);
    assert.equal(result.limitReached, true);
});

test('agent preserves canonical multi-turn chat context and survives provider changes', async () => {
    const store = emptyStore();
    const requests = [];
    const request = async (settings, options) => {
        requests.push({ provider: settings.provider, messages: structuredClone(options.messages) });
        return { message: { role: 'assistant', content: settings.provider === 'deepseek'
            ? 'I will remember the LED.'
            : 'Yes, you previously asked about the LED.' } };
    };
    const agent = new EleraAiAgent({
        store,
        settings: { provider: 'deepseek', model: 'test', apiKey: 'key' },
        request,
    });

    await agent.run('Remember that the LED is active-high.');
    agent.updateSettings({ provider: 'openrouter', model: 'test-2', apiKey: 'key' });
    await agent.run('What did I say about the LED?');

    const secondTurn = requests[1].messages.map(message => message.content).join('\n');
    assert.match(secondTurn, /Remember that the LED is active-high/);
    assert.match(secondTurn, /I will remember the LED/);
    assert.match(secondTurn, /What did I say about the LED/);
    assert.equal(agent.history.at(-1).content, 'Yes, you previously asked about the LED.');
});

test('agent compacts older canonical turns into lightweight conversation memory', async () => {
    const store = emptyStore();
    const request = async (_settings, options) => {
        const latestUser = [...options.messages].reverse()
            .find(message => message.role === 'user' && !String(message.content).startsWith('Current Elera project context'));
        return { message: { role: 'assistant', content: `Acknowledged: ${latestUser.content}` } };
    };
    const agent = new EleraAiAgent({
        store,
        settings: { provider: 'custom', model: 'test', apiKey: 'key', baseUrl: 'http://localhost:11434/v1' },
        request,
    });

    for (let index = 0; index < 20; index++) await agent.run(`Conversation fact ${index}`);

    assert.match(agent.summary, /Conversation fact 0/);
    assert.ok(agent.history.filter(message => message.role === 'user' && !message.eleraContext).length <= 8);
    assert.match(agent.history.at(-1).content, /Conversation fact 19/);
});

test('agent sends the project context as plain message content, without its internal mark', async () => {
    const store = emptyStore();
    const sent = [];
    const request = async (_settings, options) => {
        sent.push(options.messages);
        return { message: { role: 'assistant', content: 'Done.' } };
    };
    const agent = new EleraAiAgent({ store, settings: { provider: 'free' }, request });
    await agent.run('Add an LED');
    await agent.run('Now a button');

    for (const messages of sent) {
        assert.ok(messages.every(message => !('eleraContext' in message)), 'providers never see eleraContext');
        assert.ok(messages.some(message => message.role === 'user' && /^Current Elera project context/.test(message.content)));
    }
    // The mark stays in the agent's own history, where compaction relies on it.
    assert.ok(agent.history.some(message => message.eleraContext));
});

test('agent aggregates provider usage from tool-only and final response rounds', async () => {
    const store = emptyStore();
    const events = [];
    let round = 0;
    const request = async () => {
        round++;
        return round === 1 ? {
            message: { role: 'assistant', content: null, tool_calls: [{
                id: 'inspect-1', type: 'function',
                function: { name: 'read_sketch', arguments: '{}' },
            }] },
            usage: {
                inputTokens: 100, cachedInputTokens: 60, cacheWriteTokens: 0,
                outputTokens: 10, reasoningTokens: 0, totalTokens: 110, cost: null,
            },
        } : {
            message: { role: 'assistant', content: 'Done.' },
            usage: {
                inputTokens: 40, cachedInputTokens: 30, cacheWriteTokens: 0,
                outputTokens: 5, reasoningTokens: 0, totalTokens: 45, cost: null,
            },
        };
    };
    const agent = new EleraAiAgent({
        store,
        settings: { provider: 'deepseek', model: 'test', apiKey: 'key' },
        request,
        onEvent: event => events.push(event),
    });

    const result = await agent.run('Inspect the circuit');
    assert.equal(events.filter(event => event.type === 'usage').length, 2);
    assert.equal(result.usage.requests, 2);
    assert.equal(result.usage.inputTokens, 140);
    assert.equal(result.usage.cachedInputTokens, 90);
    assert.equal(result.usage.outputTokens, 15);
});

test('a code request sends a short pin map, the sketch and only the code tools', async () => {
    const { getLesson } = await import('../src/lessons/catalog.js');
    const store = emptyStore();
    store.importProject(getLesson('traffic-light').build());
    const sent = [];
    const request = async (_settings, options) => {
        sent.push(options);
        return { message: { role: 'assistant', content: 'It cycles red, yellow and green.' } };
    };
    const agent = new EleraAiAgent({ store, settings: { provider: 'free' }, request });
    await agent.run('Explain my code');
    await agent.run('Build a buzzer on pin 8');

    const [code, circuit] = sent;
    const names = options => options.tools.map(tool => tool.function.name);
    assert.ok(names(code).includes('write_sketch'));
    assert.ok(!names(code).includes('change_circuit'), 'a code request gets no circuit-building tools');
    assert.ok(names(circuit).includes('change_circuit'));
    const context = code.messages.find(message => /^Current Elera project context/.test(message.content)).content;
    assert.match(context, /uno = Arduino Uno/);
    assert.match(context, /Sketch in the Code tab now/);
    assert.doesNotMatch(context, /bindings|surfaceId/, 'no raw placement JSON');
    assert.equal(circuit.messages.filter(message => /^Current Elera project context/.test(message.content)).length, 1, 'only the newest snapshot is sent');
});

test('write_sketch puts the code in the project and keeps the Undo copy out of the model reply', async () => {
    const store = emptyStore();
    let round = 0;
    const sent = [];
    const request = async (_settings, options) => {
        sent.push(options.messages);
        round++;
        return round === 1
            ? { message: { role: 'assistant', content: null, tool_calls: [{ id: 'w1', type: 'function', function: { name: 'write_sketch', arguments: JSON.stringify({ code: 'void setup() {}\nvoid loop() {}', summary: 'Empty sketch.' }) } }] } }
            : { message: { role: 'assistant', content: 'Done.' } };
    };
    const events = [];
    const agent = new EleraAiAgent({ store, settings: { provider: 'free', actionMode: 'ask-before-apply' }, request, onEvent: event => events.push(event) });
    await agent.run('Write the code', { intent: 'code' });
    assert.equal(store.project.properties.sketch, 'void setup() {}\nvoid loop() {}\n');
    assert.equal(events.find(event => event.type === 'tool-result').result.ui.summary, 'Empty sketch.');
    const toolMessage = sent[1]?.find(message => message.role === 'tool');
    assert.equal(toolMessage, undefined, 'the written code closes the request without another model call');
    assert.ok(!events.some(event => event.type === 'tool-call' && event.status === 'pending'), 'no approval needed: the chat offers Undo');
});
