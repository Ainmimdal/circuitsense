// The free built-in AI model: the browser sends no key, and the site's Worker relays the
// request to Gemini (then Groq) with its own secret keys, limits each visitor and falls back between models.
import test from 'node:test';
import assert from 'node:assert/strict';

import worker, { FREE_AI_MODELS, GEMINI_MODELS, GROQ_MODELS, handleAiRequest } from '../worker/index.js';

const SITE = 'https://elera.example';
const toolAnswer = () => Response.json({
    choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'place_parts', arguments: '{}' } }] } }],
});

// A stand-in for Groq that records what it was sent.
function fakeGroq(answer = toolAnswer) {
    const calls = [];
    const fetchImpl = async (url, options) => {
        const body = JSON.parse(options.body);
        calls.push({ url, authorization: options.headers.Authorization, body });
        return answer(body);
    };
    return { calls, fetchImpl };
}

const ask = (body, { origin = SITE, ip = '1.2.3.4' } = {}) => new Request(`${SITE}/api/ai/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, 'cf-connecting-ip': ip },
    body: JSON.stringify(body),
});
const messages = [{ role: 'user', content: 'build an LED on pin 9' }];

test('the assistant reaches the free model with no key, and the key stays in the Worker', async () => {
    process.env.VITE_FREE_AI_URL = `${SITE}/api/ai`;
    const { loadAiSettings } = await import('../src/ai/config.js');
    const { requestChatCompletion } = await import('../src/ai/providers.js');
    const settings = loadAiSettings({ local: null, session: null });
    assert.equal(settings.provider, 'free');

    const groq = fakeGroq();
    const env = { GROQ_API_KEY: 'worker-secret' };
    const browserFetch = async (url, options) => {
        assert.equal(options.headers.Authorization, undefined, 'the browser sends no key');
        return handleAiRequest(new Request(url, { ...options, headers: { ...options.headers, Origin: SITE } }), env, groq.fetchImpl);
    };
    const tools = [{ type: 'function', function: { name: 'place_parts', description: 'Place parts', parameters: { type: 'object' } } }];
    const result = await requestChatCompletion(settings, { messages, tools, fetchImpl: browserFetch });

    assert.equal(result.message.tool_calls[0].function.name, 'place_parts');
    assert.equal(groq.calls[0].url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(groq.calls[0].authorization, 'Bearer worker-secret');
    assert.equal(groq.calls[0].body.model, GROQ_MODELS[0]);
    assert.equal(groq.calls[0].body.tools[0].function.name, 'place_parts');
});

test('the relay refuses other sites, keeps to its own models and limits each visitor', async () => {
    const groq = fakeGroq();
    const env = { GROQ_API_KEY: 'k', AI_REQUESTS_PER_MINUTE: '2' };
    assert.equal((await handleAiRequest(ask({ messages }, { origin: 'https://someone-else.example', ip: '9.9.9.1' }), env, groq.fetchImpl)).status, 403);

    assert.equal((await handleAiRequest(ask({ messages, model: 'expensive/model', max_tokens: 999999 }, { ip: '9.9.9.2' }), env, groq.fetchImpl)).status, 200);
    assert.equal(groq.calls.at(-1).body.model, GROQ_MODELS[0]);
    assert.equal(groq.calls.at(-1).body.max_tokens, 8192);
    assert.equal((await handleAiRequest(ask({ messages }, { ip: '9.9.9.2' }), env, groq.fetchImpl)).status, 200);
    const limited = await handleAiRequest(ask({ messages }, { ip: '9.9.9.2' }), env, groq.fetchImpl);
    assert.equal(limited.status, 429);
    assert.match((await limited.json()).error.message, /Wait a minute/);
    // Another visitor is not affected.
    assert.equal((await handleAiRequest(ask({ messages }, { ip: '9.9.9.3' }), env, groq.fetchImpl)).status, 200);
});

test('the Cloudflare rate-limit binding decides when it is present', async () => {
    const env = { GROQ_API_KEY: 'k', AI_RATE_LIMIT: { limit: async ({ key }) => ({ success: key !== '6.6.6.6' }) } };
    const groq = fakeGroq();
    assert.equal((await handleAiRequest(ask({ messages }, { ip: '6.6.6.6' }), env, groq.fetchImpl)).status, 429);
    assert.equal(groq.calls.length, 0);
});

test('when Groq rate-limits one model, the next model answers', async () => {
    const groq = fakeGroq(body => body.model === GROQ_MODELS[0]
        ? Response.json({ error: { message: 'rate limited' } }, { status: 429 })
        : toolAnswer());
    const response = await handleAiRequest(ask({ messages }, { ip: '5.5.5.5' }), { GROQ_API_KEY: 'limited' }, groq.fetchImpl);
    assert.equal(response.status, 200);
    assert.deepEqual(groq.calls.map(call => call.body.model), GROQ_MODELS.slice(0, 2));
});

test('Gemini Flash-Lite is the default, and each message reaches Groq with only the fields Groq accepts', async () => {
    assert.equal(FREE_AI_MODELS[0], 'gemini-3.5-flash-lite');
    const { AI_PROVIDERS, DEFAULT_AI_SETTINGS } = await import('../src/ai/config.js');
    assert.deepEqual(AI_PROVIDERS.free.models, FREE_AI_MODELS);
    assert.equal(DEFAULT_AI_SETTINGS.model, 'gemini-3.5-flash-lite');

    const groq = fakeGroq();
    const sent = [
        { role: 'system', content: 'You are Elera.' },
        { role: 'user', content: 'Current Elera project context: {}', eleraContext: true },
        { role: 'assistant', content: null, reasoning: 'thinking', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'place_parts', arguments: '{}' }, extra_content: { google: { thought_signature: 'sig' } } }] },
        { role: 'tool', tool_call_id: 'c1', name: 'place_parts', content: '{}' },
    ];
    const response = await handleAiRequest(ask({ messages: sent, model: 'qwen/qwen3.8-27b', reasoning_effort: 'medium' }, { ip: '3.3.3.3' }), { GROQ_API_KEY: 'k' }, groq.fetchImpl);
    assert.equal(response.status, 200);
    const body = groq.calls[0].body;
    assert.equal(body.model, 'qwen/qwen3.8-27b');
    assert.deepEqual(body.messages[1], { role: 'user', content: 'Current Elera project context: {}' });
    assert.equal('reasoning' in body.messages[2], false);
    assert.deepEqual(body.messages[2].tool_calls[0], { id: 'c1', type: 'function', function: { name: 'place_parts', arguments: '{}' } }, 'Gemini signatures never reach Groq');
    assert.deepEqual(body.messages[3], { role: 'tool', tool_call_id: 'c1', name: 'place_parts', content: '{}' });
    assert.equal(body.reasoning_format, 'hidden');
    assert.equal(body.reasoning_effort, undefined, 'gpt-oss reasoning levels are not sent to Qwen');
});

test('with a Gemini key, Gemini answers first with its own key and a schema it accepts', async () => {
    const provider = fakeGroq();
    const tools = [{ type: 'function', function: { name: 'place_parts', description: 'Place', parameters: { type: 'object', properties: { ids: { type: 'array', uniqueItems: true, items: { type: 'string' } } }, additionalProperties: false } } }];
    const sent = [
        { role: 'user', content: 'build' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'place_parts', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'c1', content: '{}' },
    ];
    const response = await handleAiRequest(ask({ messages: sent, tools, temperature: 0.1 }, { ip: '2.2.2.1' }), { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'k' }, provider.fetchImpl);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('X-Elera-Model'), 'gemini-3.5-flash-lite');
    const call = provider.calls[0];
    assert.equal(call.url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    assert.equal(call.authorization, 'Bearer g');
    assert.equal(call.body.model, 'gemini-3.5-flash-lite');
    assert.equal(call.body.temperature, undefined, 'Gemini 3 keeps its default temperature');
    assert.equal(call.body.reasoning_effort, 'low');
    assert.deepEqual(call.body.tools[0].function.parameters, { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } } });
    assert.equal(call.body.messages[1].tool_calls[0].extra_content.google.thought_signature, 'skip_thought_signature_validator');
});

test('when every Gemini model is busy, Groq answers', async () => {
    const provider = fakeGroq(body => GEMINI_MODELS.includes(body.model)
        ? Response.json({ error: { message: 'quota' } }, { status: 429 })
        : toolAnswer());
    const response = await handleAiRequest(ask({ messages }, { ip: '2.2.2.2' }), { GEMINI_API_KEY: 'busy', GROQ_API_KEY: 'k' }, provider.fetchImpl);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('X-Elera-Model'), GROQ_MODELS[0]);
    assert.deepEqual(provider.calls.map(call => call.body.model), [...GEMINI_MODELS, GROQ_MODELS[0]]);
});

test('a request too large for one Groq model tries the next one', async () => {
    const provider = fakeGroq(body => body.model === GROQ_MODELS[0]
        ? Response.json({ error: { message: 'Request too large' } }, { status: 413 })
        : toolAnswer());
    const response = await handleAiRequest(ask({ messages }, { ip: '2.2.2.3' }), { GROQ_API_KEY: 'k' }, provider.fetchImpl);
    assert.equal(response.status, 200);
    assert.deepEqual(provider.calls.map(call => call.body.model), GROQ_MODELS.slice(0, 2));
});

test('a model that said it is busy is asked last for a while', async () => {
    const provider = fakeGroq(body => body.model === GEMINI_MODELS[0]
        ? Response.json({ error: { message: 'quota' } }, { status: 429 })
        : toolAnswer());
    const env = { GEMINI_API_KEY: 'cooling', GROQ_API_KEY: 'k' };
    for (const ip of ['2.2.3.1', '2.2.3.2']) {
        assert.equal((await handleAiRequest(ask({ messages }, { ip }), env, provider.fetchImpl)).status, 200);
    }
    assert.deepEqual(provider.calls.map(call => call.body.model), [GEMINI_MODELS[0], GEMINI_MODELS[1], GEMINI_MODELS[1]]);
});

test('a slow model does not hold the student up: the next one is asked too and the first good answer wins', async () => {
    let slowWasStopped = false;
    const asked = [];
    const fetchImpl = (url, options) => {
        const { model } = JSON.parse(options.body);
        asked.push(model);
        if (model !== GEMINI_MODELS[0]) return Promise.resolve(toolAnswer());
        return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => {
            slowWasStopped = true;
            reject(options.signal.reason);
        }));
    };
    const response = await handleAiRequest(ask({ messages }, { ip: '2.2.4.1' }), { GEMINI_API_KEY: 'slow', AI_HEDGE_MS: '20' }, fetchImpl);
    assert.equal(response.headers.get('X-Elera-Model'), GEMINI_MODELS[1]);
    assert.deepEqual(asked, GEMINI_MODELS.slice(0, 2));
    assert.equal(slowWasStopped, true);
});

test('a failure from the second model does not beat a slow but good first model', async () => {
    const fetchImpl = async (url, options) => {
        if (JSON.parse(options.body).model !== GROQ_MODELS[0]) return Response.json({ error: { message: 'bad tool call' } }, { status: 400 });
        await new Promise(resolve => setTimeout(resolve, 60));
        return toolAnswer();
    };
    const response = await handleAiRequest(ask({ messages }, { ip: '2.2.4.2' }), { GROQ_API_KEY: 'slow-good', AI_HEDGE_MS: '10' }, fetchImpl);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('X-Elera-Model'), GROQ_MODELS[0]);
});

test('without any provider secret the relay says the free model is not set up', async () => {
    const response = await handleAiRequest(ask({ messages }, { ip: '4.4.4.4' }), {}, fakeGroq().fetchImpl);
    assert.equal(response.status, 503);
    assert.match((await response.json()).error.message, /own API key/);
});

test('everything outside /api/ai is the static site', async () => {
    const served = [];
    const env = { ASSETS: { fetch: async request => { served.push(new URL(request.url).pathname); return new Response('site'); } } };
    assert.equal(await (await worker.fetch(new Request(`${SITE}/lessons`), env)).text(), 'site');
    assert.deepEqual(served, ['/lessons']);
    assert.equal((await worker.fetch(new Request(`${SITE}/api/ai/models`), env)).status, 200);
});
