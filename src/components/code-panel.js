import { LitElement, html, css } from 'lit';

import { physicalCircuitStore } from '../physical/circuit-store.js';
import { advance, CPU_HZ } from '../simulation/avr-runner.js';
import { createRunner } from '../simulation/runners.js';
import { boardProfile, pinNumberHint, SIMULATED_BOARDS } from '../simulation/simulated-boards.js';
import { createCircuitSimulation } from '../simulation/circuit-io.js';
import { compileServerUrl, compileSketch, starterSketch } from '../simulation/compile.js';
import { writeSketch } from '../simulation/sketch-writer.js';
import { isWholeSketch } from '../ai/message-format.js';
import { faIcon } from '../utils/fa-icons.js';
import { confirmDialog, showToast } from './app-dialogs.js';
import { reloadAfterFailedLoad } from '../utils/stale-build.js';
import { logActivity } from '../persistence/activity-log.js';

// The code dock under the canvas: an editor for the Arduino sketch, Run and
// Stop, mistakes explained in plain language, the Serial Monitor and controls
// for the buttons and knobs in the circuit. Running code drives the parts on
// the canvas through the `elera-simulation-state` window event.

const SERIAL_LIMIT = 4000;
// Real-time work allowed per frame, so a slow laptop runs the program slower instead of freezing.
const FRAME_BUDGET_MS = 12;

class CodePanel extends LitElement {
    static properties = {
        lesson: { attribute: false },
        _status: { state: true },
        _problems: { state: true },
        _notice: { state: true },
        _serial: { state: true },
        _inputs: { state: true },
        _values: { state: true },
    };

    static styles = css`
        :host {
            display: flex; flex-direction: column; min-height: 0; container-type: inline-size;
            color: var(--text); background: var(--panel); border-top: 1px solid var(--panel-border);
            font-family: var(--font-ui, 'Public Sans', sans-serif);
        }
        header { display: flex; align-items: center; gap: 8px; padding: 7px 10px; border-bottom: 1px solid var(--panel-border); }
        header strong { font-size: 12.5px; }
        header .name { color: var(--text-muted); font: 11px var(--font-tech, monospace); }
        header .state { margin-left: 6px; display: inline-flex; align-items: center; gap: 6px; color: var(--text-muted); font-size: 11.5px; }
        header .state i { width: 7px; height: 7px; border-radius: 50%; background: var(--accent-sensors); }
        .spacer { flex: 1; }
        button {
            height: 30px; padding: 0 11px; display: inline-flex; align-items: center; gap: 6px;
            border: 1px solid var(--panel-border); border-radius: 4px; color: var(--text); background: transparent;
            font: 600 11.5px var(--font-ui, 'Public Sans', sans-serif); white-space: nowrap; flex-shrink: 0; cursor: pointer;
        }
        button:hover:not([disabled]) { background: var(--primary); }
        button[disabled] { opacity: .5; cursor: default; }
        button.run { color: var(--ink); background: var(--accent); border-color: var(--accent); }
        button.run:hover:not([disabled]) { background: color-mix(in srgb, var(--accent) 85%, var(--text)); }
        button.icon { width: 30px; padding: 0; justify-content: center; }
        button .fa-icon { width: 12px; height: 12px; }
        .stop-mark { width: 9px; height: 9px; border-radius: 1px; background: currentColor; }

        .body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) 290px; }
        .editor { min-width: 0; min-height: 0; overflow: hidden; background: var(--ink); }
        .editor .cm-editor { height: 100%; }
        .side { min-height: 0; overflow: auto; border-left: 1px solid var(--panel-border); padding: 10px 12px; display: flex; flex-direction: column; gap: 12px; }
        h3 { margin: 0 0 6px; color: var(--text-muted); font: 600 10px var(--font-ui, sans-serif); letter-spacing: .08em; text-transform: uppercase; }
        .hint { margin: 0; color: var(--text-muted); font-size: 12px; line-height: 1.5; }
        .notice { margin: 0; padding: 9px 10px; border: 1px solid var(--accent); border-radius: 4px; font-size: 12px; line-height: 1.5; }

        .ai-fix { margin-bottom: 8px; color: var(--ink); background: var(--accent); border-color: var(--accent); }
        .problems { margin: 0; padding: 0; list-style: none; display: grid; gap: 8px; }
        .problems li { padding: 9px 10px; border: 1px solid var(--accent-ics); border-radius: 4px; font-size: 12px; line-height: 1.5; }
        .problems button { height: 22px; padding: 0 7px; margin-bottom: 5px; color: var(--accent-ics); border-color: var(--accent-ics); }
        .problems small { display: block; margin-top: 5px; color: var(--text-muted); font: 10px/1.4 var(--font-tech, monospace); overflow-wrap: anywhere; }

        .inputs { display: grid; gap: 8px; }
        .inputs label { display: grid; gap: 4px; font-size: 12px; }
        .inputs input[type="range"] { width: 100%; accent-color: var(--accent); }
        .inputs .hold { justify-content: center; user-select: none; touch-action: none; }
        .inputs .keypad { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
        .inputs .hold.down { color: var(--ink); background: var(--accent); border-color: var(--accent); }

        .serial { flex: 1; min-height: 70px; display: flex; flex-direction: column; }
        .serial pre {
            flex: 1; min-height: 54px; margin: 0; padding: 8px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere;
            background: var(--ink); border: 1px solid var(--panel-border); border-radius: 4px;
            font: 11px/1.5 var(--font-tech, monospace);
        }
        .serial pre:empty::before { content: 'Text from Serial.println appears here.'; color: var(--text-muted); font-family: var(--font-ui, sans-serif); }

        @container (max-width: 700px) {
            .body { grid-template-columns: 1fr; grid-template-rows: minmax(120px, 1fr) auto; overflow: auto; }
            .side { border-left: 0; border-top: 1px solid var(--panel-border); max-height: 40vh; }
            header .name { display: none; }
        }
        /* In a narrow panel (a phone, or beside the lesson guide) the header keeps every button on one line by shortening labels. */
        @container (max-width: 560px) {
            header { gap: 5px; padding: 7px 8px; }
            header button { padding: 0 8px; }
            header.busy strong { display: none; }
            .long { display: none; }
            header .state { margin-left: 0; white-space: nowrap; }
        }
    `;

