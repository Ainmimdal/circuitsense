// Cloudflare Worker for Elera. It serves the static site from ./dist and relays the AI
// assistant's free built-in model, so students need no key and the provider keys never reach
// the browser. Gemini (the GEMINI_API_KEY secret) answers first; Groq (GROQ_API_KEY) takes over
// when every Gemini model is busy or Gemini is not set up. See docs/FREE_AI_MODEL.md.

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
// Cheapest first. Each Gemini model has its own free quota, so trying the next one on a rate limit
// adds capacity when several students ask at once. Keep in step with the free entry in src/ai/config.js.
export const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'];
export const GROQ_MODELS = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];
export const FREE_AI_MODELS = [...GEMINI_MODELS, ...GROQ_MODELS];
// Gemini 3 expects a thought signature on earlier tool calls. Calls that came from Groq have none;
// Google documents this value for that case.
const SKIP_SIGNATURE = 'skip_thought_signature_validator';
// Groq rejects any other property on a message (for example "messages[1]: property 'eleraContext' is unsupported").
const MESSAGE_FIELDS = ['role', 'content', 'name', 'tool_calls', 'tool_call_id'];
const MAX_BODY_BYTES = 768 * 1024;
const MAX_OUTPUT_TOKENS = 8192;
const TIMEOUT_MS = 30_000;
// Free models sometimes sit in a queue for a long time. After this wait the next model is asked too,
// and the first good answer wins.
const HEDGE_AFTER_MS = 2_500;
// A model that said "too many requests" is asked last for this long, so the next request does not wait on it.
const BUSY_MS = 30_000;
const busyUntil = new Map();
// Used only where the AI_RATE_LIMIT binding is missing (local tests): per isolate, per minute.
const FALLBACK_REQUESTS_PER_MINUTE = 60;
const recentByAddress = new Map();

function json(status, body, headers = {}) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
    });
}

const fail = (status, message, code) => json(status, { error: { message, ...(code ? { code } : {}) } });

async function rateLimited(request, env) {
    const address = request.headers.get('cf-connecting-ip') || 'unknown';
    if (env.AI_RATE_LIMIT?.limit) {
        const { success } = await env.AI_RATE_LIMIT.limit({ key: address });
        return !success;
    }
    const now = Date.now();
    const recent = (recentByAddress.get(address) || []).filter(time => now - time < 60_000);
    recent.push(now);
    recentByAddress.set(address, recent);
    if (recentByAddress.size > 5000) recentByAddress.clear();
    return recent.length > (Number(env.AI_REQUESTS_PER_MINUTE) || FALLBACK_REQUESTS_PER_MINUTE);
}

const isGemini = model => GEMINI_MODELS.includes(model);

function toolCallFor(call, gemini) {
    const clean = { id: call?.id, type: call?.type || 'function', function: call?.function };
    if (!gemini) return clean;
    const signature = call?.extra_content?.google?.thought_signature || SKIP_SIGNATURE;
    return { ...clean, extra_content: { google: { thought_signature: signature } } };
}

function providerMessage(message, gemini) {
    const clean = {};
    for (const field of MESSAGE_FIELDS) {
        if (message?.[field] !== undefined) clean[field] = message[field];
    }
    if (Array.isArray(clean.tool_calls)) clean.tool_calls = clean.tool_calls.map(call => toolCallFor(call, gemini));
    return clean;
}

// Gemini reads a subset of JSON Schema in tool parameters; these keywords add nothing it needs.
function geminiSchema(value) {
    if (Array.isArray(value)) return value.map(geminiSchema);
    if (!value || typeof value !== 'object') return value;
    const out = {};
    for (const [key, inner] of Object.entries(value)) {
        if (['additionalProperties', 'uniqueItems', '$schema'].includes(key)) continue;
        out[key] = geminiSchema(inner);
    }
    return out;
}

// Only these chat-completion fields reach the provider, and the model must be one of FREE_AI_MODELS.
function providerBody(request, model, { withReasoning = true } = {}) {
    const gemini = isGemini(model);
    const body = { model, messages: request.messages.map(message => providerMessage(message, gemini)), stream: false };
    if (Array.isArray(request.tools) && request.tools.length) {
        body.tools = gemini
            ? request.tools.map(entry => ({ ...entry, function: { ...entry.function, parameters: geminiSchema(entry.function?.parameters) } }))
            : request.tools;
        body.tool_choice = ['none', 'required'].includes(request.tool_choice) ? request.tool_choice : 'auto';
    }
    const temperature = Number(request.temperature);
    // Google advises leaving Gemini 3 at its default temperature: lower values can make it loop.
    if (Number.isFinite(temperature) && !/^gemini-3/.test(model)) body.temperature = Math.min(1, Math.max(0, temperature));
    const maxTokens = Number(request.max_tokens);
    body.max_tokens = Number.isFinite(maxTokens) && maxTokens > 0 ? Math.min(MAX_OUTPUT_TOKENS, Math.round(maxTokens)) : 4096;
    if (gemini && withReasoning) {
        // Flash-Lite thinks very little by default, which can end a multi-step build early.
        body.reasoning_effort = 'low';
    }
    if (/gpt-oss/.test(model) && ['low', 'medium', 'high'].includes(request.reasoning_effort)) {
        body.reasoning_effort = request.reasoning_effort;
    }
    // Qwen thinks before it answers; keep that out of the reply the student reads.
    if (/qwen/.test(model)) body.reasoning_format = 'hidden';
    return body;
}

