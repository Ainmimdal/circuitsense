import { LitElement, html, css } from 'lit';
import { faIcon } from '../utils/fa-icons.js';
import { TOUR_STEPS, buildTourScenes } from '../onboarding/tour.js';
import './circuit-canvas.js';

const EASE_OUT = 'cubic-bezier(.2, .9, .25, 1)';

// How long each picture of a step stays up; the last one holds a little longer.
const FRAME_MS = { place: 1600, wire: 1700, tidy: 2600, learn: 1300, code: 1000 };
const HOLD_LAST_MS = { place: 2200, wire: 2600, tidy: 3000, learn: 2400, code: 1000 };

const TOOLS = {
    autoWire: { icon: 'bolt', label: 'Auto Wire' },
    clean: { icon: 'wrench', label: 'Clean' },
};

/**
 * A short, skippable first-run tour. Every picture is a real project drawn by
 * the app's own canvas; a step plays by switching between real project states
 * (before and after Auto Wire, messy wires and Clean's result, lesson steps,
 * a running sketch). Nothing advances to the next step on its own.
 */
class OnboardingTour extends LitElement {
    static properties = {
        open: { type: Boolean, reflect: true },
        _step: { state: true },
        _frame: { state: true },
        _closing: { state: true },
    };

    static styles = css`
      :host { display: contents; }
      :host(:not([open])) .backdrop { display: none; }

      .backdrop {
        position: fixed;
        inset: 0;
        z-index: 2000;
        display: grid;
        place-items: center;
        padding: 12px;
        background: color-mix(in srgb, var(--ink) 72%, transparent);
        backdrop-filter: blur(3px);
        -webkit-backdrop-filter: blur(3px);
      }

      .dialog {
        position: relative;
        width: min(700px, 100%);
        max-height: calc(100vh - 24px);
        max-height: calc(100dvh - 24px);
        overflow: auto;
        color: var(--text);
        background: var(--panel);
        border: 1px solid var(--panel-border);
        border-radius: 10px;
        box-shadow: 0 30px 80px color-mix(in srgb, #000 55%, transparent);
        font-family: var(--font-ui, 'Public Sans', sans-serif);
      }
      .dialog:focus { outline: none; }

      .stage-wrap {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        background: var(--ink);
        border-bottom: 1px solid var(--panel-border);
      }
      .stage-wrap.with-code { grid-template-columns: minmax(0, 1fr) 232px; }
      circuit-canvas { display: block; height: clamp(200px, 40vw, 290px); }

      .sketch {
        display: flex;
        flex-direction: column;
        min-width: 0;
        border-left: 1px solid var(--panel-border);
        background: var(--panel);
      }
      .sketch-head {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 8px 10px;
        border-bottom: 1px solid var(--panel-border);
        color: var(--text-muted);
        font-size: 11px;
      }
      .sketch-head .fa-icon { width: 12px; height: 12px; }
      .run-row { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-top: 1px solid var(--panel-border); }
      .run-state { color: var(--accent-sensors, var(--text-muted)); font-size: 11px; }
      .run {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 22px;
        padding: 0 9px;
        color: var(--ink);
        background: var(--accent);
        border-radius: 4px;
        font: 700 10px/1 var(--font-ui, 'Public Sans', sans-serif);
      }
      .run .fa-icon { width: 10px; height: 10px; fill: currentColor; }
      pre {
        flex: 1 1 auto;
        margin: 0;
        padding: 10px;
        overflow: auto;
        color: var(--text);
        font: 10.5px/1.55 var(--font-tech, '0xProto', monospace);
        white-space: pre;
      }
      pre .kw { color: #569cd6; }
      pre .fn { color: #dcdcaa; }
      pre .num { color: #b5cea8; }
      pre .cm { color: var(--text-muted); }

      .caption {
        display: flex;
        align-items: center;
        gap: 8px;
        min-height: 34px;
        padding: 6px 16px;
        color: var(--text-muted);
        background: var(--panel);
        border-bottom: 1px solid var(--panel-border);
        font-size: 12px;
        line-height: 1.35;
      }
      .tool {
        flex: 0 0 auto;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 22px;
        padding: 0 8px;
        color: var(--text);
        background: var(--primary-hover);
        border: 1px solid var(--accent);
        border-radius: 4px;
        font: 600 10.5px/1 var(--font-ui, 'Public Sans', sans-serif);
      }
      .tool .fa-icon { width: 11px; height: 11px; }
      .caption-text { min-width: 0; }

      .close {
        position: absolute;
        top: 10px;
        right: 10px;
        z-index: 3;
        width: 30px;
        height: 30px;
        display: grid;
        place-items: center;
        color: var(--text-muted);
        background: color-mix(in srgb, var(--panel) 82%, transparent);
        border: 1px solid var(--panel-border);
        border-radius: 6px;
        cursor: pointer;
      }
      .close:hover { color: var(--text); background: var(--primary); }

      .copy { padding: 18px 26px 6px; min-height: 120px; }
      .kicker { margin: 0 0 6px; color: var(--accent); font-size: 11px; font-weight: 700; }
      h2 { margin: 0 0 8px; font-size: 19px; line-height: 1.25; letter-spacing: -.2px; }
      .body { margin: 0; max-width: 58ch; color: color-mix(in srgb, var(--text) 82%, var(--text-muted)); font-size: 13.5px; line-height: 1.55; }

      .wire-check { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; margin-top: 12px; }
      .segmented { display: inline-flex; padding: 2px; background: var(--ink); border: 1px solid var(--panel-border); border-radius: 6px; }
      .segmented button {
        height: 26px;
        padding: 0 12px;
        color: var(--text-muted);
        background: transparent;
        border: 0;
        border-radius: 4px;
        font: 600 11px/1 var(--font-ui, 'Public Sans', sans-serif);
        cursor: pointer;
      }
      .segmented button[aria-pressed='true'] { color: var(--text); background: var(--primary-hover); }

      .footer {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 14px 18px 16px 26px;
      }
      .progress { display: flex; gap: 5px; flex: 1 1 auto; justify-content: center; }
      .progress button {
        position: relative;
        width: 26px;
        height: 14px;
        padding: 0;
        background: transparent;
        border: 0;
        cursor: pointer;
      }
      .progress button::before {
        content: '';
        position: absolute;
        left: 0;
        right: 0;
        top: 5px;
        height: 4px;
        border-radius: 2px;
        background: var(--panel-border);
      }
      .progress button::after {
        content: '';
        position: absolute;
        left: 0;
        top: 5px;
        height: 4px;
        width: 100%;
        border-radius: 2px;
        background: var(--accent);
        transform: scaleX(0);
        transform-origin: left center;
        transition: transform 420ms cubic-bezier(.2, .9, .25, 1);
      }
      .progress button.reached::after { transform: scaleX(1); }

      .btn {
        height: 34px;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 0 14px;
        color: var(--text);
        background: transparent;
        border: 1px solid var(--panel-border);
        border-radius: 5px;
        font: 600 12px/1 var(--font-ui, 'Public Sans', sans-serif);
        cursor: pointer;
        white-space: nowrap;
      }
      .btn:hover { background: var(--primary); border-color: var(--primary-hover); }
      .btn.primary { color: var(--ink); background: var(--accent); border-color: var(--accent); }
      .btn.primary:hover { background: color-mix(in srgb, var(--accent) 86%, #fff); }
      .btn.link { padding: 0 6px; color: var(--text-muted); border-color: transparent; }
      .btn.link:hover { color: var(--text); background: transparent; text-decoration: underline; }
      .btn[hidden] { display: none; }
      .actions { display: flex; gap: 8px; }
      button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

      @media (max-width: 560px) {
        .stage-wrap.with-code { grid-template-columns: minmax(0, 1fr); }
        .sketch { border-left: 0; border-top: 1px solid var(--panel-border); }
        pre { max-height: 120px; }
        circuit-canvas { height: 180px; }
        .copy { padding: 14px 18px 4px; min-height: 0; }
        h2 { font-size: 17px; }
        .body { font-size: 13px; }
        .footer { flex-wrap: wrap; padding: 12px 14px 14px; }
        .progress { order: -1; flex-basis: 100%; }
        .actions { margin-left: auto; }
      }
    `;