    constructor() {
        super();
        this.lesson = null;
        this.store = physicalCircuitStore;
        this._status = 'idle';
        this._problems = [];
        this._notice = '';
        this._serial = '';
        this._inputs = [];
        this._values = {};
        this._storeHandler = event => {
            if (event.detail?.routesOnly) return;
            this._syncFromProject();
            if (this._status === 'running') this._rewire();
        };
        // Code written outside the editor (the AI, its Undo button) shows up here at once.
        this._sketchHandler = () => this._syncFromProject();
        this._editorReady = new Promise(resolve => { this._resolveEditorReady = resolve; });
        this._inputHandler = event => {
            const { componentId, value, toggle } = event.detail || {};
            this._setValue(componentId, toggle ? (this._values[componentId] ? 0 : 1) : value);
        };
    }

    connectedCallback() {
        super.connectedCallback();
        this.store.addEventListener('change', this._storeHandler);
        this.store.addEventListener('sketch-change', this._sketchHandler);
        // A free compile server sleeps when idle; start waking it before Run is pressed.
        if (compileServerUrl()) fetch(`${compileServerUrl()}/health`).catch(() => {});
        window.addEventListener('elera-simulation-input', this._inputHandler);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this._stop();
        this.store.removeEventListener('change', this._storeHandler);
        this.store.removeEventListener('sketch-change', this._sketchHandler);
        window.removeEventListener('elera-simulation-input', this._inputHandler);
        this._view?.destroy();
        this._audio?.close();
    }

    get _starter() {
        if (this.lesson?.code) return this.lesson.code;
        const board = this.store.project.components.find(component => SIMULATED_BOARDS.includes(component.definitionId));
        return starterSketch(boardProfile(board?.definitionId)?.compileBoard);
    }

