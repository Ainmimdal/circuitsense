// Cloudflare Worker for Elera. It serves the static site from ./dist and relays the AI
// assistant's free built-in model to Groq, so students need no key and the Groq key
// (the GROQ_API_KEY secret) never reaches the browser. See docs/FREE_AI_MODEL.md.

const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
// The first model is the default; the next ones are tried in order when Groq rate-limits the one before.
export const FREE_AI_MODELS = ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'];
// Groq rejects any other property on a message (for example "messages[1]: property 'eleraContext' is unsupported").
const MESSAGE_FIELDS = ['role', 'content', 'name', 'tool_calls', 'tool_call_id'];
const MAX_BODY_BYTES = 768 * 1024;
const MAX_OUTPUT_TOKENS = 4096;
const TIMEOUT_MS = 90_000;
// Used only where the AI_RATE_LIMIT binding is missing (local tests): per isolate, per minute.
const FALLBACK_REQUESTS_PER_MINUTE = 30;
const recentByAddress = new Map();

function json(status, body) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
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

function groqMessage(message) {
    const clean = {};
    for (const field of MESSAGE_FIELDS) {
        if (message?.[field] !== undefined) clean[field] = message[field];
    }
    return clean;
}

// Only these chat-completion fields reach Groq, and the model must be one of FREE_AI_MODELS.
function groqBody(request, model) {
    const body = { model, messages: request.messages.map(groqMessage), stream: false };
    if (Array.isArray(request.tools) && request.tools.length) {
        body.tools = request.tools;
        body.tool_choice = ['none', 'required'].includes(request.tool_choice) ? request.tool_choice : 'auto';
    }
    const temperature = Number(request.temperature);
    if (Number.isFinite(temperature)) body.temperature = Math.min(1, Math.max(0, temperature));
    const maxTokens = Number(request.max_tokens);
    body.max_tokens = Number.isFinite(maxTokens) && maxTokens > 0 ? Math.min(MAX_OUTPUT_TOKENS, Math.round(maxTokens)) : 2048;
    if (/gpt-oss/.test(model) && ['low', 'medium', 'high'].includes(request.reasoning_effort)) {
        body.reasoning_effort = request.reasoning_effort;
    }
    // Qwen thinks before it answers; keep that out of the reply the student reads.
    if (/qwen/.test(model)) body.reasoning_format = 'hidden';
    return body;
}

async function relayToGroq(request, env, fetchImpl) {
    const requested = FREE_AI_MODELS.includes(request.model) ? request.model : FREE_AI_MODELS[0];
    const order = [requested, ...FREE_AI_MODELS.filter(model => model !== requested)];
    let last = null;
    for (const model of order) {
        let response;
        try {
            response = await fetchImpl(`${env.GROQ_BASE_URL || GROQ_BASE_URL}/chat/completions`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
                body: JSON.stringify(groqBody(request, model)),
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
        } catch (error) {
            last = fail(504, error?.name === 'TimeoutError' ? 'The free AI model took too long. Try again.' : 'Could not reach the free AI model. Try again.');
            continue;
        }
        // A rate limit or outage on one model: the next model in the list may still answer.
        if ([404, 429, 503].includes(response.status)) {
            last = response;
            continue;
        }
        return new Response(response.body, {
            status: response.status,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
    }
    if (last?.status === 429) {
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
    // Same-origin only: another site cannot spend the project's Groq quota from its visitors' browsers.
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin) return fail(403, 'Only the Elera site can use the free AI model.');
    if (!env.GROQ_API_KEY) return fail(503, 'The free AI model is not set up on this site yet. Add your own API key in AI settings.', 'free_model_unavailable');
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
    return relayToGroq(body, env, fetchImpl);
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