    constructor() {
        super();
        this.open = false;
        this._step = 0;
        this._frame = 0;
        this._closing = false;
        this._scenes = null;
        this._reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
        this._onKeyDown = event => this._handleKey(event);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        clearTimeout(this._frameTimer);
        document.removeEventListener('keydown', this._onKeyDown, true);
    }

    willUpdate(changed) {
        // Built once, with the same Auto Wire, Clean and lesson code the app uses.
        if (changed.has('open') && this.open && !this._scenes) {
            try {
                this._scenes = buildTourScenes();
            } catch (error) {
                console.warn('[Elera] Tour pictures could not be built:', error);
                this._scenes = {};
            }
        }
    }

    updated(changed) {
        if (changed.has('open')) {
            if (this.open) this._enter();
            else if (changed.get('open')) this._leave();
        }
        if (this.open && !changed.has('open') && changed.has('_step') && changed.get('_step') !== undefined) this._showStep(changed.get('_step'));
    }

    // ---- Opening and closing ------------------------------------------------

    _enter() {
        this._step = 0;
        this._closing = false;
        this._returnFocus = this._activeElementDeep();
        this._reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
        document.addEventListener('keydown', this._onKeyDown, true);
        this._play();
        this.updateComplete.then(() => {
            const backdrop = this.renderRoot.querySelector('.backdrop');
            const dialog = this.renderRoot.querySelector('.dialog');
            if (!this._reduced) {
                backdrop.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
                dialog.animate([
                    { opacity: 0, transform: 'translateY(18px) scale(.965)' },
                    { opacity: 1, transform: 'none' },
                ], { duration: 520, easing: EASE_OUT });
            }
            this.renderRoot.querySelector('.next')?.focus({ preventScroll: true });
        });
    }