    // The project carries the sketch; a lesson supplies starter code until the student changes it.
    _projectSketch() {
        return this.store.project.properties?.sketch ?? this._starter;
    }

    get _code() {
        return this._view ? this._view.state.doc.toString() : this._projectSketch();
    }

    async firstUpdated() {
        // The editor is a large library, so it only loads when the code dock is opened.
        let modules;
        try {
            modules = await Promise.all([
                import('codemirror'), import('@codemirror/lang-cpp'), import('@codemirror/language'), import('@lezer/highlight'),
            ]);
        } catch {
            // This tab is older than the last deploy, so the editor's files are gone from the server.
            if (this.isConnected) reloadAfterFailedLoad({ notify: showToast });
            return;
        }
        const [{ EditorView, basicSetup }, { cpp }, { HighlightStyle, syntaxHighlighting }, { tags }] = modules;
        if (!this.isConnected) return;
        const colours = HighlightStyle.define([
            { tag: [tags.comment], color: 'var(--text-muted)', fontStyle: 'italic' },
            { tag: [tags.keyword, tags.typeName, tags.processingInstruction], color: '#c792ea' },
            { tag: [tags.string], color: '#c3e88d' },
            { tag: [tags.number, tags.bool], color: '#f78c6c' },
            { tag: [tags.function(tags.variableName)], color: '#82aaff' },
        ]);
        const theme = EditorView.theme({
            '&': { color: 'var(--text)', backgroundColor: 'var(--ink)', fontSize: '12.5px' },
            '.cm-content': { fontFamily: "var(--font-tech, '0xProto', monospace)", caretColor: 'var(--accent)' },
            '.cm-cursor': { borderLeftColor: 'var(--accent)' },
            '.cm-gutters': { color: 'var(--text-muted)', backgroundColor: 'var(--ink)', border: 'none' },
            '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--primary) 55%, transparent)' },
            '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--primary-hover) !important' },
            '&.cm-focused': { outline: 'none' },
        }, { dark: true });
        this._view = new EditorView({
            doc: this._projectSketch(),
            root: this.shadowRoot,
            parent: this.shadowRoot.querySelector('.editor'),
            extensions: [basicSetup, cpp(), theme, EditorView.lineWrapping, syntaxHighlighting(colours), EditorView.updateListener.of(update => {
                if (update.docChanged) this._saveSketch();
            })],
        });
        this._resolveEditorReady();
    }

    updated(changed) {
        if (changed.has('lesson')) this._syncFromProject();
    }

    // Runs on every edit, so the editor and the project never disagree.
    _saveSketch() {
        if (!this._view) return;
        const code = this._code;
        // Untouched starter code is not stored, so the next lesson shows its own starter.
        if (code !== this._projectSketch()) this.store.setSketch(code);
    }

    // Opening another project, starting a lesson or clearing the canvas swaps the code too.
    _syncFromProject() {
        if (!this._view) return;
        const next = this._projectSketch();
        if (next === this._code) return;
        this._view.dispatch({ changes: { from: 0, to: this._view.state.doc.length, insert: next } });
        this._problems = [];
    }

    // Lessons whose circuit needs no code use this to switch the simulated board on.
    run() {
        return this._run();
    }

    async _run() {
        this._stop();
        this._problems = [];
        this._notice = '';
        logActivity('run_pressed');
        const circuit = createCircuitSimulation(this.store.project);
        if (circuit.error) {
            logActivity('run_failed', { stage: 'circuit', message: circuit.error });
            this._notice = circuit.error;
            return;
        }
        // Browsers only allow sound that starts from a click.
        try { this._audio ||= new AudioContext(); } catch { /* No sound on this browser; everything else still works. */ }
        this._status = 'building';
        const result = await compileSketch(this._code, { board: circuit.compileBoard });
        if (this._status !== 'building') return;
        if (!result.hex) {
            this._status = 'idle';
            this._problems = result.problems || [];
            this._notice = result.unavailable || '';
            logActivity('run_failed', { stage: 'compile', problems: this._problems.length, first: this._problems[0]?.message || this._problems[0]?.text || null, unavailable: result.unavailable || null });
            return;
        }
        this._serialBuffer = '';
        this._serial = '';
        try {
            // Boards without a serial port (Franzininho) send Serial in software, at the speed the code asks for.
            const serialBaud = Number(/\bSerial\.begin\s*\(\s*(\d+)/.exec(this._code)?.[1]) || 9600;
            const runner = await createRunner(circuit.chip, result.hex, { serialBaud, onSerial: text => { this._serialBuffer += text.replace(/\r/g, ''); } });
            if (this._status !== 'building') return;
            this._runner = runner;
        } catch (error) {
            logActivity('run_failed', { stage: 'start', message: error.message });
            this._status = 'idle';
            this._notice = error.message;
            return;
        }
        this._circuit = circuit;
        this._inputs = circuit.inputs;
        this._values = Object.fromEntries(circuit.inputs.map(input => [input.id, this._values[input.id] ?? input.value]));
        this._status = 'running';
        logActivity('run_started', { board: circuit.compileBoard || null });
        // The code runs as written; this only warns about a pin mix-up beginners make on some boards.
        this._notice = pinNumberHint(circuit.profile, this._code) || '';
        let last = performance.now();
        const frame = now => {
            // After a pause (hidden tab, slow frame) the program resumes instead of racing to catch up.
            const elapsed = Math.min(now - last, 50);
            last = now;
            const state = advance(this._runner, this._circuit, this._values, elapsed / 1000 * CPU_HZ, FRAME_BUDGET_MS);
            window.dispatchEvent(new CustomEvent('elera-simulation-state', { detail: state.components }));
            this._playTone(state.sound);
            if (this._serialBuffer !== this._serial) {
                this._serialBuffer = this._serialBuffer.slice(-SERIAL_LIMIT);
                this._serial = this._serialBuffer;
            }
            this._frame = requestAnimationFrame(frame);
        };
        this._frame = requestAnimationFrame(frame);
    }

    _stop() {
        cancelAnimationFrame(this._frame);
        this._playTone(null);
        const wasRunning = this._status === 'running';
        if (wasRunning) logActivity('run_stopped');
        this._status = 'idle';
        this._runner = null;
        if (wasRunning) window.dispatchEvent(new CustomEvent('elera-simulation-state', { detail: null }));
    }

    // The circuit can be rewired while the program runs, like a real breadboard.
    _rewire() {
        const circuit = createCircuitSimulation(this.store.project);
        if (circuit.error) {
            this._stop();
            this._notice = circuit.error;
            return;
        }
        // An Uno program cannot keep running on a Mega: the pins sit on different parts of the chip.
        if (this._runner && circuit.chip !== this._runner.chip) {
            this._stop();
            this._notice = 'The board changed, so the program stopped. Press Run to build it for the new board.';
            return;
        }
        this._circuit = circuit;
        this._inputs = circuit.inputs;
        this._values = Object.fromEntries(circuit.inputs.map(input => [input.id, this._values[input.id] ?? input.value]));
    }

    _playTone(sound) {
        if (!this._audio) return;
        if (!this._tone) {
            if (!sound) return;
            this._tone = { oscillator: this._audio.createOscillator(), gain: this._audio.createGain() };
            this._tone.oscillator.type = 'square';
            this._tone.gain.gain.value = 0;
            this._tone.oscillator.connect(this._tone.gain).connect(this._audio.destination);
            this._tone.oscillator.start();
        }
        if (sound) this._tone.oscillator.frequency.value = sound.frequency;
        this._tone.gain.gain.value = sound ? .04 : 0;
    }

    _setValue(id, value) {
        if (id == null || !(id in this._values)) return;
        this._values = { ...this._values, [id]: Number(value) };
    }

    async _restoreStarter() {
        if (this._code !== this._starter && !(await confirmDialog({
            title: 'Go back to the starter code?',
            message: 'Your changes to the code will be replaced.',
            confirmLabel: 'Replace my code',
        }))) return;
        this._stop();
        this.store.setSketch(null);
        this._syncFromProject();
    }

    // Replaces the code with a sketch written from the wiring on the canvas.
    async _writeFromCircuit() {
        const written = writeSketch(this.store.project);
        if (written.error) {
            this._notice = written.error;
            return;
        }
        if (this._code !== this._starter && this._code !== written.code && !(await confirmDialog({
            title: 'Write new code for this circuit?',
            message: 'Your changes to the code will be replaced.',
            confirmLabel: 'Replace my code',
        }))) return;
        this._stop();
        this._notice = written.skipped.length ? `Code written. Left out: ${written.skipped.join('; ')}.` : '';
        this.store.setSketch(written.code);
        this._syncFromProject();
    }

    /**
     * Code from the AI chat: a whole sketch replaces the code, a snippet goes in at the cursor.
     * Either way it is one editor change, so Ctrl+Z takes it back.
     */
    async insertCode(code) {
        await this._editorReady;
        if (!this._view || !code) return;
        const text = String(code).replace(/\r\n/g, '\n');
        const whole = isWholeSketch(text);
        if (whole) {
            this._view.dispatch({ changes: { from: 0, to: this._view.state.doc.length, insert: `${text.trim()}\n` } });
        } else {
            const { from, to } = this._view.state.selection.main;
            const insert = text.endsWith('\n') ? text : `${text}\n`;
            this._view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true });
        }
        this._notice = whole ? 'The sketch from the AI chat replaced your code. Press Ctrl+Z to undo.' : '';
        this._view.focus();
    }

    // The Code tab's AI buttons: the chat panel opens and the same assistant answers.
    _askAi(prompt, display) {
        window.dispatchEvent(new CustomEvent('elera-ai-ask', { detail: { prompt, display, intent: 'code' } }));
    }

    _fixWithAi() {
        const problems = this._problems.map(problem => `- ${problem.line ? `Line ${problem.line}: ` : ''}${problem.detail || problem.message}`).join('\n');
        this._askAi(`My sketch does not compile. Fix it with write_sketch and tell me in one or two sentences what was wrong.\nCompiler errors:\n${problems}`,
            `Fix my code: ${this._problems.length === 1 ? 'one compile error' : `${this._problems.length} compile errors`}`);
    }

    _explainWithAi() {
        this._askAi('Explain the sketch in the Code tab for a beginner: what it does, then each section in a short list. Do not change the code.', 'Explain my code');
    }

    _goToLine(lineNumber) {
        if (!this._view || !lineNumber) return;
        const line = this._view.state.doc.line(Math.min(lineNumber, this._view.state.doc.lines));
        this._view.dispatch({ selection: { anchor: line.from, head: line.to }, scrollIntoView: true });
        this._view.focus();
    }

    _renderInput(input) {
        const value = this._values[input.id] ?? input.value;
        if (input.kind === 'button') {
            const press = down => () => this._setValue(input.id, down ? 1 : 0);
            return html`<button class="hold ${value ? 'down' : ''}" @pointerdown=${press(true)} @pointerup=${press(false)}
                @pointerleave=${press(false)} @pointercancel=${press(false)}
                @keydown=${event => { if (event.key === ' ' || event.key === 'Enter') this._setValue(input.id, 1); }}
                @keyup=${() => this._setValue(input.id, 0)}>Hold to ${input.action || `press ${input.label}`}</button>`;
        }
        if (input.kind === 'keypad') {
            const press = key => () => this._setValue(input.id, key);
            return html`<div class="keypad" role="group" aria-label=${input.label}>${[...input.keys].map((label, index) => html`
                <button class="hold ${value === index + 1 ? 'down' : ''}" aria-label="Key ${label}" @pointerdown=${press(index + 1)} @pointerup=${press(0)}
                    @pointerleave=${press(0)} @pointercancel=${press(0)}
                    @keydown=${event => { if (event.key === ' ' || event.key === 'Enter') this._setValue(input.id, index + 1); }}
                    @keyup=${press(0)}>${label}</button>`)}</div>`;
        }
        if (input.kind === 'switch') {
            return html`<button class="hold ${value ? 'down' : ''}" aria-pressed=${Boolean(value)}
                @click=${() => this._setValue(input.id, value ? 0 : 1)}>Flip ${input.label} (now ${value ? 'right' : 'left'})</button>`;
        }
        const shown = input.range ? `${Math.round(input.range[0] + value * (input.range[1] - input.range[0]))}${input.unit}` : `${Math.round(value * 100)}%`;
        return html`<label>${input.label}: ${shown}
            <input type="range" min="0" max="1" step="0.01" .value=${String(value)}
                @input=${event => this._setValue(input.id, event.currentTarget.value)} /></label>`;
    }

    render() {
        const running = this._status === 'running';
        const building = this._status === 'building';
        return html`
            <header class=${running || building ? 'busy' : ''}>
                <strong>Code</strong>
                <span class="name">${this.lesson ? `${this.lesson.id}.ino` : 'sketch.ino'}</span>
                ${running ? html`<span class="state" role="status"><i></i><span>Running<span class="long"> on the Arduino</span></span></span>` : ''}
                ${building ? html`<span class="state" role="status">Building<span class="long">&nbsp;your code</span>…</span>` : ''}
                <span class="spacer"></span>
                <button @click=${this._writeFromCircuit} title="Write code that matches the parts and wires on the canvas">${faIcon('wand')} <span>Write code<span class="long"> for my circuit</span></span></button>
                <button @click=${this._explainWithAi} title="Ask Elera AI to explain this code">${faIcon('wand')} <span>Explain</span></button>
                <button @click=${this._restoreStarter} title="Replace the code with the starter code">${faIcon('rotateLeft')} <span>Starter<span class="long"> code</span></span></button>
                ${running
                    ? html`<button @click=${this._stop}><span class="stop-mark"></span> Stop</button>`
                    : html`<button class="run" ?disabled=${building} @click=${this._run}>${faIcon('play')} Run</button>`}
                <button class="icon" @click=${() => this.dispatchEvent(new CustomEvent('close'))} title="Close the code panel" aria-label="Close the code panel">${faIcon('xmark')}</button>
            </header>
            <div class="body">
                <div class="editor"></div>
                <div class="side">
                    ${this._notice ? html`<p class="notice" role="alert">${this._notice}</p>` : ''}
                    ${this._problems.length ? html`
                        <section>
                            <h3>${this._problems.length === 1 ? 'One thing to fix' : `${this._problems.length} things to fix`}</h3>
                            <button class="ai-fix" @click=${this._fixWithAi} title="Ask Elera AI to fix the code">${faIcon('wand')} Fix with AI</button>
                            <ul class="problems" role="alert">
                                ${this._problems.map(problem => html`<li>
                                    ${problem.line ? html`<button @click=${() => this._goToLine(problem.line)}>Line ${problem.line}</button><br />` : ''}
                                    ${problem.message}
                                    <small>Compiler said: ${problem.detail}</small>
                                </li>`)}
                            </ul>
                        </section>` : ''}
                    ${running && this._inputs.length ? html`
                        <section>
                            <h3>Try your circuit</h3>
                            <div class="inputs">${this._inputs.map(input => this._renderInput(input))}</div>
                        </section>` : ''}
                    ${!running && !building && !this._problems.length && !this._notice ? html`
                        <p class="hint">Press Run to start the code on the Arduino in your circuit. LEDs light up, servos turn and buzzers sound, just like the real parts.</p>` : ''}
                    <section class="serial">
                        <h3>Serial Monitor</h3>
                        <pre aria-live="off">${this._serial}</pre>
                    </section>
                </div>
            </div>
        `;
    }
}

customElements.define('code-panel', CodePanel);
