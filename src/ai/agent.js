import { MAX_AI_TOOL_ROUNDS, aiSettingsReady, normalizeAiSettings } from './config.js';
import { requestChatCompletion } from './providers.js';
import { asksToBuild, circuitPinMap, currentSketch, requestIntent, validationLines } from './context.js';
import { partListForPrompt } from './part-names.js';
import { createEleraToolRegistry, toolDefinitions } from './tools.js';

// Every request re-sends the conversation, so these stay small: free models allow few tokens a minute.
const MAX_TOOL_RESULT_CHARS = 6000;
const MAX_HISTORY_MESSAGES = 48;
const MAX_HISTORY_CHARS = 32000;
const MAX_SUMMARY_CHARS = 6000;
const RECENT_USER_TURNS = 4;
// After this many changes that did not work, the model explains instead of trying again.
const MAX_FAILED_CHANGES = 3;
const CIRCUIT_REPLY_TOKENS = 1800;
const CODE_REPLY_TOKENS = 4096;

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

function argumentsOf(call) {
    try { return parseArguments(call?.function?.arguments, call?.function?.name); } catch { return {}; }
}

function suggestionText(suggestions) {
    const lines = suggestions.flatMap(({ result }) => result.suggestion || []).map(line => `- ${line}`);
    const reply = suggestions.map(({ args }) => args.summary).filter(Boolean).join(' ');
    return [`Here is what I would change:`, lines.join('\n') || reply, 'Nothing was changed, because AI settings are on "Suggest only".'].filter(Boolean).join('\n\n');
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
    return [
        'You are Elera AI, the assistant inside the Elera Arduino circuit editor. The students are complete beginners.',
        'The project context shows the circuit as it is now. Answer questions from it in a few plain sentences, without a tool.',
        'To change the circuit, call change_circuit once, with everything the request needs. Elera finds the breadboard holes, adds the breadboard, power, ground and LED resistors by itself, arranges a new circuit and checks it. So do not add those, and do not add a part or board that is already in the circuit.',
        'In wires, give only the pins the student chose, as "led1.A to uno.9". For the rest Elera picks free pins. If you also write code in the same request, choose every signal pin in wires, so the code matches.',
        'Example, "add an LED on pin 9": {"add":[{"part":"led","id":"led1"}],"wires":["led1.A to uno.9"],"reply":"I added an LED on pin 9. Its long leg goes to the pin and its short leg to ground."}',
        'Example, "move it to pin 10": {"wires":["led1.A to uno.10"],"reply":"The LED is on pin 10 now."}',
        'Parts can also be put in line, without an Arduino pin or code: then give every wire yourself. Example, "a button that switches an LED by itself": {"add":[{"part":"led","id":"led1"},{"part":"pushbutton","id":"btn1"}],"wires":["uno.5V to btn1.1.l","btn1.2.l to led1.A","led1.C to uno.GND"],"reply":"Hold the button and the LED lights up."}',
        'If the pin the student wants is in use by another part, do not change anything: say what uses it and suggest a free pin.',
        `Code: when the request needs code (it asks for code, or says what the parts should do, like blink${normalized.includeCodeByDefault ? ' or light up when a button is pressed' : ', and asks for code'}), call write_sketch with the whole sketch, together with change_circuit if both are needed. Never paste a whole sketch in a reply. Elera wires a button between its pin and ground, so use INPUT_PULLUP: pressed reads LOW.`,
        'Replies: short, friendly Markdown. Do not mention tools, JSON or resistor values. Use a fenced code block only for a snippet of a few lines.',
        ...(normalized.preferArduinoUno ? ['Use an Arduino Uno unless the student names another board.'] : []),
        ...(normalized.preferMinimalComponents ? ['Use as few parts as possible.'] : []),
        'Library (part id, name, pins):',
        partListForPrompt(),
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

    async #requestModel(tools, signal, { extraMessages = [], maxTokens = CIRCUIT_REPLY_TOKENS } = {}) {
        const response = await this.request(this.settings, {
            messages: this.#requestMessages(extraMessages),
            tools,
            signal,
            maxTokens,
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
            await this.#emit({ type: 'tool-retry', ...eventBase, status: 'error', result });
            return result;
        }

        let args;
        try {
            args = parseArguments(call.function.arguments, name);
        } catch (error) {
            const result = { status: 'error', code: error.code, error: error.message };
            await this.#emit({ type: 'tool-retry', ...eventBase, status: 'error', result });
            return result;
        }

        if (signal?.aborted) throw new DOMException('The request was cancelled.', 'AbortError');
        // Work the change out before asking, so a student only ever sees a change that can be made.
        let prepared = null;
        try {
            prepared = entry.prepare ? await entry.prepare(args) : null;
        } catch (error) {
            const result = { status: 'error', code: error?.code || 'TOOL_EXECUTION_ERROR', error: error?.message || String(error) };
            await this.#emit({ type: 'tool-retry', ...eventBase, args, status: 'error', result });
            return result;
        }
        const preview = prepared?.preview || null;

        if (entry.mutating && this.settings.actionMode === 'suggest-only') {
            const result = { status: 'not-executed', code: 'SUGGEST_ONLY', message: 'The student only wants suggestions, so nothing was changed.', suggestion: preview };
            await this.#emit({ type: 'tool-call', ...eventBase, args, preview, status: 'running' });
            await this.#emit({ type: 'tool-result', ...eventBase, args, status: 'skipped', result });
            return result;
        }

        // Already as asked: there is nothing to approve or to show.
        if (prepared?.changed === false) return entry.execute(args, { signal, prepared });
        const needsApproval = this.#shouldRequestApproval(entry);
        await this.#emit({ type: 'tool-call', ...eventBase, args, preview, status: needsApproval ? 'pending' : 'running' });
        if (needsApproval) {
            const approved = typeof this.approve === 'function' && await this.approve({
                callId: call.id, name, args, preview, description: entry.description, alwaysConfirm: entry.alwaysConfirm,
            });
            if (!approved) {
                const result = { status: 'not-executed', code: 'USER_REJECTED', message: 'The user rejected this circuit change.' };
                await this.#emit({ type: 'tool-result', ...eventBase, args, status: 'rejected', result });
                return result;
            }
            this.changesApprovedThisRun = true;
            await this.#emit({ type: 'tool-call', ...eventBase, args, preview, status: 'running' });
        }

        try {
            const result = await entry.execute(args, { signal, prepared });
            await this.#emit({ type: 'tool-result', ...eventBase, args, status: result?.status === 'failure' ? 'error' : 'done', result });
            return result;
        } catch (error) {
            const result = { status: 'error', code: error?.code || 'TOOL_EXECUTION_ERROR', error: error?.message || String(error) };
            await this.#emit({ type: 'tool-result', ...eventBase, args, status: 'error', result });
            return result;
        }
    }

    /**
     * The closing reply when this round finished the request, else ''. Elera knows what it did, so
     * asking the model to say so again would only make the student wait.
     */
    #closingReply(done, prompt, intent) {
        const worked = done.filter(({ entry, result }) => entry?.finish && ['success', 'nothing-to-undo'].includes(result?.status));
        for (const { entry, args, result } of worked) this.finished.set(entry.name, entry.finish(result, args));
        if (!worked.length || worked.length < done.length) return '';
        // "Add an LED and write code to blink it" needs both halves.
        const circuit = this.finished.has('change_circuit'), code = this.finished.has('write_sketch');
        if (intent === 'both' && ((circuit && !code) || (code && !circuit && asksToBuild(prompt)))) return '';
        return [...this.finished.values()].filter(Boolean).join('\n\n');
    }

    async #close(text, details) {
        this.history.push({ role: 'assistant', content: text });
        // The provider never hears the tool result, so its own copy of the chat cannot be continued.
        this.providerState = null;
        await this.#emit({ type: 'assistant-text', text, usage: null });
        this.#settleHistory();
        return { text, usage: this.runUsage, ...details };
    }

    async run(prompt, { signal, intent: requestedIntent } = {}) {
        const userText = String(prompt || '').trim();
        if (!userText) throw new AiAgentError('Enter a circuit request first.', 'EMPTY_PROMPT');
        if (this.running) throw new AiAgentError('Elera AI is already working.', 'AGENT_BUSY');
        if (!aiSettingsReady(this.settings)) throw new AiAgentError('Add an API key in AI settings first.', 'MISSING_API_KEY');
        this.running = true;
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
        this.finished = new Map();
        const maxTokens = intent === 'circuit' ? CIRCUIT_REPLY_TOKENS : CODE_REPLY_TOKENS;
        let repeatedSignature = '';
        let repeatedCount = 0;
        let failedChanges = 0;

        try {
            const maxToolRounds = this.maxToolRounds ?? this.settings.maxToolRounds;
            let requestRounds = 0;
            let limitNote = `The configured limit of ${maxToolRounds} tool rounds has been reached. Do not request or claim any more tool actions. Briefly summarize what succeeded, what remains, and any known validation issues.`;
            for (let toolRound = 0; toolRound < maxToolRounds; toolRound++) {
                if (signal?.aborted) throw new DOMException('The request was cancelled.', 'AbortError');
                await this.#emit({ type: 'thinking', round: requestRounds });
                const response = await this.#requestModel(toolDefinitions(this.registry, intent), signal, { maxTokens });
                requestRounds++;
                const assistant = response.message;
                this.history.push(assistant);
                const content = textContent(assistant.content).trim();
                const calls = Array.isArray(assistant.tool_calls) ? assistant.tool_calls : [];
                // Text next to a tool call ("I will add an LED") is said again by the closing reply.
                if (content && !calls.length) await this.#emit({ type: 'assistant-text', text: content, usage: response.usage || null });

                if (!calls.length) {
                    this.#settleHistory();
                    return { text: content, usage: this.runUsage, rounds: requestRounds, toolRounds: toolRound };
                }

                const signature = calls.map(call => `${call.function?.name}:${call.function?.arguments}`).join('|');
                repeatedCount = signature === repeatedSignature ? repeatedCount + 1 : 0;
                repeatedSignature = signature;
                if (repeatedCount >= 2) throw new AiAgentError('The model repeated the same tool calls without making progress.', 'REPEATED_TOOL_CALLS');

                let rejected = false;
                const done = [];
                for (const call of calls) {
                    // A Reject ends the request: the remaining calls are answered without running.
                    const result = rejected
                        ? { status: 'not-executed', code: 'REQUEST_STOPPED', message: 'The user rejected an earlier change, so this request was stopped.' }
                        : await this.#executeTool(call, signal);
                    if (result?.code === 'USER_REJECTED') rejected = true;
                    if (result?.status === 'error') failedChanges++;
                    done.push({ entry: this.registry.get(call.function?.name), args: argumentsOf(call), result });
                    this.history.push({
                        role: 'tool',
                        tool_call_id: call.id,
                        name: call.function?.name || '',
                        content: safeToolResult(result),
                    });
                }
                const progress = { rounds: requestRounds, toolRounds: toolRound + 1 };
                // Ask the model nothing more, so it cannot make the rejected change another way.
                if (rejected) return await this.#close(REJECTED_REQUEST_TEXT, { ...progress, stopped: true });
                const suggestions = done.filter(({ result }) => result?.code === 'SUGGEST_ONLY');
                if (suggestions.length) return await this.#close(suggestionText(suggestions), progress);
                const closing = this.#closingReply(done, userText, intent);
                if (closing) return await this.#close(closing, progress);
                if (failedChanges >= MAX_FAILED_CHANGES) {
                    limitNote = 'Your changes did not work, so stop trying. Do not call a tool. Tell the student in one or two plain sentences what is not possible and what they could ask for instead.';
                    break;
                }
            }

            if (signal?.aborted) throw new DOMException('The request was cancelled.', 'AbortError');
            await this.#emit({ type: 'thinking', round: requestRounds, finalizing: true });
            const finalResponse = await this.#requestModel([], signal, { extraMessages: [{ role: 'user', content: limitNote }] });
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
