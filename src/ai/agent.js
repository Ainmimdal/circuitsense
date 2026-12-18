import { MAX_AI_TOOL_ROUNDS, aiSettingsReady, normalizeAiSettings } from './config.js';
import { requestChatCompletion } from './providers.js';
import { circuitPinMap, currentSketch, requestIntent, validationLines } from './context.js';
import { createEleraToolRegistry, toolDefinitions } from './tools.js';

// Every request re-sends the conversation, so these stay small: free models allow few tokens a minute.
const MAX_TOOL_RESULT_CHARS = 6000;
const MAX_HISTORY_MESSAGES = 48;
const MAX_HISTORY_CHARS = 32000;
const MAX_SUMMARY_CHARS = 6000;
const RECENT_USER_TURNS = 4;

export class AiAgentError extends Error {
    constructor(message, code = 'AI_AGENT_ERROR') {
        super(message);
        this.name = 'AiAgentError';
        this.code = code;
    }
}

function textContent(content) {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content.map(part => typeof part === 'string' ? part : part?.text || '').filter(Boolean).join('\n');
}

function parseArguments(raw, toolName) {
    if (raw && typeof raw === 'object') return raw;
    if (!raw || !String(raw).trim()) return {};
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
        return parsed;
    } catch {
        throw new AiAgentError(`${toolName} returned invalid JSON arguments.`, 'INVALID_TOOL_ARGUMENTS');
    }
}

function safeToolResult(value) {
    let serialized;
    // `ui` carries data for the chat panel only (such as the code an Undo restores).
    const forModel = value && typeof value === 'object' && 'ui' in value ? (({ ui, ...rest }) => rest)(value) : value;
    try {
        serialized = JSON.stringify(forModel ?? null);
    } catch {
        serialized = JSON.stringify({ status: 'error', error: 'Tool returned a non-serializable result.' });
    }
    if (serialized.length <= MAX_TOOL_RESULT_CHARS) return serialized;
    return JSON.stringify({
        status: 'truncated',
        summary: serialized.slice(0, MAX_TOOL_RESULT_CHARS),
        originalCharacters: serialized.length,
    });
}

function newSessionId() {
    return globalThis.crypto?.randomUUID?.()
        || `elera-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function providerStateSignature(settings) {
    return JSON.stringify({
        provider: settings.provider,
        model: settings.model,
        baseUrl: settings.baseUrl,
        apiKey: settings.apiKey,
    });
}

function emptyUsage() {
    return {
        requests: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        totalTokens: 0,
        cost: null,
    };
}

function addUsage(total, usage) {
    if (!usage) return total;
    return {
        requests: total.requests + 1,
        inputTokens: total.inputTokens + (usage.inputTokens || 0),
        cachedInputTokens: total.cachedInputTokens + (usage.cachedInputTokens || 0),
        cacheWriteTokens: total.cacheWriteTokens + (usage.cacheWriteTokens || 0),
        outputTokens: total.outputTokens + (usage.outputTokens || 0),
        reasoningTokens: total.reasoningTokens + (usage.reasoningTokens || 0),
        totalTokens: total.totalTokens + (usage.totalTokens || 0),
        cost: usage.cost == null
            ? total.cost
            : (total.cost || 0) + usage.cost,
    };
}

function projectContextLines(store, settings, intent) {
    const lines = [];
    if (settings.includeCircuitJson) lines.push(circuitPinMap(store.project));
    if (settings.includeValidationErrors) lines.push(validationLines(store.project));
    if (settings.includeProjectMetadata) lines.push(`Project properties: ${JSON.stringify({ ...(store.project.properties || {}), sketch: undefined })}`);
    if (intent === 'code' || intent === 'both') lines.push(`Sketch in the Code tab now:\n\`\`\`cpp\n${currentSketch(store.project)}\n\`\`\``);
    return lines;
}

export function buildEleraSystemPrompt(store, settings) {
    const normalized = normalizeAiSettings(settings);
    const preferences = {
        actionMode: normalized.actionMode,
        preferArduinoUno: normalized.preferArduinoUno,
        preferMinimalComponents: normalized.preferMinimalComponents,
        includeCodeByDefault: normalized.includeCodeByDefault,
    };
    return [
        'You are Elera AI, the assistant inside the Elera Arduino editor. Students are complete beginners.',
        'Only Elera tools may inspect or change the project. Use exact instance IDs from the project context or tools, and never claim a tool succeeded before its result says so.',
        'Building: resolve every unknown part with one list_available_components call using its queries array (never call it once per component, never repeat a query). Choose exact controller pins (batch any doubts in one find_compatible_pins call), then build the whole circuit with ONE build_circuit call that holds every new part and every connection. Use place_components and connect_pins only to change an existing circuit piece by piece.',
        'Connect pins, not holes: a wire to a leg on the breadboard goes into a free hole in the same row by itself, so never delete or move parts to make room for a wire.',
        'After building: build_circuit returns the validation. With zero errors, call arrange_components once, then reply and mention any warnings. With errors, fix only those; never delete and rebuild. After piece-by-piece edits, run validate_circuit. Use auto_wire only when the user asks for automatic wiring.',
        'Do not clear or delete work unless the user clearly asked. Elera pin data and validation are authoritative.',
        'Code: when the user asks for code or a code change, call write_sketch with the whole sketch; it goes straight into the Code tab. Never paste a whole sketch in your reply. Take pin numbers from the connected pins in the project context.',
        'Replies: short, friendly Markdown. Use a fenced code block only for a short snippet of a few lines.',
        `User preferences: ${JSON.stringify(preferences)}`,
    ].join('\n');
}

