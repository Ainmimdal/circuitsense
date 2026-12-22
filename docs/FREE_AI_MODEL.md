# Free built-in AI model

Elera's AI assistant works out of the box: **Free built-in model (no key needed)** is the default provider in AI settings. Students who want something else can still bring their own key (DeepSeek, Gemini, OpenAI, OpenRouter) or their own model (Custom OpenAI-compatible: any base URL and model ID).

## How it works

| Piece | Where |
|---|---|
| `free` provider, default settings, migration of older settings | `src/ai/config.js` |
| Keyless requests (no `Authorization` header, `reasoning_effort` from the Reasoning preference) | `src/ai/providers.js` |
| Relay to Gemini, then Groq | `worker/index.js`, deployed with the site (`wrangler.jsonc`) |

The browser posts an ordinary chat-completion request to `/api/ai/chat/completions` on the site itself. The Worker:

- accepts it only from the site's own origin;
- limits each visitor address to 60 requests a minute (the `AI_RATE_LIMIT` binding, counted per Cloudflare location). A circuit change takes one or two requests, and testers on one Wi-Fi share an address;
- forwards only the chat-completion fields it knows (each message keeps only `role`, `content`, `name`, `tool_calls` and `tool_call_id`, because Groq rejects any other property), caps the answer at 8,192 tokens and allows only its own models;
- adds the provider key from a secret (`GEMINI_API_KEY`, `GROQ_API_KEY`), which never reaches the browser;
- tries the next model when one fails for any reason (rate limit, request too large, bad key, outage). The model that answered is in the `X-Elera-Model` response header;
- asks a model that answered "too many requests" last for the next 30 seconds (or for as long as its `Retry-After` header says), so later requests do not wait on it. Each Worker instance remembers this on its own;
- asks the next model as well when one has not answered within 2.5 seconds (`AI_HEDGE_MS` changes this; a normal answer takes 1 to 2), and returns the first good answer. A single model gets at most 30 seconds.

Models, in order:

1. `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-2.5-flash-lite`: Google's cheapest models, called through Gemini's OpenAI-compatible endpoint. Each has its own free quota (reported around 15 requests and 250,000 input tokens a minute, a few hundred requests a day; Google shows the real numbers per project in AI Studio), so a rate limit on one moves to the next. The Worker asks for `reasoning_effort: low` (Flash-Lite's minimal default can end a multi-step build early), leaves Gemini 3 at its default temperature, removes JSON Schema keywords Gemini does not need, and adds Google's documented placeholder thought signature to earlier tool calls that have none (calls answered by Groq).
2. `openai/gpt-oss-120b`, `qwen/qwen3.8-27b` (asked to hide its thinking with `reasoning_format: hidden`), `openai/gpt-oss-20b` on Groq. Groq's free tier allows only about 7,000 input tokens a minute per key, shared by every student, so it is the fallback. Signatures are stripped before a request goes to Groq.

Change `GEMINI_MODELS`/`GROQ_MODELS` in `worker/index.js` and the `free` entry in `src/ai/config.js` together. Both providers retire models often: https://ai.google.dev/gemini-api/docs/models and https://console.groq.com/docs/models.

`GET /api/ai/models` lists them, so the model picker's Refresh button works for the free provider.

## Keeping requests small

Free quotas count tokens a minute, and every request re-sends the conversation, so the agent (`src/ai/agent.js`, `src/ai/context.js`) sends:

- the circuit as a pin map (`uno = Arduino Uno`, then one line per group of joined pins such as `led1.A, r1.2`) instead of the project JSON with placements and hole ids, plus at most 15 validation findings;
- only the newest project snapshot, and the last four user turns (older turns become a short summary);
- five short tools and the parts library in one line per part, about 2,000 tokens in all. A code-only request ("explain my code", "fix the compile error") gets only `read_sketch` and `write_sketch` (`requestIntent`);
- tool results cut at 6,000 characters.

## Code goes to the Code tab

`write_sketch` puts a whole sketch straight into the Code tab (`store.setSketch`, which fires `sketch-change` so an open editor updates). It needs no approval: the chat shows a card with **Open in Code** and **Undo** (Undo puts back the code from before). Other code in a reply is shown highlighted with **Copy** and **Insert** (a whole sketch replaces the code, a snippet goes in at the cursor; Ctrl+Z undoes either). The Code tab's **Explain** and **Fix with AI** buttons send their request, with the compiler errors, to the same chat through the `elera-ai-ask` window event.

## Setting it up

1. Gemini (the default): create a free key at https://aistudio.google.com/apikey. No billing is needed for the free tier.
2. Cloudflare dashboard > Workers & Pages > `circuitsense` > Settings > Variables and Secrets > Add, type **Secret**, name `GEMINI_API_KEY`. Or run `npx wrangler secret put GEMINI_API_KEY`.
3. Groq (the fallback): a free key from https://console.groq.com/keys as the secret `GROQ_API_KEY`.

With neither secret the relay answers 503 and the assistant tells the student to add their own key. With only one, the Worker uses that provider's models.

Settings saved before the free model existed are moved to it on load, unless the tab already holds a key for the saved provider. Free-model settings saved before Gemini (settings version 2) move to the Gemini default.

For `npm run dev`, set `VITE_FREE_AI_URL` to a deployed site's `/api/ai` (for example `https://circuitsense.imad-addin.workers.dev/api/ai`) or run `npx wrangler dev` after a build.
