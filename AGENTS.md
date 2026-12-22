# Elera: agent context

Guidance for coding agents (Codex, Claude Code and similar) working in this repository. `CLAUDE.md` imports this file.

## Project

Elera is an IIUM IT Final Year Project: a web-based Arduino circuit builder, in the spirit of Tinkercad and Wokwi, that focuses on guidance rather than manual drawing alone. Its users are complete electronics beginners, so every label, message and default should make sense to someone who has never wired a circuit. The FYP is assessed mainly on its software engineering, so architecture, tests and documentation matter as much as features. The repository is named `circuitsense` (an earlier project name); `index.html` still uses that title.

Key ideas: metadata-driven components, rule-based electrical and breadboard validation, transactional Auto Wire and Auto Layout, rigid 2.54 mm breadboard footprints, and an AI assistant that drives the same engine through tools, using a free built-in model by default or the student's own key.

## Commands

```bash
npm install
npm run dev      # Vite dev server on http://localhost:5173
npm test         # node --test; pretest checks the Wokwi manifest and syncs engine docs
node --test test/lessons.test.js   # one test file, without the pretest step
npm run build    # Vite production build
```

There is no lint or type-check script. Run `npm test`, `npm run build` and `git diff --check` before handing work back. GitHub Actions runs the same test and build on every pull request (`.github/workflows/ci.yml`).

On a Windows checkout, `npm test`, `npm run dev` and `npm run build` rewrite `docs/SELF_HEALING_ENGINE.md` and `src/generated/wokwi-elements-manifest.js` with different line endings (and a different docs fingerprint). If those are the only changes in them, revert them rather than committing them.

The site is static: `npm run build` output is served by Cloudflare (`wrangler.jsonc`) and the only server pieces are the optional compile server (`server/compile-server/`) and Supabase. Anything else that needs a server is new infrastructure and must be documented in `docs/`.

## What actually runs

`src/index.js` loads `src/circuit-app.js`, which uses only the schema-4 physical engine:

- `src/physical/`: project model (`model.js`, schema 4), command store with undo/redo and `localStorage` persistence (`circuit-store.js`, `commands.js`), breadboard surfaces and footprints, snap solver (`placement.js`), connectivity, Auto Wire (`automation.js`, `breadboard-auto-wire.js`, `existing-wiring.js`), Auto Layout (`automation.js`, `breadboard-layout.js`, `direct-layout-v2.js`), routing (`routing.js`, run in a Web Worker) and validation (`validation.js`).
- `src/components/circuit-canvas.js`: Konva workspace host; Lit owns the rest of the UI.
- `src/core/`: renderer-independent definitions shared across the app (component geometry, part registry, breadboard topology, pin capabilities, the `planAutoWire` pin planner).
- `src/ai/`: BYOK agent, provider transports and the tool registry that calls into `src/physical/`.
- `src/lessons/catalog.js`: preset lessons (finished circuits plus story and sketch). `src/physical/lessons.js` turns any project into checked build steps; `src/components/lesson-guide.js` and `lessons-modal.js` are the UI.
- `src/simulation/` and `src/components/code-panel.js`: in-app Arduino code. The sketch is compiled to `.hex` (prebuilt for lesson starter code in `src/simulation/prebuilt-sketches.json`, which the simulation test checks, so new lesson code needs an entry there; otherwise by `server/compile-server/`, the only non-static piece) and run against the circuit: avr8js for the Uno, Nano, Mega and Franzininho (`chips.js`), rp2040js for the Nano RP2040 Connect (`rp2040-runner.js`); `simulated-boards.js` says which board uses which. See `docs/COMPILE_SERVER.md`.

The legacy schema-v2 engine (`src/store.js`, `src/services/*` and related core modules) and its tests were removed on 2026-10-11; the last commit containing it is `a59b779`. Rules proven only there are tracked as `GAP-11` in `docs/ENGINE_CONTRACT.md`; port them into `src/physical/`. `REBUILD_SPEC.md` describes that deleted engine; read it as history, not as a guide to the current code.

Named projects live in IndexedDB on the device. Optional Google sign-in, cloud sync, shared links (`shared_projects`) and the user-test activity log (`uat_events`) go through Supabase, which stays off until `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are set (see `docs/CLOUD_SYNC_SETUP.md`). AI calls with the student's own key go straight from the browser to the provider; the default free model goes through the site's Worker (`worker/index.js`, Gemini with Groq as fallback, see `docs/FREE_AI_MODEL.md`).

## User acceptance test

An online user test runs in December 2026 (`docs/UAT_LOGGING.md`, `docs/USER_STUDY.md`). Until `VITE_UAT_MODE` and `VITE_ACTIVITY_LOG` are switched off, keep what the task cards depend on working: the Blink lesson stays unchanged and easy to find (Task 1 is detected when it starts), every account gets the "Task 2/3/4 circuit" starter projects, and `src/persistence/activity-log.js` keeps recording the events listed in that doc.

## Where the truth lives

- `docs/PROJECT_STATUS.md`: current state, health and priorities. Update it when you change what works.
- `docs/ENGINE_CONTRACT.md`: normative engine rules, traceability registry and known drift (`GAP-*`). `test/engine-contract.test.js` checks that registry paths exist and that every `GAP-*` is mentioned in the status file.
- `docs/SELF_HEALING_ENGINE.md`: the block between the `engine-doc-sync` markers is generated from the contract by `npm run docs:sync`; edit the contract, not that block.
- `src/generated/wokwi-elements-manifest.js` is generated by `npm run components:generate`.

## Conventions

- Keep decisions in pure modules (`src/core/`, `src/physical/`) that run under Node without a DOM; components only render and dispatch.
- Add components through metadata in `src/component-library.js` and geometry in `src/core/component-geometry.js`, not special cases in engines.
- Geometry is in millimetres with an exact 2.54 mm pitch. Footprints are rigid; never scale pins independently.
- Command ownership: Auto Wire never moves parts, Auto Layout owns placement (including parts plugged into the breadboard), Clean only touches routes, Validation is read-only. Each toolbar command is one undo step.
- Validation messages should be short and actionable for students (error, warning, info).
- Match the syntax and style of the file you are editing.

## Open work

Everything in the original plan is built, including published circuits (`shared_projects`), code written from the circuit (`src/simulation/sketch-writer.js`) and goal-based builds (`src/lessons/goal-build.js`). Open engine gaps and priorities are listed in `docs/PROJECT_STATUS.md`.
