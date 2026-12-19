import { LitElement, html, css } from 'lit';
import { listLessons } from '../lessons/catalog.js';
import { GOAL_OUTPUTS, GOAL_SENSORS } from '../lessons/goal-build.js';
import { lessonSteps } from '../physical/lessons.js';
import { billOfMaterials } from './lesson-guide.js';
import { faIcon } from '../utils/fa-icons.js';
import './circuit-canvas.js';

// Lesson picker: the course on the left, the selected lesson's finished
// circuit and facts on the right. Emits `start-lesson` with { lessonId }, { current: true }
// or { goal: { sensor, output }, guided } for a circuit built from the student's own idea.

let lessonCache = null;
function lessons() {
    lessonCache ||= listLessons().map(lesson => {
        const target = lesson.build();
        return {
            lesson,
            target,
            steps: lessonSteps(target, lesson).length,
            wires: target.wires.length,
            parts: billOfMaterials(target).filter(([label]) => label !== 'Jumper wires'),
        };
    });
    return lessonCache;
}

class LessonsModal extends LitElement {
    static properties = {
        open: { type: Boolean, reflect: true },
        canGuideCurrent: { type: Boolean },
        completed: { type: Array },
        skipped: { type: Array },
        _selected: { state: true },
    };

    static styles = css`
        :host {
            position: fixed;
            inset: 0;
            z-index: 1000;
            display: none;
            align-items: center;
            justify-content: center;
            padding: 24px;
            background: color-mix(in srgb, #000 62%, transparent);
            font-family: var(--font-ui);
        }
        :host([open]) { display: flex; }

        .sheet {
            width: min(1160px, 100%);
            height: min(720px, 100%);
            display: grid;
            grid-template-columns: 280px 1fr;
            overflow: hidden;
            color: var(--text);
            background: var(--ink);
            border: 1px solid var(--panel-border);
            border-radius: 6px;
            box-shadow: 0 24px 64px rgb(0 0 0 / .5); /* taste-skill-ignore: a dialog floats */
        }

        /* Course column */
        .course { display: flex; flex-direction: column; min-height: 0; background: var(--panel); border-right: 1px solid var(--panel-border); }
        .course header { padding: 22px 20px 14px; }
        h2 { margin: 0; font-size: 20px; font-weight: 700; letter-spacing: -.01em; }
        .progress { margin: 6px 0 0; color: var(--text-muted); font-size: 13px; }
        .progress b { color: var(--text); font: 600 13px var(--font-tech); }
        ol { flex: 1; margin: 0; padding: 0 10px 10px; overflow: auto; list-style: none; }
        .row {
            display: grid;
            grid-template-columns: 1fr auto;
            align-items: baseline;
            gap: 2px 12px;
            width: 100%;
            padding: 11px 10px;
            color: var(--text-muted);
            text-align: left;
            font: inherit;
            background: transparent;
            border: 0;
            border-radius: 4px;
            cursor: pointer;
        }
        .row:hover { background: var(--primary); }
        .row:focus-visible { outline: 1px solid var(--accent); outline-offset: -1px; }
        .row .name { justify-self: start; color: var(--text); font-size: 14px; font-weight: 600; padding-bottom: 3px; border-bottom: 1px solid transparent; }
        .row[aria-current="true"] { background: var(--primary); }
        .row[aria-current="true"] .name { border-bottom-color: var(--accent); }
        .row .meta { grid-column: 1; font-size: 12px; }
        .row .state { grid-row: 1; grid-column: 2; font-size: 12px; }
        .row .state.built { color: var(--accent); }
        .group { padding: 14px 10px 4px; color: var(--text-muted); font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; }
        .group:first-child { padding-top: 2px; }
        .guide { margin: 0 10px 12px; padding: 12px 10px; border-top: 1px solid var(--panel-border); }
        .guide button {
            display: flex;
            align-items: center;
            gap: 8px;
            width: 100%;
            padding: 0;
            color: var(--text);
            background: none;
            border: 0;
            font: 600 13px var(--font-ui);
            cursor: pointer;
        }
        .guide button:hover:not([disabled]) { color: var(--accent); }
        .guide button[disabled] { color: var(--text-muted); cursor: default; }
        .idea label { display: grid; gap: 3px; margin: 8px 0 0; color: var(--text-muted); font-size: 12px; }
        .idea select {
            width: 100%; padding: 6px 8px; color: var(--text); background: var(--ink);
            border: 1px solid var(--panel-border); border-radius: 4px; font: 13px var(--font-ui);
        }
        .idea select:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
        .idea .actions { display: flex; gap: 14px; margin-top: 10px; }
        .idea .actions button { width: auto; }
        .guide p { margin: 4px 0 0 22px; color: var(--text-muted); font-size: 12px; line-height: 1.45; }

        /* Detail */
        .detail { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) 320px; min-height: 0; }
        .close {
            position: absolute;
            top: 14px;
            right: 14px;
            z-index: 1;
            width: 32px;
            height: 32px;
            display: grid;
            place-items: center;
            color: var(--text-muted);
            background: transparent;
            border: 0;
            border-radius: 4px;
            cursor: pointer;
        }
        .close:hover { color: var(--text); background: var(--primary); }
        circuit-canvas { min-height: 0; height: 100%; }
        .facts { display: flex; flex-direction: column; min-height: 0; overflow: auto; padding: 56px 28px 24px; border-left: 1px solid var(--panel-border); }
        h3 { margin: 0; font-size: 26px; font-weight: 700; letter-spacing: -.02em; line-height: 1.1; }
        .goal { margin: 8px 0 0; font-size: 15px; line-height: 1.5; }
        .learn { margin: 10px 0 0; color: var(--text-muted); font-size: 13px; line-height: 1.5; }
        .numbers { display: flex; gap: 24px; margin: 18px 0 0; }
        .numbers div { color: var(--text-muted); font-size: 12px; }
        .numbers b { display: block; color: var(--text); font: 600 20px/1.2 var(--font-tech); }
        .facts h4 { margin: 24px 0 6px; color: var(--text-muted); font-size: 12px; font-weight: 600; }
        .parts { margin: 0; padding: 0; list-style: none; font-size: 13px; line-height: 1.75; }
        .parts span { display: inline-block; min-width: 24px; color: var(--text-muted); font-family: var(--font-tech); }
        .start {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            height: 40px;
            margin-top: auto;
            flex: 0 0 auto;
            color: #1a1a1a;
            background: var(--accent);
            border: 0;
            border-radius: 4px;
            font: 700 14px var(--font-ui);
            cursor: pointer;
            transition: background .15s ease;
        }
        .start:hover { background: color-mix(in srgb, var(--accent) 86%, #fff); }
        .start:active { transform: translateY(1px); }
        .start:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }

        /* Small screens: one scrolling column. Lessons become a swipeable row at the top,
           the chosen lesson follows, and the build-your-own options come last. */
        @media (max-width: 860px) {
            :host { padding: 0; }
            .sheet { height: 100%; display: flex; flex-direction: column; overflow: auto; border-radius: 0; }
            .course { display: contents; }
            .course header { order: 1; padding: 16px 56px 10px 16px; }
            ol { order: 2; flex: 0 0 auto; display: flex; gap: 6px; padding: 0 16px 12px; overflow-x: auto; overflow-y: hidden; border-bottom: 1px solid var(--panel-border); }
            ol li { flex: 0 0 auto; }
            .group { display: none; }
            .row { width: auto; min-width: 132px; padding: 9px 10px; border: 1px solid var(--panel-border); }
            .detail { order: 3; display: block; flex: 0 0 auto; }
            .guide { order: 4; margin: 0 16px; padding: 14px 0; }
            .guide.idea { border-top: 0; }
            .close { position: fixed; top: 10px; right: 10px; }
            circuit-canvas { display: block; height: clamp(220px, 42vw, 360px); }
            .facts { padding: 16px; border-left: 0; overflow: visible; }
            .start { margin-top: 20px; }
        }
    `;