const busyKey = (model, env) => `${isGemini(model) ? env.GEMINI_API_KEY : env.GROQ_API_KEY}:${model}`;

function markBusy(model, env, response) {
    const seconds = Number(response.headers.get('retry-after'));
    busyUntil.set(busyKey(model, env), Date.now() + (seconds > 0 ? Math.min(seconds * 1000, 10 * BUSY_MS) : BUSY_MS));
}

function modelOrder(request, env) {
    const available = [
        ...(env.GEMINI_API_KEY ? GEMINI_MODELS : []),
        ...(env.GROQ_API_KEY ? GROQ_MODELS : []),
    ];
    const requested = available.includes(request.model) ? request.model : available[0];
    const order = [requested, ...available.filter(model => model !== requested)];
    const isBusy = model => (busyUntil.get(busyKey(model, env)) || 0) > Date.now();
    return [...order.filter(model => !isBusy(model)), ...order.filter(isBusy)];
}

async function callProvider(model, body, env, fetchImpl, signal) {
    const gemini = isGemini(model);
    return fetchImpl(`${gemini ? env.GEMINI_BASE_URL || GEMINI_BASE_URL : env.GROQ_BASE_URL || GROQ_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${gemini ? env.GEMINI_API_KEY : env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
}

/** Ask one model. `done` is an answer for the browser, `failed` means another model may still answer. */
async function askModel(model, request, env, fetchImpl, signal) {
    let response;
    try {
        response = await callProvider(model, providerBody(request, model), env, fetchImpl, signal);
        // An older Gemini model may not take reasoning_effort; ask once more without it.
        if (response.status === 400 && isGemini(model)) {
            response = await callProvider(model, providerBody(request, model, { withReasoning: false }), env, fetchImpl, signal);
        }
        if (response.status === 429) markBusy(model, env, response);
        // Any failure (a rate limit, a request too large for one model, a malformed tool call, an outage)
        // is this model's own: the next one may still answer.
        if (!response.ok) return { failed: response };
        // Read it here, so a model that starts to answer and then stalls does not win.
        const body = await response.text();
        return { done: new Response(body, {
            status: response.status,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Elera-Model': model },
        }) };
    } catch (error) {
        return { failed: fail(504, error?.name === 'TimeoutError' ? 'The free AI model took too long. Try again.' : 'Could not reach the free AI model. Try again.') };
    }
}

async function relay(request, env, fetchImpl) {
    const waiting = modelOrder(request, env);
    const running = new Map();
    const stop = new AbortController();
    const hedgeAfter = Number(env.AI_HEDGE_MS) || HEDGE_AFTER_MS;
    let last = null;
    const askNext = () => {
        const model = waiting.shift();
        running.set(model, askModel(model, request, env, fetchImpl, stop.signal).then(result => ({ model, ...result })));
    };
    askNext();
    while (running.size) {
        let timer;
        const slow = new Promise(resolve => { timer = waiting.length ? setTimeout(resolve, hedgeAfter, { slow: true }) : null; });
        const result = await Promise.race([...running.values(), slow]);
        clearTimeout(timer);
        if (result.done) {
            running.clear();
            stop.abort();
            return result.done;
        }
        if (!result.slow) {
            running.delete(result.model);
            last = result.failed;
        }
        // One model failed or is slow: bring in the next one.
        if (waiting.length) askNext();
    }
    if ([413, 429].includes(last?.status)) {
        return fail(429, 'The free AI model has reached its limit for now. Wait a minute, or add your own API key in AI settings.', 'rate_limit');
    }
    return last?.status === 504 ? last : fail(502, 'The free AI model is not available right now. Try again soon, or add your own API key in AI settings.');
}

export async function handleAiRequest(request, env = {}, fetchImpl = globalThis.fetch) {
    const { pathname } = new URL(request.url);
    if (request.method === 'GET' && pathname === '/api/ai/models') {
        return json(200, { object: 'list', data: FREE_AI_MODELS.map(id => ({ id, object: 'model', owned_by: 'elera-free' })) });
    }
    if (request.method !== 'POST' || pathname !== '/api/ai/chat/completions') return fail(404, 'Not found.');
    // Same-origin only: another site cannot spend the project's quota from its visitors' browsers.
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin) return fail(403, 'Only the Elera site can use the free AI model.');
    if (!env.GEMINI_API_KEY && !env.GROQ_API_KEY) return fail(503, 'The free AI model is not set up on this site yet. Add your own API key in AI settings.', 'free_model_unavailable');
    if (await rateLimited(request, env)) {
        return fail(429, 'You are sending requests to the free AI model too quickly. Wait a minute and try again.', 'rate_limit');
    }
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return fail(413, 'The request is too large for the free AI model.');
    let body;
    try {
        body = JSON.parse(text);
    } catch {
        return fail(400, 'Send a chat-completion request as JSON.');
    }
    if (!Array.isArray(body?.messages) || !body.messages.length) return fail(400, 'Send a chat-completion request with messages.');
    return relay(body, env, fetchImpl);
}

export default {
    async fetch(request, env) {
        if (new URL(request.url).pathname.startsWith('/api/ai/')) {
            try {
                return await handleAiRequest(request, env);
            } catch (error) {
                console.error(error);
                return fail(500, 'The free AI model hit a problem. Try again.');
            }
        }
        return env.ASSETS.fetch(request);
    },
};
