# Free built-in AI model

Elera's AI assistant works out of the box: **Free built-in model (no key needed)** is the default provider in AI settings. Students who want something else can still bring their own key (DeepSeek, Gemini, OpenAI, OpenRouter) or their own model (Custom OpenAI-compatible: any base URL and model ID).

## How it works

| Piece | Where |
|---|---|
| `free` provider, default settings, migration of older settings | `src/ai/config.js` |
| Keyless requests (no `Authorization` header, `reasoning_effort` from the Reasoning preference) | `src/ai/providers.js` |
| Relay to Groq | `worker/index.js`, deployed with the site (`wrangler.jsonc`) |

The browser posts an ordinary chat-completion request to `/api/ai/chat/completions` on the site itself. The Worker:

- accepts it only from the site's own origin;
- limits each visitor address to 30 requests a minute (the `AI_RATE_LIMIT` binding, counted per Cloudflare location);
- forwards only the chat-completion fields it knows (each message keeps only `role`, `content`, `name`, `tool_calls` and `tool_call_id`, because Groq rejects any other property), caps the answer at 4,096 tokens and allows only its own models;
- adds the Groq key from the `GROQ_API_KEY` secret, which never reaches the browser;
- tries the next model when Groq rate-limits or cannot serve one.

Models, in order: `qwen/qwen3.8-27b` (the default; a Groq preview model, asked to hide its thinking with `reasoning_format: hidden`), `openai/gpt-oss-120b` (Groq production model, reliable tool calls), `openai/gpt-oss-20b`. Change `FREE_AI_MODELS` in `worker/index.js` and the `free` entry in `src/ai/config.js` together. Groq retires models often; check https://console.groq.com/docs/models.

`GET /api/ai/models` lists them, so the model picker's Refresh button works for the free provider.

## Setting it up

1. Create a free key at https://console.groq.com/keys.
2. Cloudflare dashboard > Workers & Pages > `circuitsense` > Settings > Variables and Secrets > Add, type **Secret**, name `GROQ_API_KEY`. Or run `npx wrangler secret put GROQ_API_KEY`.

Without the secret the relay answers 503 and the assistant tells the student to add their own key.

Settings saved before the free model existed are moved to it on load, unless the tab already holds a key for the saved provider.

For `npm run dev`, set `VITE_FREE_AI_URL` to a deployed site's `/api/ai` (for example `https://circuitsense.imad-addin.workers.dev/api/ai`) or run `npx wrangler dev` after a build.