    constructor() {
        super();
        this.open = false;
        this.canGuideCurrent = false;
        this.completed = [];
        this.skipped = [];
        this._selected = null;
        this._keyHandler = event => { if (this.open && event.key === 'Escape') this._close(); };
        this.addEventListener('click', () => this._close());
    }

    connectedCallback() {
        super.connectedCallback();
        window.addEventListener('keydown', this._keyHandler);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        window.removeEventListener('keydown', this._keyHandler);
    }

    willUpdate(changed) {
        // Open on the first lesson the student has not built yet (or said they already know).
        if (changed.has('open') && this.open) {
            const seen = [...this.completed, ...(this.skipped || [])];
            this._selected = (lessons().find(item => !seen.includes(item.lesson.id)) || lessons()[0]).lesson.id;
        }
    }

    _close() {
        this.dispatchEvent(new CustomEvent('close'));
    }

    _start(detail) {
        this.dispatchEvent(new CustomEvent('start-lesson', { detail }));
    }

    _startGoal(event, guided) {
        const form = event.target.closest('form');
        this._start({ goal: { sensor: form.sensor.value, output: form.output.value }, guided });
    }

    _onListKey(event) {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        const ids = lessons().map(item => item.lesson.id);
        const next = ids[Math.max(0, Math.min(ids.length - 1, ids.indexOf(this._selected) + (event.key === 'ArrowDown' ? 1 : -1)))];
        this._selected = next;
        this.updateComplete.then(() => this.renderRoot.querySelector(`[data-id="${next}"]`)?.focus());
    }

