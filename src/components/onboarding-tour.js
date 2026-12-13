import { LitElement, html, svg, css } from 'lit';
import { faIcon } from '../utils/fa-icons.js';
import {
    PARTS, SCENE, STAGE, TOUR_STEPS, WIRES, easeInOutCubic, holePoint, lerpPolyline, polylineCrossesRect,
    polylineCrossings, polylinePath,
} from '../onboarding/tour.js';

const EASE_OUT = 'cubic-bezier(.2, .9, .25, 1)';
const EASE_SPRING = 'cubic-bezier(.34, 1.56, .64, 1)';
const WIRE_RADIUS = 5;
const CANCELLED = Symbol('cancelled');

const SKETCH = [
    'void loop() {',
    '  digitalWrite(13, HIGH);',
    '  delay(500);',
    '  digitalWrite(13, LOW);',
    '  delay(500);',
    '}',
];

const LESSON_STEPS = ['Place the LED', 'Add the resistor', 'Connect the wires'];

const MESSY_CROSSINGS = polylineCrossings(WIRES.map(wire => wire.messy));
const MESSY_OVER_PART = WIRES.some(wire => polylineCrossesRect(wire.messy, PARTS.led.body));

/**
 * A short, skippable first-run tour. Each step plays a small animation on a
 * real Arduino, breadboard and parts; nothing advances on its own.
 */
class OnboardingTour extends LitElement {
    static properties = {
        open: { type: Boolean, reflect: true },
        _step: { state: true },
        _wireView: { state: true },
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
        position: relative;
        aspect-ratio: ${STAGE.width} / ${STAGE.height + 30};
        overflow: hidden;
        background-color: var(--ink);
        background-image: radial-gradient(circle, var(--panel-border) 1.1px, transparent 1.6px);
        background-size: 16px 16px;
        border-bottom: 1px solid var(--panel-border);
      }
      .stage {
        position: absolute;
        left: 0;
        top: 15px;
        width: ${STAGE.width}px;
        height: ${STAGE.height}px;
        transform-origin: 0 0;
      }
      .stage > * { position: absolute; }
      .board { left: ${SCENE.breadboard.x}px; top: ${SCENE.breadboard.y}px; width: ${SCENE.breadboard.width}px; height: ${SCENE.breadboard.height}px; }
      .uno { left: ${SCENE.arduino.x}px; top: ${SCENE.arduino.y}px; }
      .part { will-change: transform, opacity; }
      .part.led { left: ${PARTS.led.x}px; top: ${PARTS.led.y}px; width: ${PARTS.led.width}px; height: ${PARTS.led.height}px; }
      .part.resistor { left: ${PARTS.resistor.x}px; top: ${PARTS.resistor.y}px; }
      .part.resistor wokwi-resistor { display: block; transform: scale(${PARTS.resistor.scale}); transform-origin: 0 0; }
      .part .grab {
        position: absolute;
        width: 18px;
        height: 18px;
        pointer-events: none;
        opacity: 0;
        filter: drop-shadow(0 2px 2px rgb(0 0 0 / .45));
      }
      .part.led .grab { left: 22px; top: 8px; }
      .part.resistor .grab { left: 26px; top: 2px; }

