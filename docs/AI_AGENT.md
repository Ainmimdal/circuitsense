# Elera AI Agent

Elera AI is a provider-neutral tool-calling agent over the semantic physical circuit store. The language model decides which Elera tool to request; Elera validates the JSON arguments and executes the operation through the existing deterministic placement, Auto Wire, Auto Layout, routing, history, and validation layers.

The model never edits DOM nodes or project JSON directly.

## Supported providers

Tools are defined once in the OpenAI function-tool JSON schema. OpenAI uses the Responses API, Gemini uses the Interactions API, and every other provider uses Chat Completions:

| Provider | Runtime transport | Conversation state | Cache optimization |
| --- | --- | --- | --- |
| DeepSeek | Chat Completions | Bounded Elera transcript | Automatic matching-prefix cache |
| Google Gemini | Interactions API | `previous_interaction_id` | Native state plus implicit caching |
| OpenAI | Responses API | `previous_response_id` | Stable `prompt_cache_key` and implicit caching |
| OpenRouter | Chat Completions | Bounded Elera transcript | Stable `session_id` for sticky cache routing |
| Custom | User-supplied OpenAI-compatible endpoint | Bounded Elera transcript | Provider-dependent |

A provider key is valid only for its own endpoint. A custom provider must implement Chat Completions messages, function tools, assistant `tool_calls`, and tool-result messages. HTTPS is required except for localhost development endpoints.

## Division of work

**The model says what the student wants; Elera works out how.** Holes, power, ground, resistors, layout and pin rules are decided by the engine, which is exact and takes a fraction of a second. The model only turns the student's words into one short request, which is the part it is good at. "Add an LED on pin 9" is this one call:

```json
{ "add": [{ "part": "led", "id": "led1" }], "wires": ["led1.A to uno.9"], "reply": "I added an LED on pin 9." }
```

Until 22 December 2026 the model had 14 low-level tools (look up parts, build, arrange, validate and so on). A simple LED took four or more model calls, and a pin written as `D9` or `GND` failed because the board calls them `9` and `GND.1`.

## Runtime flow

1. `ai-assistant` loads provider configuration and the tab-scoped key.
2. `EleraAiAgent` sends stable instructions, which include the whole parts library (about 2,000 characters), and the tool definitions. The project snapshot, with the board's pin names and the pins in use, and the student's message come after them, so matching-prefix caches stay useful.
3. The model answers in text (a question) or calls a tool (a change).
4. The tool's `prepare` step works the whole change out on a copy of the project and validates it, before the student is asked. If it cannot be made, the model gets an error that names the pins or parts that would work and tries again (`tool-retry`); the student sees no failed step. After three failures the model explains instead.
5. The student sees the change in plain words with **Apply change** and **Reject** (action modes below).
6. The change is applied as one undo step. The `reply` that came with the call is shown, with any note or warning from Elera, so a request that worked needs no second model call. A request for a circuit and code goes on until both are done.
7. The loop also stops on cancellation, a repeated-call guard, or the configured tool-round limit, which reserves one final request with tools disabled for a summary.

Provider-specific raw output steps are preserved in the active transport state's recovery buffer. The canonical transcript remains provider-neutral, while an expired native continuation can still be replayed with required reasoning or thought-signature items. When Elera closes a request itself, the provider's continuation is dropped and the next request sends the bounded transcript.

## Current-chat memory and token cost

Elera keeps one canonical in-memory transcript independently of the selected provider. The transcript remembers the current chat across turns and is the fallback source when the user changes provider or a provider-side continuation expires. Starting a new conversation clears this local transcript and all continuation IDs.

OpenAI and Gemini normally receive only incremental messages after their first request. Elera retains the raw provider output steps locally only as a recovery path for an expired continuation; it does not resend them during a healthy stateful session. DeepSeek, OpenRouter and custom endpoints receive Elera's bounded transcript because their configured transports are stateless.