export function buildEleraProjectContext(store, settings, intent = 'circuit') {
    const normalized = normalizeAiSettings(settings);
    return ['Current Elera project context for this user turn:', ...projectContextLines(store, normalized, intent)].join('\n');
}

// eleraContext only marks the project snapshot inside this agent's history. Providers such as
// Groq reject unknown message properties, so the mark never leaves the browser; the snapshot
// itself still reaches the model as the message's content.
function providerMessage(message) {
    if (!message?.eleraContext) return message;
    const { eleraContext, ...rest } = message;
    return rest;
}

export const REJECTED_REQUEST_TEXT = 'I stopped this request because you rejected that change. '
    + 'Changes applied before it are still there; use Undo to remove them. Tell me what you would like instead.';

export class EleraAiAgent {
    constructor({
        store,
        settings,
        request = requestChatCompletion,
        registry = null,
        onEvent = null,
        approve = null,
        maxToolRounds = null,
    } = {}) {
        if (!store?.project) throw new TypeError('EleraAiAgent requires a physical circuit store.');
        this.store = store;
        this.settings = normalizeAiSettings(settings);
        this.request = request;
        this.registry = registry || createEleraToolRegistry(store);
        this.onEvent = onEvent;
        this.approve = approve;
        this.maxToolRounds = Number.isInteger(maxToolRounds) && maxToolRounds > 0
            ? Math.min(MAX_AI_TOOL_ROUNDS, maxToolRounds)
            : null;
        this.history = [];
        this.summary = '';
        this.providerState = null;
        this.providerSignature = providerStateSignature(this.settings);
        this.sessionId = newSessionId();
        this.runUsage = emptyUsage();
        this.running = false;
        this.catalogQueriesThisRun = new Set();
        this.changesApprovedThisRun = false;
    }

    updateSettings(settings) {
        const next = normalizeAiSettings(settings);
        const signature = providerStateSignature(next);
        if (signature !== this.providerSignature) {
            this.providerState = null;
            this.providerSignature = signature;
            this.sessionId = newSessionId();
        }
        this.settings = next;
    }

    reset() {
        if (this.running) throw new AiAgentError('Cannot reset while the agent is running.', 'AGENT_BUSY');
        this.history = [];
        this.summary = '';
        this.providerState = null;
        this.sessionId = newSessionId();
        this.runUsage = emptyUsage();
    }