      svg.overlay { left: 0; top: 0; overflow: visible; pointer-events: none; }
      .wire-shadow { fill: none; stroke: #0d0d0d; stroke-width: 4.6; stroke-linecap: round; stroke-linejoin: round; opacity: .85; }
      .wire { fill: none; stroke-width: 2.8; stroke-linecap: round; stroke-linejoin: round; }
      .wire-end { stroke: #0d0d0d; stroke-width: 1; }
      .snap-ring { fill: none; stroke: var(--accent); stroke-width: 1.6; opacity: 0; }
      .crossing { fill: none; stroke: #ef5350; stroke-width: 2; }
      .crossing-dot { fill: #ef5350; }
      .over-part { fill: color-mix(in srgb, var(--accent) 12%, transparent); stroke: var(--accent); stroke-width: 1.4; stroke-dasharray: 3 2.5; }
      .flags { transition: opacity 260ms ease; }

      .cursor {
        left: 0;
        top: 0;
        width: 18px;
        height: 18px;
        opacity: 0;
        pointer-events: none;
        filter: drop-shadow(0 2px 2px rgb(0 0 0 / .45));
        z-index: 6;
      }

      .tool-pill {
        right: 92px;
        top: -9px;
        height: 24px;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 0 10px;
        color: var(--text);
        background: var(--panel);
        border: 1px solid var(--panel-border);
        border-radius: 4px;
        font: 600 10px/1 var(--font-ui, 'Public Sans', sans-serif);
        opacity: 0;
        z-index: 5;
      }
      .tool-pill.pressed { background: var(--primary-hover); border-color: var(--accent); }

      .tag {
        left: 8px;
        top: -9px;
        height: 22px;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 0 9px;
        border-radius: 999px;
        font: 700 10px/1 var(--font-ui, 'Public Sans', sans-serif);
        opacity: 0;
        transition: color 260ms ease, background-color 260ms ease, border-color 260ms ease;
        z-index: 5;
      }
      .tag.messy .ok, .tag.tidy .warn { display: none; }
      .tag .fa-icon { width: 13px; height: 13px; }
      .tag.messy { color: #ef9a9a; background: color-mix(in srgb, #ef5350 16%, var(--panel)); border: 1px solid color-mix(in srgb, #ef5350 45%, transparent); }
      .tag.tidy { color: #9fd8d2; background: color-mix(in srgb, var(--accent-sensors) 18%, var(--panel)); border: 1px solid color-mix(in srgb, var(--accent-sensors) 55%, transparent); }

      .card {
        left: 10px;
        top: 86px;
        width: 212px;
        padding: 10px 11px;
        color: var(--text);
        background: var(--panel);
        border: 1px solid var(--panel-border);
        border-radius: 6px;
        box-shadow: 0 10px 24px rgb(0 0 0 / .45);
        opacity: 0;
        z-index: 4;
      }
      .card-title {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-bottom: 8px;
        color: var(--accent);
        font: 700 10px/1 var(--font-ui, 'Public Sans', sans-serif);
      }
      .lesson-step {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 5px 0;
        color: var(--text-muted);
        font-size: 11px;
        transition: color 200ms ease;
      }
      .lesson-step.active { color: var(--text); }
      .lesson-step.done { color: var(--text); }
      .tick {
        width: 15px;
        height: 15px;
        flex: 0 0 auto;
        display: grid;
        place-items: center;
        border: 1.5px solid var(--panel-border);
        border-radius: 50%;
        transition: background-color 200ms ease, border-color 200ms ease;
      }
      .lesson-step.active .tick { border-color: var(--accent); }
      .lesson-step.done .tick { color: var(--ink); background: var(--accent-sensors); border-color: var(--accent-sensors); }
      .tick .fa-icon { width: 10px; height: 10px; stroke-width: 3; opacity: 0; }
      .lesson-step.done .tick .fa-icon { opacity: 1; }
      .lesson-done {
        margin-top: 6px;
        padding-top: 7px;
        border-top: 1px solid var(--panel-border);
        color: var(--accent-sensors);
        font-size: 10px;
        font-weight: 700;
        opacity: 0;
      }

      .code {
        margin: 0;
        min-height: 92px;
        color: #d4d4d4;
        font: 10.5px/1.5 var(--font-tech, '0xProto', monospace);
        white-space: pre;
      }
      .code .kw { color: #569cd6; }
      .code .fn { color: #dcdcaa; }
      .code .num { color: #b5cea8; }
      .caret { display: inline-block; width: 6px; height: 12px; margin-left: 1px; vertical-align: -2px; background: var(--accent); }
      .run-row { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
      .run {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 22px;
        padding: 0 10px;
        color: var(--ink);
        background: var(--accent);
        border-radius: 4px;
        font: 700 10px/1 var(--font-ui, 'Public Sans', sans-serif);
      }
      .run .fa-icon { width: 11px; height: 11px; fill: currentColor; }
      .run-state { color: var(--text-muted); font-size: 10px; }
      .run-state.on { color: var(--accent-sensors); }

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

      .copy { padding: 20px 26px 6px; min-height: 132px; }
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
      .legend { display: inline-flex; align-items: center; gap: 6px; color: var(--text-muted); font-size: 11px; }
      .legend svg { width: 14px; height: 14px; }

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

      .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

      @media (max-width: 560px) {
        .copy { padding: 16px 18px 4px; min-height: 0; }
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
        this._wireView = 'messy';
        this._closing = false;
        this._token = 0;
        this._reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
        this._onKeyDown = event => this._handleKey(event);
        this._resize = new ResizeObserver(() => this._fitStage());
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this._resize.disconnect();
        this._token++;
        document.removeEventListener('keydown', this._onKeyDown, true);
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
        this.updateComplete.then(() => {
            const wrap = this.renderRoot.querySelector('.stage-wrap');
            this._resize.observe(wrap);
            this._fitStage();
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
            this._playStep(0);
        });
    }

    _leave() {
        this._token++;
        this._resize.disconnect();
        document.removeEventListener('keydown', this._onKeyDown, true);
        this._returnFocus?.focus?.({ preventScroll: true });
    }

    async _close(reason = 'skip') {
        if (this._closing) return;
        this._closing = true;
        this._token++;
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

    _fitStage() {
        const wrap = this.renderRoot.querySelector('.stage-wrap');
        const stage = this.renderRoot.querySelector('.stage');
        if (!wrap || !stage) return;
        stage.style.transform = `scale(${wrap.clientWidth / STAGE.width})`;
    }

    // ---- Moving between steps -----------------------------------------------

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
        this._playStep(this._step);
    }

    async _playStep(index) {
        const token = ++this._token;
        await this.updateComplete;
        if (token !== this._token) return;
        const alive = () => token === this._token && this.open && this.isConnected;
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms)).then(() => {
            if (!alive()) throw CANCELLED;
        });
        this._resetScene(index);
        const id = TOUR_STEPS[index].id;
        if (this._reduced) {
            this._finalScene(id);
            return;
        }
        // The stage fades through so one step's scene never jumps into the next.
        this._stageEl().animate([{ opacity: .35 }, { opacity: 1 }], { duration: 280, easing: 'ease-out' });
        try {
            await this[`_animate_${id}`]({ wait, alive });
        } catch (error) {
            if (error !== CANCELLED && error?.name !== 'AbortError') console.warn('[Elera] Tour animation stopped:', error);
        }
    }

    // ---- Scene helpers ------------------------------------------------------

    _stageEl() { return this.renderRoot.querySelector('.stage'); }
    _q(selector) { return this.renderRoot.querySelector(selector); }
    _qa(selector) { return [...this.renderRoot.querySelectorAll(selector)]; }

    _animate(element, keyframes, options = {}) {
        if (!element) return Promise.resolve();
        return element.animate(keyframes, { duration: 400, easing: EASE_OUT, fill: 'forwards', ...options }).finished;
    }

    _resetScene(index) {
        for (const animation of this._stageEl().getAnimations({ subtree: true })) animation.cancel();
        clearInterval(this._blinkTimer);
        cancelAnimationFrame(this._morphFrame);
        const id = TOUR_STEPS[index].id;
        this._setLed(false);
        this._show('.part.led', id !== 'place' && id !== 'learn');
        this._show('.part.resistor', id !== 'place' && id !== 'learn');
        this._show('.cursor', false);
        this._show('.tool-pill', id === 'wire' || id === 'tidy');
        this._q('.tool-pill')?.classList.remove('pressed');
        this._show('.tag', id === 'tidy');
        this._show('.card.lesson', id === 'learn');
        this._show('.card.sketch', id === 'code');
        this._show('.flags', false);
        this._qa('.grab').forEach(grab => { grab.style.opacity = '0'; });
        this._qa('.snap-ring').forEach(ring => { ring.style.opacity = '0'; });
        this._setWireShape(id === 'tidy' ? 0 : 1);
        this._setWireDraw(['place', 'wire', 'learn'].includes(id) ? 0 : 1);
        this._setLessonProgress(0);
        this._setSketch('', false);
        if (id === 'tidy') this._setWireView('messy', { instant: true });
    }

    _finalScene(id) {
        if (id === 'place' || id === 'learn') {
            this._show('.part.led', true);
            this._show('.part.resistor', true);
        }
        if (id === 'wire' || id === 'learn') this._setWireDraw(1);
        if (id === 'learn') this._setLessonProgress(LESSON_STEPS.length + 1);
        if (id === 'code') {
            this._setSketch(SKETCH.join('\n'), false);
            this._setRunning(true);
            this._setLed(true);
        }
    }

    _show(selector, visible) {
        for (const element of this._qa(selector)) {
            element.style.opacity = visible ? '1' : '0';
            element.style.visibility = visible ? 'visible' : 'hidden';
        }
    }

    _setLed(on) {
        const led = this._q('wokwi-led');
        if (led) led.value = on;
    }

    _setWireShape(t) {
        this._wireT = t;
        const eased = easeInOutCubic(t);
        WIRES.forEach(wire => {
            const points = lerpPolyline(wire.messy, wire.tidy, eased);
            const d = polylinePath(points, WIRE_RADIUS * eased);
            for (const path of this._qa(`[data-wire="${wire.id}"]`)) path.setAttribute('d', d);
        });
    }

    _setWireDraw(fraction) {
        for (const path of this._qa('[data-wire]')) {
            path.style.strokeDasharray = '1 2';
            path.style.strokeDashoffset = String((1 - fraction) * 1.02);
            // A round cap still paints a dot at the end of an empty dash, so hide undrawn wires.
            path.style.visibility = fraction > 0 ? 'visible' : 'hidden';
        }
        for (const end of this._qa('.wire-end')) end.style.opacity = fraction >= 1 ? '1' : '0';
    }

    _setLessonProgress(done) {
        this._qa('.lesson-step').forEach((step, index) => {
            step.classList.toggle('done', index < done);
            step.classList.toggle('active', index === done);
        });
        const finished = this._q('.lesson-done');
        if (finished) finished.style.opacity = done > LESSON_STEPS.length - 1 ? '1' : '0';
    }

    _setSketch(text, caret) {
        const code = this._q('.code');
        if (!code) return;
        code.innerHTML = highlightSketch(text) + (caret ? '<span class="caret"></span>' : '');
        this._setRunning(false);
    }

    _setRunning(on) {
        const state = this._q('.run-state');
        if (!state) return;
        state.textContent = on ? 'Running on your circuit' : 'Not running';
        state.classList.toggle('on', on);
    }

    async _moveCursor(from, to, duration = 650) {
        const cursor = this._q('.cursor');
        cursor.style.visibility = 'visible';
        await this._animate(cursor, [
            { opacity: from.fade ? 0 : 1, transform: `translate(${from.x}px, ${from.y}px)` },
            { opacity: 1, transform: `translate(${to.x}px, ${to.y}px)` },
        ], { duration });
    }

    async _press(element) {
        element.classList.add('pressed');
        await this._animate(element, [{ transform: 'scale(1)' }, { transform: 'scale(.92)' }, { transform: 'scale(1)' }],
            { duration: 260, easing: 'ease-out', fill: 'none' });
    }

    async _drawWires(duration = 900) {
        for (const path of this._qa('[data-wire]')) path.style.visibility = 'visible';
        const draws = WIRES.map((wire, index) => Promise.all(this._qa(`[data-wire="${wire.id}"]`).map(path => this._animate(path,
            [{ strokeDashoffset: 1.02 }, { strokeDashoffset: 0 }], { duration, delay: index * 180, fill: 'both', easing: 'cubic-bezier(.45, .05, .25, 1)' }))));
        await Promise.all(draws);
        this._setWireDraw(1);
        for (const end of this._qa('.wire-end')) {
            this._animate(end, [{ transform: 'scale(0)' }, { transform: 'scale(1)' }], { duration: 300, easing: EASE_SPRING, fill: 'none' });
        }
    }

    _morphWires(to, duration = 1000) {
        cancelAnimationFrame(this._morphFrame);
        const from = this._wireT ?? 0;
        if (this._reduced || duration === 0) {
            this._setWireShape(to);
            return Promise.resolve();
        }
        return new Promise(resolve => {
            const start = performance.now();
            const frame = now => {
                const progress = Math.min(1, (now - start) / duration);
                this._setWireShape(from + (to - from) * progress);
                if (progress < 1) this._morphFrame = requestAnimationFrame(frame);
                else resolve();
            };
            this._morphFrame = requestAnimationFrame(frame);
        });
    }

    _snapRings(holes) {
        for (const name of holes) {
            const ring = this._q(`.snap-ring[data-hole="${name}"]`);
            this._animate(ring, [
                { opacity: 1, transform: 'scale(.4)' },
                { opacity: 0, transform: 'scale(2.2)' },
            ], { duration: 620, easing: 'ease-out', fill: 'none' });
        }
    }

    async _dropPart(selector, offset, holes) {
        const part = this._q(selector);
        const grab = part.querySelector('.grab');
        part.style.visibility = 'visible';
        grab.style.opacity = '1';
        const lifted = 'drop-shadow(0 10px 8px rgb(0 0 0 / .5))';
        await this._animate(part, [
            { opacity: 0, transform: `translate(${offset.x}px, ${offset.y}px) scale(1.14)`, filter: lifted },
            { opacity: 1, transform: `translate(${offset.x}px, ${offset.y}px) scale(1.14)`, filter: lifted, offset: .18 },
            { opacity: 1, transform: 'translate(0, 0) scale(1.14)', filter: lifted },
        ], { duration: 900, easing: 'cubic-bezier(.5, 0, .2, 1)' });
        await this._animate(part, [
            { opacity: 1, transform: 'scale(1.14)', filter: lifted },
            { opacity: 1, transform: 'scale(1)', filter: 'drop-shadow(0 0 0 rgb(0 0 0 / 0))' },
        ], { duration: 320, easing: EASE_SPRING });
        this._snapRings(holes);
        this._animate(grab, [{ opacity: 1 }, { opacity: 0 }], { duration: 260 });
    }

    // ---- Step animations ----------------------------------------------------

    async _animate_place({ wait, alive }) {
        while (alive()) {
            await wait(350);
            await this._dropPart('.part.led', { x: 130, y: -96 }, PARTS.led.holes);
            await wait(380);
            await this._dropPart('.part.resistor', { x: 150, y: -118 }, PARTS.resistor.holes);
            await wait(2400);
            await Promise.all(['.part.led', '.part.resistor'].map(selector => this._animate(this._q(selector),
                [{ opacity: 1 }, { opacity: 0 }], { duration: 400 })));
        }
    }

    async _animate_wire({ wait, alive }) {
        const pill = this._q('.tool-pill');
        const pillPoint = { x: STAGE.width - 140, y: 0 };
        while (alive()) {
            pill.classList.remove('pressed');
            this._setWireDraw(0);
            await wait(450);
            await this._moveCursor({ x: STAGE.width - 150, y: 130, fade: true }, pillPoint, 750);
            await wait(120);
            await this._press(pill);
            await this._animate(this._q('.cursor'), [{ opacity: 1 }, { opacity: 0 }], { duration: 300, delay: 200 });
            await this._drawWires();
            await wait(2600);
            await Promise.all(this._qa('[data-wire], .wire-end').map(element => this._animate(element,
                [{ opacity: 1 }, { opacity: 0 }], { duration: 400 })));
            for (const element of this._qa('[data-wire], .wire-end')) element.getAnimations().forEach(animation => animation.cancel());
        }
    }

    async _animate_tidy({ wait, alive }) {
        const pill = this._q('.tool-pill');
        while (alive()) {
            this._setWireView('messy', { instant: true });
            pill.classList.remove('pressed');
            await this._animate(this._q('.overlay.wires'), [{ opacity: 0 }, { opacity: 1 }], { duration: 300, fill: 'none' });
            this._pulseFlags();
            await wait(2600);
            await this._moveCursor({ x: STAGE.width - 160, y: 140, fade: true }, { x: STAGE.width - 132, y: 0 }, 700);
            await wait(100);
            await this._press(pill);
            this._animate(this._q('.cursor'), [{ opacity: 1 }, { opacity: 0 }], { duration: 300, delay: 200 });
            await this._setWireView('tidy');
            await wait(3000);
            await this._animate(this._q('.overlay.wires'), [{ opacity: 1 }, { opacity: 0 }], { duration: 350 });
            this._q('.overlay.wires').getAnimations().forEach(animation => animation.cancel());
        }
    }

    async _animate_learn({ wait, alive }) {
        const led = this._q('.part.led');
        const resistor = this._q('.part.resistor');
        const ghost = element => {
            element.style.visibility = 'visible';
            return element.animate([{ opacity: .22 }, { opacity: .55 }, { opacity: .22 }], { duration: 1500, iterations: Infinity, easing: 'ease-in-out' });
        };
        const settle = async (element, pulse) => {
            pulse.cancel();
            await this._animate(element, [
                { opacity: .4, transform: 'scale(.9)' },
                { opacity: 1, transform: 'scale(1)' },
            ], { duration: 420, easing: EASE_SPRING });
        };
        while (alive()) {
            this._setLessonProgress(0);
            this._setWireDraw(0);
            led.style.opacity = '0';
            resistor.style.opacity = '0';
            await this._animate(this._q('.card.lesson'), [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 420 });
            let pulse = ghost(led);
            await wait(1500);
            await settle(led, pulse);
            this._snapRings(PARTS.led.holes);
            this._setLessonProgress(1);
            await wait(700);
            pulse = ghost(resistor);
            await wait(1500);
            await settle(resistor, pulse);
            this._snapRings(PARTS.resistor.holes);
            this._setLessonProgress(2);
            await wait(600);
            await this._drawWires(800);
            this._setLessonProgress(3);
            await wait(2800);
            await Promise.all(this._qa('.part.led, .part.resistor, [data-wire], .wire-end').map(element => this._animate(element,
                [{ opacity: 1 }, { opacity: 0 }], { duration: 350 })));
            for (const element of this._qa('.part.led, .part.resistor, [data-wire], .wire-end')) element.getAnimations().forEach(animation => animation.cancel());
        }
    }

    async _animate_code({ wait, alive }) {
        const card = this._q('.card.sketch');
        await this._animate(card, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 420 });
        const full = SKETCH.join('\n');
        for (let length = 0; length <= full.length; length += 2) {
            this._setSketch(full.slice(0, length), true);
            await wait(full[length] === '\n' ? 90 : 26);
        }
        this._setSketch(full, false);
        const run = this._q('.run');
        const cardBox = { x: 40, y: 218 };
        await this._moveCursor({ x: cardBox.x + 120, y: cardBox.y + 30, fade: true }, cardBox, 600);
        await this._press(run);
        this._animate(this._q('.cursor'), [{ opacity: 1 }, { opacity: 0 }], { duration: 300, delay: 200 });
        this._setRunning(true);
        let on = false;
        const blink = () => {
            if (!alive()) return clearInterval(this._blinkTimer);
            on = !on;
            this._setLed(on);
        };
        blink();
        this._blinkTimer = setInterval(blink, 500);
    }

    _pulseFlags() {
        this._show('.flags', true);
        if (this._reduced) return;
        for (const ring of this._qa('.crossing')) {
            this._animate(ring, [{ transform: 'scale(.6)', opacity: 0 }, { transform: 'scale(1.15)', opacity: 1 }, { transform: 'scale(1)', opacity: 1 }],
                { duration: 520, easing: EASE_SPRING, fill: 'none' });
        }
        this._animate(this._q('.over-part'), [{ opacity: 0 }, { opacity: 1 }], { duration: 400, fill: 'none' });
    }

    async _setWireView(view, { instant = false } = {}) {
        this._wireView = view;
        const tag = this._q('.tag');
        if (tag) {
            tag.className = `tag ${view}`;
            tag.querySelector('.tag-label').textContent = view === 'tidy' ? 'Tidy' : 'Messy';
        }
        if (view === 'messy') {
            this._setWireShape(0);
            if (instant) this._show('.flags', true);
            else {
                await this._morphWires(0, 700);
                this._pulseFlags();
            }
            return;
        }
        this._show('.flags', false);
        await this._morphWires(1, instant ? 0 : 1000);
    }

    // The student can compare the two at their own pace; that stops the loop.
    _chooseWireView(view) {
        this._token++;
        for (const animation of this._stageEl().getAnimations({ subtree: true })) animation.cancel();
        this._show('.cursor', false);
        this._q('.tool-pill')?.classList.toggle('pressed', view === 'tidy');
        this._setWireView(view);
    }

    // ---- Rendering ----------------------------------------------------------

    render() {
        if (!this.open) return '';
        const step = TOUR_STEPS[this._step];
        const last = this._step === TOUR_STEPS.length - 1;
        return html`
          <div class="backdrop" @click=${event => { if (event.target === event.currentTarget) this._close('skip'); }}>
            <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body" tabindex="-1">
              <div class="stage-wrap" aria-hidden="true">
                ${this._renderStage()}
              </div>
              <button class="close" @click=${() => this._close('skip')} aria-label="Close the tour" title="Close (Esc)">${faIcon('xmark')}</button>
              <div class="copy" aria-live="polite">
                <p class="kicker">${this._step === 0 ? 'Welcome to Elera · ' : ''}Step ${this._step + 1} of ${TOUR_STEPS.length}</p>
                <h2 id="tour-title">${step.title}</h2>
                <p class="body" id="tour-body">${step.body}</p>
                ${step.id === 'tidy' ? this._renderWireCheck() : ''}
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

    _renderWireCheck() {
        return html`
          <div class="wire-check">
            <div class="segmented" role="group" aria-label="Compare wiring">
              <button aria-pressed=${this._wireView === 'messy'} @click=${() => this._chooseWireView('messy')}>Messy</button>
              <button aria-pressed=${this._wireView === 'tidy'} @click=${() => this._chooseWireView('tidy')}>Tidy</button>
            </div>
            <span class="legend"><svg viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="#ef5350" stroke-width="2"/></svg>Wires cross</span>
            <span class="legend"><svg viewBox="0 0 14 14" aria-hidden="true"><rect x="1.5" y="1.5" width="11" height="11" rx="2" fill="none" stroke="var(--accent)" stroke-width="1.4" stroke-dasharray="3 2.5"/></svg>Wire runs over a part</span>
          </div>
        `;
    }

    _renderStage() {
        const pill = TOUR_STEPS[this._step].id === 'tidy'
            ? html`${faIcon('wrench')} Clean`
            : html`${faIcon('bolt')} Auto Wire`;
        return html`
          <div class="stage">
            <wokwi-arduino-uno class="uno"></wokwi-arduino-uno>
            <div class="board"><elera-breadboard></elera-breadboard></div>
            <div class="part resistor">
              <wokwi-resistor value="220"></wokwi-resistor>
              ${cursorIcon('grab')}
            </div>
            <div class="part led">
              <wokwi-led color="red" flip></wokwi-led>
              ${cursorIcon('grab')}
            </div>
            <svg class="overlay wires" width=${STAGE.width} height=${STAGE.height} viewBox="0 0 ${STAGE.width} ${STAGE.height}">
              ${PARTS.led.holes.concat(PARTS.resistor.holes).map(name => {
                  const point = holePoint(name);
                  return svg`<circle class="snap-ring" data-hole=${name} cx=${point.x} cy=${point.y} r="5"
                    style="transform-origin:${point.x}px ${point.y}px"></circle>`;
              })}
              ${WIRES.map(wire => svg`
                <path class="wire-shadow" data-wire=${wire.id} pathLength="1"></path>
                <path class="wire" data-wire=${wire.id} pathLength="1" stroke=${wire.color}></path>
                ${[wire.tidy[0], wire.tidy.at(-1)].map(point => svg`<circle class="wire-end" cx=${point.x} cy=${point.y} r="2.4"
                  fill=${wire.color} style="transform-origin:${point.x}px ${point.y}px"></circle>`)}
              `)}
              <g class="flags">
                ${MESSY_OVER_PART ? svg`<rect class="over-part" x=${PARTS.led.body.x - 3} y=${PARTS.led.body.y - 3}
                  width=${PARTS.led.body.width + 6} height=${PARTS.led.body.height + 6} rx="4"></rect>` : ''}
                ${MESSY_CROSSINGS.map(point => svg`
                  <circle class="crossing" cx=${point.x} cy=${point.y} r="7" style="transform-origin:${point.x}px ${point.y}px"></circle>
                  <circle class="crossing-dot" cx=${point.x} cy=${point.y} r="1.6"></circle>`)}
              </g>
            </svg>
            <div class="tool-pill">${pill}</div>
            <div class="tag messy"><span class="warn">${faIcon('triangleExclamation')}</span><span class="ok">${faIcon('circleCheck')}</span><span class="tag-label">Messy</span></div>
            <div class="card lesson">
              <div class="card-title">${faIcon('graduation')} Blink an LED</div>
              ${LESSON_STEPS.map(label => html`<div class="lesson-step"><span class="tick">${faIcon('check')}</span>${label}</div>`)}
              <div class="lesson-done">Lesson complete</div>
            </div>
            <div class="card sketch">
              <div class="card-title">${faIcon('fileLines')} sketch.ino</div>
              <pre class="code"></pre>
              <div class="run-row"><span class="run">${faIcon('play')} Run</span><span class="run-state">Not running</span></div>
            </div>
            ${cursorIcon('cursor')}
          </div>
        `;
    }
}

function cursorIcon(className) {
    return html`<svg class=${className} viewBox="0 0 18 18" aria-hidden="true">
      <path d="M3 1.5v13.2l3.4-3.1 2.3 5 2.4-1.1-2.3-4.9h4.6z" fill="#fff" stroke="#1e1e1e" stroke-width="1.2" stroke-linejoin="round"/>
    </svg>`;
}

function escapeHtml(text) {
    return text.replace(/[&<>]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[character]));
}

// Just enough colouring for the one demo sketch.
function highlightSketch(text) {
    return escapeHtml(text)
        .replace(/\b(void|HIGH|LOW)\b/g, '<span class="kw">$1</span>')
        .replace(/\b(loop|digitalWrite|delay)\b/g, '<span class="fn">$1</span>')
        .replace(/\b(\d+)\b/g, '<span class="num">$1</span>');
}

if (!customElements.get('onboarding-tour')) customElements.define('onboarding-tour', OnboardingTour);