    _leave() {
        clearTimeout(this._frameTimer);
        document.removeEventListener('keydown', this._onKeyDown, true);
        this._returnFocus?.focus?.({ preventScroll: true });
    }

    async _close(reason = 'skip') {
        if (this._closing) return;
        this._closing = true;
        clearTimeout(this._frameTimer);
        const backdrop = this.renderRoot.querySelector('.backdrop');
        const dialog = this.renderRoot.querySelector('.dialog');
        if (!this._reduced && backdrop && dialog) {
            const fade = backdrop.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'ease-in', fill: 'forwards' });
            dialog.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(10px) scale(.98)' }],
                { duration: 200, easing: 'ease-in', fill: 'forwards' });
            await fade.finished.catch(() => {});
            backdrop.getAnimations().forEach(animation => animation.cancel());
            dialog.getAnimations().forEach(animation => animation.cancel());
        }
        this.dispatchEvent(new CustomEvent('close', { detail: { reason, step: this._step } }));
    }

    _activeElementDeep() {
        let active = document.activeElement;
        while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
        return active;
    }

    _handleKey(event) {
        if (!this.open || this._closing) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            this._close('skip');
        } else if (event.key === 'ArrowRight' && !this._isTyping(event)) {
            event.preventDefault();
            this._go(this._step + 1);
        } else if (event.key === 'ArrowLeft' && !this._isTyping(event)) {
            event.preventDefault();
            this._go(this._step - 1);
        } else if (event.key === 'Tab') {
            this._trapFocus(event);
        }
    }

    _isTyping(event) {
        return event.composedPath().some(node => node instanceof HTMLElement && (node.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName)));
    }

    _trapFocus(event) {
        const focusable = [...this.renderRoot.querySelectorAll('.dialog button:not([hidden])')];
        if (!focusable.length) return;
        const current = this.renderRoot.activeElement;
        const index = focusable.indexOf(current);
        const next = event.shiftKey ? (index <= 0 ? focusable.length - 1 : index - 1) : (index === focusable.length - 1 ? 0 : index + 1);
        event.preventDefault();
        focusable[next].focus();
    }

    // ---- Moving between steps and pictures ------------------------------------

    _go(step) {
        if (step >= TOUR_STEPS.length) {
            this._close('finish');
            return;
        }
        this._step = Math.max(0, Math.min(TOUR_STEPS.length - 1, step));
    }

    _showStep(previous) {
        const direction = this._step > previous ? 1 : -1;
        const copy = this.renderRoot.querySelector('.copy');
        if (copy && !this._reduced) {
            copy.animate([
                { opacity: 0, transform: `translateX(${direction * 14}px)` },
                { opacity: 1, transform: 'none' },
            ], { duration: 340, easing: EASE_OUT });
        }
        this._play();
    }

    _scene() {
        return this._scenes?.[TOUR_STEPS[this._step].id] || null;
    }

    // Steps through the real project states of the current step, then starts
    // over. With reduced motion the step shows its finished picture and stays.
    _play() {
        clearTimeout(this._frameTimer);
        const frames = this._scene()?.frames || [];
        if (this._reduced || frames.length < 2) {
            this._frame = Math.max(0, frames.length - 1);
            return;
        }
        this._frame = 0;
        this._schedule();
    }

    _schedule() {
        const id = TOUR_STEPS[this._step].id;
        const frames = this._scene()?.frames || [];
        const last = this._frame >= frames.length - 1;
        this._frameTimer = setTimeout(() => {
            if (!this.open || this._closing) return;
            this._frame = last ? 0 : this._frame + 1;
            this._schedule();
        }, last ? HOLD_LAST_MS[id] : FRAME_MS[id]);
    }

    // The Messy / Tidy switch stops the loop so the student can compare at their own pace.
    _chooseWireView(view) {
        clearTimeout(this._frameTimer);
        const index = (this._scene()?.frames || []).findIndex(frame => frame.view === view);
        if (index >= 0) this._frame = index;
    }

    // ---- Rendering ----------------------------------------------------------

    render() {
        if (!this.open) return '';
        const step = TOUR_STEPS[this._step];
        const last = this._step === TOUR_STEPS.length - 1;
        const scene = this._scene();
        const frame = scene?.frames[Math.min(this._frame, scene.frames.length - 1)];
        return html`
          <div class="backdrop" @click=${event => { if (event.target === event.currentTarget) this._close('skip'); }}>
            <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body" tabindex="-1">
              ${scene && frame ? this._renderPicture(scene, frame) : ''}
              <button class="close" @click=${() => this._close('skip')} aria-label="Close the tour" title="Close (Esc)">${faIcon('xmark')}</button>
              <div class="copy" aria-live="polite">
                <p class="kicker">${this._step === 0 ? 'Welcome to Elera · ' : ''}Step ${this._step + 1} of ${TOUR_STEPS.length}</p>
                <h2 id="tour-title">${step.title}</h2>
                <p class="body" id="tour-body">${step.body}</p>
                ${step.id === 'tidy' && frame ? this._renderWireCheck(frame) : ''}
              </div>
              <div class="footer">
                <button class="btn link" ?hidden=${last} @click=${() => this._close('skip')}>Skip tour</button>
                <div class="progress" role="group" aria-label="Tour steps">
                  ${TOUR_STEPS.map((item, index) => html`
                    <button class=${index <= this._step ? 'reached' : ''} @click=${() => this._go(index)}
                      aria-label="Step ${index + 1}: ${item.title}" aria-current=${index === this._step ? 'step' : 'false'}></button>`)}
                </div>
                <div class="actions">
                  <button class="btn" ?hidden=${this._step === 0} @click=${() => this._go(this._step - 1)}>${faIcon('arrowLeft')} Back</button>
                  ${last
                    ? html`<button class="btn" @click=${() => this._close('lessons')}>${faIcon('graduation')} Try a lesson</button>
                        <button class="btn primary next" @click=${() => this._close('finish')}>Start building</button>`
                    : html`<button class="btn primary next" @click=${() => this._go(this._step + 1)}>Next ${faIcon('arrowRight')}</button>`}
                </div>
              </div>
            </div>
          </div>
        `;
    }

    // The picture is the app's own canvas in preview mode; the caption and the
    // sketch beside it are ordinary UI around the picture, never drawn on it.
    _renderPicture(scene, frame) {
        const tool = TOOLS[frame.tool];
        return html`
          <div class="stage-wrap ${scene.code ? 'with-code' : ''}">
            <circuit-canvas preview role="img" aria-label=${frame.caption || 'Example circuit'}
              .previewProject=${frame.project} .fitProject=${scene.fit} .fitBounds=${scene.bounds} .highlight=${frame.highlight || null}
              .previewSimulation=${frame.simulation || null}></circuit-canvas>
            ${scene.code ? html`
              <div class="sketch" aria-hidden="true">
                <div class="sketch-head">${faIcon('fileLines')} sketch.ino</div>
                <pre>${scene.code.split('\n').map(line => html`${highlightLine(line)}\n`)}</pre>
                <div class="run-row"><span class="run">${faIcon('play')} Run</span><span class="run-state">Running</span></div>
              </div>` : ''}
          </div>
          <div class="caption" aria-hidden="true">
            ${tool ? html`<span class="tool">${faIcon(tool.icon)} ${tool.label}</span>` : ''}
            <span class="caption-text">${frame.caption}</span>
          </div>
        `;
    }

    _renderWireCheck(frame) {
        return html`
          <div class="wire-check">
            <div class="segmented" role="group" aria-label="Compare wiring">
              <button aria-pressed=${frame.view === 'messy'} @click=${() => this._chooseWireView('messy')}>Messy</button>
              <button aria-pressed=${frame.view === 'tidy'} @click=${() => this._chooseWireView('tidy')}>Tidy (after Clean)</button>
            </div>
          </div>
        `;
    }
}

// Just enough colouring for the lesson sketch: keywords, calls, numbers, comments.
function highlightLine(line) {
    const at = line.indexOf('//');
    const code = at >= 0 ? line.slice(0, at) : line;
    const parts = code.split(/(\b(?:void|HIGH|LOW|const|int)\b|\b(?:loop|setup|digitalWrite|pinMode|delay)\b|\b\d+\b)/);
    return html`${parts.map(part => {
        if (/^(void|HIGH|LOW|const|int)$/.test(part)) return html`<span class="kw">${part}</span>`;
        if (/^(loop|setup|digitalWrite|pinMode|delay)$/.test(part)) return html`<span class="fn">${part}</span>`;
        if (/^\d+$/.test(part)) return html`<span class="num">${part}</span>`;
        return part;
    })}${at >= 0 ? html`<span class="cm">${line.slice(at)}</span>` : ''}`;
}

if (!customElements.get('onboarding-tour')) customElements.define('onboarding-tour', OnboardingTour);