    #requestMessages(extraMessages = []) {
        return [
            { role: 'system', content: buildEleraSystemPrompt(this.store, this.settings) },
            ...(this.summary ? [{ role: 'system', content: `Earlier conversation summary:\n${this.summary}` }] : []),
            ...this.history.map(providerMessage),
            ...extraMessages,
        ];
    }

    async #requestModel(tools, signal, extraMessages = []) {
        const response = await this.request(this.settings, {
            messages: this.#requestMessages(extraMessages),
            tools,
            signal,
            state: this.providerState,
            sessionId: this.sessionId,
        });
        this.providerState = response.state || null;
        if (response.usage) {
            this.runUsage = addUsage(this.runUsage, response.usage);
            await this.#emit({ type: 'usage', usage: response.usage, total: this.runUsage });
        }
        return response;
    }

    #summarizeMessages(messages) {
        const lines = [];
        for (const message of messages) {
            if (message.eleraContext || message.role === 'tool') continue;
            const content = textContent(message.content).trim();
            if (message.role === 'user' && content) lines.push(`User: ${content}`);
            if (message.role === 'assistant' && content) lines.push(`Elera: ${content}`);
        }
        if (!lines.length) return;
        this.summary = [this.summary, ...lines].filter(Boolean).join('\n').slice(-MAX_SUMMARY_CHARS);
    }

    #compactHistory() {
        const characters = this.history.reduce((total, message) => total + textContent(message.content).length, 0);
        const userIndexes = this.history
            .map((message, index) => message.role === 'user' && !message.eleraContext ? index : -1)
            .filter(index => index >= 0);
        if (this.history.length <= MAX_HISTORY_MESSAGES
            && characters <= MAX_HISTORY_CHARS
            && userIndexes.length <= RECENT_USER_TURNS) return;
        const keepTurns = characters > MAX_HISTORY_CHARS ? Math.min(4, RECENT_USER_TURNS) : RECENT_USER_TURNS;
        if (userIndexes.length <= keepTurns) return;
        const cut = userIndexes[userIndexes.length - keepTurns];
        this.#summarizeMessages(this.history.slice(0, cut));
        this.history = this.history.slice(cut);
    }

    #settleHistory() {
        const compact = [];
        for (const message of this.history) {
            if (message.role === 'tool') continue;
            if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
                const content = textContent(message.content).trim();
                if (content) compact.push({ role: 'assistant', content });
                continue;
            }
            compact.push(message);
        }
        this.history = compact;
        this.#compactHistory();
        if (this.providerState) {
            this.providerState = {
                ...this.providerState,
                sentMessageCount: this.#requestMessages().length,
            };
        }
    }

    async #emit(event) {
        if (typeof this.onEvent === 'function') await this.onEvent(event);
    }

    #shouldRequestApproval(toolEntry) {
        if (!toolEntry.mutating || toolEntry.noApproval) return false;
        if (toolEntry.alwaysConfirm) return true;
        // One yes covers the rest of the request, so a multi-step build asks once.
        if (this.changesApprovedThisRun) return false;
        return ['ask-before-apply', 'explain-first'].includes(this.settings.actionMode);
    }

    async #executeTool(call, signal) {
        const name = String(call?.function?.name || '');
        const entry = this.registry.get(name);
        const eventBase = { callId: call.id, name, mutating: Boolean(entry?.mutating) };
        if (!entry) {
            const result = { status: 'error', code: 'UNKNOWN_TOOL', error: `Unknown Elera tool "${name}".` };
            await this.#emit({ type: 'tool-result', ...eventBase, status: 'error', result });
            return result;
        }

        let args;
        try {
            args = parseArguments(call.function.arguments, name);
        } catch (error) {
            const result = { status: 'error', code: error.code, error: error.message };
            await this.#emit({ type: 'tool-result', ...eventBase, status: 'error', result });
            return result;
        }

        let catalogQueryKey = '';
        if (name === 'list_available_components') {
            const requested = Array.isArray(args.queries) ? args.queries : [args.query ?? ''];
            catalogQueryKey = JSON.stringify([...new Set(requested
                .map(query => String(query).trim().toLowerCase()))].sort());
            if (this.catalogQueriesThisRun.has(catalogQueryKey)) {
                const result = {
                    status: 'cached',
                    message: 'These catalog queries were already resolved in this request. Reuse the earlier tool result.',
                    queries: JSON.parse(catalogQueryKey),
                };
                await this.#emit({ type: 'tool-call', ...eventBase, args, status: 'running' });
                await this.#emit({ type: 'tool-result', ...eventBase, args, status: 'done', result });
                return result;
            }
        }

        const needsApproval = this.#shouldRequestApproval(entry);
        await this.#emit({ type: 'tool-call', ...eventBase, args, status: needsApproval ? 'pending' : 'running' });
        if (signal?.aborted) throw new DOMException('The request was cancelled.', 'AbortError');

        if (entry.mutating && this.settings.actionMode === 'suggest-only') {
            const result = { status: 'not-executed', code: 'SUGGEST_ONLY', message: 'The user selected suggest-only mode.' };
            await this.#emit({ type: 'tool-result', ...eventBase, args, status: 'skipped', result });
            return result;
        }

        if (needsApproval) {
            const approved = typeof this.approve === 'function' && await this.approve({
                callId: call.id, name, args, description: entry.description, alwaysConfirm: entry.alwaysConfirm,
            });
            if (!approved) {
                const result = { status: 'not-executed', code: 'USER_REJECTED', message: 'The user rejected this circuit change.' };
                await this.#emit({ type: 'tool-result', ...eventBase, args, status: 'rejected', result });
                return result;
            }
            this.changesApprovedThisRun = true;
            await this.#emit({ type: 'tool-call', ...eventBase, args, status: 'running' });
        }

        try {
            const result = await entry.execute(args, { signal });
            if (catalogQueryKey) this.catalogQueriesThisRun.add(catalogQueryKey);
            await this.#emit({ type: 'tool-result', ...eventBase, args, status: result?.status === 'failure' ? 'error' : 'done', result });
            return result;
        } catch (error) {
            const result = { status: 'error', code: error?.code || 'TOOL_EXECUTION_ERROR', error: error?.message || String(error) };
            await this.#emit({ type: 'tool-result', ...eventBase, args, status: 'error', result });
            return result;
        }
    }

    async run(prompt, { signal, intent: requestedIntent } = {}) {
        const userText = String(prompt || '').trim();
        if (!userText) throw new AiAgentError('Enter a circuit request first.', 'EMPTY_PROMPT');
        if (this.running) throw new AiAgentError('Elera AI is already working.', 'AGENT_BUSY');
        if (!aiSettingsReady(this.settings)) throw new AiAgentError('Add an API key in AI settings first.', 'MISSING_API_KEY');
        this.running = true;
        this.catalogQueriesThisRun = new Set();
        this.changesApprovedThisRun = false;
        this.runUsage = emptyUsage();
        this.#compactHistory();
        // The Code tab's buttons say their intent; typed requests are read from their words.
        const intent = ['code', 'circuit', 'both'].includes(requestedIntent) ? requestedIntent : requestIntent(userText);
        // Only the newest project snapshot is useful; older ones would be sent again on every request.
        this.history = this.history.filter(message => !message.eleraContext);
        this.history.push({
            role: 'user',
            content: buildEleraProjectContext(this.store, this.settings, intent),
            eleraContext: true,
        });
        this.history.push({ role: 'user', content: userText });
        let repeatedSignature = '';
        let repeatedCount = 0;

        try {
            const maxToolRounds = this.maxToolRounds ?? this.settings.maxToolRounds;
            let requestRounds = 0;
            for (let toolRound = 0; toolRound < maxToolRounds; toolRound++) {
                if (signal?.aborted) throw new DOMException('The request was cancelled.', 'AbortError');
                await this.#emit({ type: 'thinking', round: requestRounds });
                const response = await this.#requestModel(toolDefinitions(this.registry, intent), signal);
                requestRounds++;
                const assistant = response.message;
                this.history.push(assistant);
                const content = textContent(assistant.content).trim();
                if (content) await this.#emit({ type: 'assistant-text', text: content, usage: response.usage || null });

                const calls = Array.isArray(assistant.tool_calls) ? assistant.tool_calls : [];
                if (!calls.length) {
                    this.#settleHistory();
                    return { text: content, usage: this.runUsage, rounds: requestRounds, toolRounds: toolRound };
                }

                const signature = calls.map(call => `${call.function?.name}:${call.function?.arguments}`).join('|');
                repeatedCount = signature === repeatedSignature ? repeatedCount + 1 : 0;
                repeatedSignature = signature;
                if (repeatedCount >= 2) throw new AiAgentError('The model repeated the same tool calls without making progress.', 'REPEATED_TOOL_CALLS');

                let rejected = false;
                for (const call of calls) {
                    // A Reject ends the request: the remaining calls are answered without running.
                    const result = rejected
                        ? { status: 'not-executed', code: 'REQUEST_STOPPED', message: 'The user rejected an earlier change, so this request was stopped.' }
                        : await this.#executeTool(call, signal);
                    if (result?.code === 'USER_REJECTED') rejected = true;
                    this.history.push({
                        role: 'tool',
                        tool_call_id: call.id,
                        name: call.function?.name || '',
                        content: safeToolResult(result),
                    });
                }
                if (rejected) {
                    // Ask the model nothing more, so it cannot make the rejected change another way.
                    const stoppedText = REJECTED_REQUEST_TEXT;
                    this.history.push({ role: 'assistant', content: stoppedText });
                    await this.#emit({ type: 'assistant-text', text: stoppedText, usage: null });
                    this.#settleHistory();
                    return { text: stoppedText, usage: this.runUsage, rounds: requestRounds, toolRounds: toolRound + 1, stopped: true };
                }
            }

            if (signal?.aborted) throw new DOMException('The request was cancelled.', 'AbortError');
            await this.#emit({ type: 'thinking', round: requestRounds, finalizing: true });
            const finalResponse = await this.#requestModel([], signal, [{
                role: 'user',
                content: `The configured limit of ${maxToolRounds} tool rounds has been reached. Do not request or claim any more tool actions. Briefly summarize what succeeded, what remains, and any known validation issues.`,
            }]);
            requestRounds++;
            const finalAssistant = finalResponse.message;
            this.history.push(finalAssistant);
            const finalText = textContent(finalAssistant.content).trim()
                || `I reached the configured limit of ${maxToolRounds} tool rounds. Completed circuit changes remain applied; continue with another request to finish.`;
            await this.#emit({ type: 'assistant-text', text: finalText, usage: finalResponse.usage || null });
            this.#settleHistory();
            return {
                text: finalText,
                usage: this.runUsage,
                rounds: requestRounds,
                toolRounds: maxToolRounds,
                limitReached: true,
            };
        } catch (error) {
            this.providerState = null;
            this.#settleHistory();
            throw error;
        } finally {
            this.running = false;
            await this.#emit({ type: 'idle' });
        }
    }
}