    render() {
        if (!this.open) return '';
        const all = lessons();
        const item = all.find(entry => entry.lesson.id === this._selected) || all[0];
        const { lesson } = item;
        const built = all.filter(entry => this.completed.includes(entry.lesson.id)).length;
        return html`
            <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="lessons-title"
                @click=${event => event.stopPropagation()}>
                <section class="course">
                    <header>
                        <h2 id="lessons-title">Lessons</h2>
                        <p class="progress"><b>${built}</b> of <b>${all.length}</b> circuits built</p>
                    </header>
                    <ol @keydown=${this._onListKey}>
                        ${all.map((entry, index) => {
                            const done = this.completed.includes(entry.lesson.id);
                            // "Start here" lessons come first, under their own heading, then the projects.
                            const group = entry.lesson.level === 'Start here' ? 'Start here' : 'Projects';
                            const heading = index === 0 || (all[index - 1].lesson.level === 'Start here') !== (group === 'Start here');
                            return html`${heading ? html`<li class="group" aria-hidden="true">${group}</li>` : ''}<li>
                                <button class="row" data-id=${entry.lesson.id} aria-current=${entry === item ? 'true' : 'false'}
                                    @click=${() => { this._selected = entry.lesson.id; }}
                                    @dblclick=${() => this._start({ lessonId: entry.lesson.id })}>
                                    <span class="name">${entry.lesson.title}</span>
                                    <span class="meta">${entry.lesson.level === 'Start here' ? 'No experience needed' : entry.lesson.level} · ${entry.lesson.minutes} min</span>
                                    <span class="state ${done ? 'built' : ''}">${done ? 'Built' : ''}</span>
                                </button>
                            </li>`;
                        })}
                    </ol>
                    <form class="guide idea" @submit=${event => event.preventDefault()}>
                        <strong>${faIcon('wand')} Build my own idea</strong>
                        <label>When <select name="sensor">${GOAL_SENSORS.map(item => html`<option value=${item.id}>${item.label}</option>`)}</select></label>
                        <label>then <select name="output">${GOAL_OUTPUTS.map(item => html`<option value=${item.id}>${item.label}</option>`)}</select></label>
                        <div class="actions">
                            <button type="button" @click=${event => this._startGoal(event, true)}>${faIcon('listCheck')} Guide me</button>
                            <button type="button" @click=${event => this._startGoal(event, false)}>${faIcon('arrowRight')} Just build it</button>
                        </div>
                    </form>
                    <div class="guide">
                        <button ?disabled=${!this.canGuideCurrent} @click=${() => this._start({ current: true })}>
                            ${faIcon('listCheck')} Guide me through my circuit
                        </button>
                        <p>${this.canGuideCurrent
                            ? 'Turns the circuit on your canvas into the same steps.'
                            : 'Put a circuit on the canvas first, then rebuild it step by step.'}</p>
                    </div>
                </section>

                <section class="detail" aria-live="polite">
                    <button class="close" @click=${this._close} aria-label="Close lessons">${faIcon('xmark')}</button>
                    <circuit-canvas preview role="img" aria-label=${`The finished ${item.lesson.title} circuit`} .previewProject=${item.target}></circuit-canvas>
                    <div class="facts">
                        <h3>${lesson.title}</h3>
                        <p class="goal">${lesson.goal}</p>
                        <p class="learn">You will learn: ${lesson.concepts.join(' · ')}</p>
                        <div class="numbers">
                            <div><b>${item.steps}</b>steps</div>
                            <div><b>${item.wires}</b>wires</div>
                            <div><b>${lesson.minutes}</b>minutes</div>
                        </div>
                        <h4>Parts</h4>
                        <ul class="parts">${item.parts.map(([label, count]) => html`<li><span>${count}</span>${label}</li>`)}</ul>
                        <button class="start" @click=${() => this._start({ lessonId: lesson.id })}>
                            ${this.completed.includes(lesson.id) ? 'Build it again' : 'Start lesson'} ${faIcon('arrowRight')}
                        </button>
                    </div>
                </section>
            </div>
        `;
    }
}

customElements.define('lessons-modal', LessonsModal);