Completed tool-call traces are removed from the fallback transcript after their final response because the next project snapshot is authoritative. Elera keeps at most eight recent user turns. Older user/assistant text is converted into a deterministic compact summary capped at 6,000 characters; this does not make another model request and therefore adds no summarization charge.

Provider usage objects are normalized into input, cached input, cache-write, output, reasoning and total tokens. The AI panel shows cumulative input, cached-input and output tokens for the current conversation. These counters are provider-reported; unavailable fields remain zero.

## Elera tools

- `change_circuit`: every circuit change of a request in one call: `add`, `wires`, `remove`, `disconnect`, `set` (color, value), `auto_wire`, `tidy`, and the `reply` for the student.
- `write_sketch`, `read_sketch`: the Code tab.
- `undo_last_change`: uses editor history.
- `clear_circuit`: keeps the breadboards and always asks for confirmation.

`src/ai/circuit-change.js` turns a `change_circuit` request into a finished project (`planCircuitChange`):

- `src/ai/part-names.js` reads names the way a beginner or a small model writes them (`D9`, `pin 9`, `GND`, `anode`, `button`) and matches them to the real part and pin ids.
- `planWiredProject` in `src/physical/automation.js`, the planner behind Auto Wire and Auto Layout, wires the parts. The pins the student chose go in as `requestedPins` and are kept; every other pin is picked for them.
- A part used in another circuit than Auto Wire's own is wired exactly as asked: a button in line with an LED on 5V, or an LED switched by a transistor. Elera only adds the resistor and a missing ground.
- Parts may trade pins in one request: a pin counts as free when the part on it is moving away.
- An LED's resistor (also one per segment of a 7-segment display or bar graph) and a missing Arduino are added. A new circuit is arranged; one that already has parts keeps them where they are unless `tidy` is set.
- A change that would bring a new validation error is refused. Warnings are allowed and told to the student.

Controller pin capabilities come from the same `autoWirePins` inventory used by the component library, Auto Wire, physical footprints and connection validation. There is no AI-only pin database.

## Measuring it

`scripts/ai-benchmark.mjs` runs real requests through the real agent and a real model, and checks the resulting circuit pin by pin:

```bash
node scripts/ai-benchmark.mjs --runs 4                  # against the live site's free model
node scripts/ai-benchmark.mjs --case led-pin-9 --runs 10
```

It prints how many circuits came out right, the time, the model calls and the failed steps. Run it before and after a change to the prompt, the tools or the relay.

## Action modes

- **Explain before acting** and **Ask before modifying circuit** show Apply/Reject controls on the first change of a request; one Apply covers the rest of that request, and `clear_circuit` always asks again.
- A Reject ends the whole request: the agent answers any other tool calls in that reply as not run, asks the model nothing more, and shows a fixed message (`REJECTED_REQUEST_TEXT`). The model therefore cannot make a rejected change another way, such as deleting parts after a rejected clear.
- **Suggest only** lists the change in plain words and applies nothing.
- **Auto-apply safe fixes** executes ordinary mutations immediately. `clear_circuit` still requires confirmation.

## Key handling and deployment

Non-secret preferences are stored in `localStorage`. The API key is stored in `sessionStorage`, so it is removed when the browser tab session ends. The key is sent directly from the browser to the selected provider and is never included in model messages or tool results.

The BYOK tool-round budget is configurable from 5 to 50 and defaults to 20. Most requests use one; the ceiling protects the browser from an unbounded loop.

This direct-browser BYOK design is suitable for a local FYP prototype. A production deployment should replace it with a server-side relay, authentication, rate limits, encrypted secret storage, provider allow-lists, audit logging, and per-user quotas.

## Extension points

- Add provider metadata in `src/ai/config.js` when the provider is OpenAI-compatible.
- Add a transport adapter in `src/ai/providers.js` for a provider with a different protocol.
- Register additional circuit capabilities in `src/ai/tools.js`; keep decisions in pure engine services and mutations transactional.
- Keep UI event rendering and approvals in `src/components/ai-assistant.js`.

Regression coverage is in `test/ai-agent.test.js` (the agent) and `test/ai-circuit-change.test.js` (the planner).
