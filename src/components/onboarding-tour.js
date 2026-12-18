import { LitElement, html, css, nothing, unsafeCSS } from 'lit';
import { faIcon } from '../utils/fa-icons.js';
import { TOUR_STEPS, pickTarget, placeTooltip, spotlightRect } from '../onboarding/tour.js';
import { tourDemo, tourDemoStyles } from './tour-demos.js';

const EASE = unsafeCSS('cubic-bezier(.22, .8, .24, 1)');

/**
 * A spotlight tour over the real app. The screen dims, the control a step is
 * about stays lit, and a small card beside it explains it. Targets are found
 * by `data-tour` names in the same shadow root, so the tour lives next to the
 * controls it points at; an element marked `data-tour-host` (the canvas) lets
 * the tour look inside its own shadow root too. Nothing advances on its own.
 */
class OnboardingTour extends LitElement {
    static properties = {
        open: { type: Boolean, reflect: true },
        _step: { state: true },
        _layout: { state: true },
        _visible: { state: true },
    };

    static styles = [tourDemoStyles, css`
      :host { display: contents; }

      .layer {
        position: fixed;
        inset: 0;
        z-index: 2000;
        font-family: var(--font-ui, 'Public Sans', sans-serif);
        opacity: 0;
        transition: opacity 220ms ease;
      }
      .layer.visible { opacity: 1; }

      /* Catches every click so the app underneath stays as it is. */
      .blocker { position: absolute; inset: 0; cursor: default; }

      .hole, .ring {
        position: fixed;
        left: 0;
        top: 0;
        pointer-events: none;
        border-radius: 8px;
      }
      .hole { box-shadow: 0 0 0 200vmax color-mix(in srgb, #05070a 76%, transparent); }
      .ring {
        border: 2px solid var(--accent);
        box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 22%, transparent);
      }
      .hole.empty, .ring.empty { border-radius: 50%; }
      .ring.empty { opacity: 0; }

      .tip {
        position: fixed;
        left: 0;
        top: 0;
        width: min(330px, calc(100vw - 20px));
        box-sizing: border-box;
        padding: 16px 16px 12px;
        color: var(--text);
        background: var(--panel);
        border: 1px solid var(--panel-border);
        border-radius: 10px;
        box-shadow: 0 18px 48px color-mix(in srgb, #000 50%, transparent);
      }
      .tip:focus { outline: none; }

      .arrow {
        position: absolute;
        width: 12px;
        height: 12px;
        background: var(--panel);
        border: 1px solid var(--panel-border);
        transform: rotate(45deg);
      }
      .arrow.bottom { top: -7px; border-right: 0; border-bottom: 0; }
      .arrow.top { bottom: -7px; border-left: 0; border-top: 0; }
      .arrow.right { left: -7px; border-top: 0; border-right: 0; }
      .arrow.left { right: -7px; border-bottom: 0; border-left: 0; }
      .arrow.inside, .arrow.none { display: none; }

      .count { margin: 0 0 6px; font-size: 12px; color: var(--muted, var(--text)); opacity: .75; }
      h2 { margin: 0 0 6px; font-size: 16px; line-height: 1.3; font-weight: 650; }
      p.body { margin: 0; font-size: 13.5px; line-height: 1.5; }
      p.folded { margin: 8px 0 0; font-size: 12.5px; line-height: 1.45; color: var(--accent); }

      .footer { display: flex; align-items: center; gap: 8px; margin-top: 14px; }
      .spacer { margin-right: auto; }
      .progress { height: 3px; margin: 0 28px 10px 0; border-radius: 2px; background: var(--panel-border); overflow: hidden; }
      .progress span { display: block; height: 100%; background: var(--accent); border-radius: 2px; transition: width 300ms ease; }
      button.skip { white-space: nowrap; }

      button {
        font: inherit;
        font-size: 13px;
        height: 30px;
        padding: 0 12px;
        border-radius: 6px;
        cursor: pointer;
        border: 1px solid var(--panel-border);
        background: transparent;
        color: var(--text);
      }
      button:hover { border-color: var(--accent); }
      button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
      button.primary { background: var(--accent); border-color: var(--accent); color: var(--ink); font-weight: 600; }
      button.skip { border: 0; padding: 0 4px; opacity: .75; }
      button.skip:hover { opacity: 1; text-decoration: underline; }
      .close {
        position: absolute;
        top: 8px;
        right: 8px;
        width: 28px;
        height: 28px;
        padding: 0;
        border: 0;
        display: grid;
        place-items: center;
        opacity: .7;
      }
      .close:hover { opacity: 1; }
      .close svg { width: 14px; height: 14px; }

      .animate .hole, .animate .ring {
        transition: transform 420ms ${EASE}, width 420ms ${EASE}, height 420ms ${EASE}, border-radius 420ms ${EASE}, opacity 200ms ease;
      }
      .animate .tip { transition: transform 420ms ${EASE}; }

      @media (prefers-reduced-motion: reduce) {
        .layer, .animate .hole, .animate .ring, .animate .tip, .progress span { transition: none; }
      }
    `];

    constructor() {
        super();
        this.open = false;
        this._step = 0;
        this._layout = null;
        this._visible = false;
        this._animate = false;
        this._frame = 0;
        this._keyHandler = event => this._onKey(event);
    }

    updated(changed) {
        if (changed.has('open')) {
            if (this.open) this._start();
            else if (changed.get('open')) this._stop();
        }
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this._stop();
    }

    _start() {
        this._step = 0;
        this._layout = null;
        this._animate = false;
        this._visible = false;
        window.addEventListener('keydown', this._keyHandler, true);
        cancelAnimationFrame(this._frame);
        // Measured every frame, so the spotlight follows the control through
        // window resizes, panels opening and fonts loading.
        const tick = () => {
            this._measure();
            this._frame = requestAnimationFrame(tick);
        };
        this._frame = requestAnimationFrame(tick);
    }

    _stop() {
        cancelAnimationFrame(this._frame);
        window.removeEventListener('keydown', this._keyHandler, true);
        this._visible = false;
        this._layout = null;
    }

    _measure() {
        const step = TOUR_STEPS[this._step];
        const root = this.getRootNode();
        const tip = this.renderRoot.querySelector('.tip');
        if (!step || !tip || typeof root.querySelector !== 'function') return;
        const viewport = { width: window.innerWidth, height: window.innerHeight };
        const candidates = step.targets.map(name => ({
            name,
            rect: findTourTarget(root, name)?.getBoundingClientRect() ?? null,
        }));
        const target = pickTarget(candidates, viewport);
        const hole = target
            ? spotlightRect(target.rect, viewport)
            : { left: viewport.width / 2, top: viewport.height / 2, width: 0, height: 0 };
        const size = { width: tip.offsetWidth, height: tip.offsetHeight };
        const place = target
            ? placeTooltip(hole, size, viewport)
            : { side: 'none', x: (viewport.width - size.width) / 2, y: (viewport.height - size.height) / 2, arrow: 0 };
        const layout = {
            hole: roundRect(hole),
            place: { ...place, x: Math.round(place.x), y: Math.round(place.y) },
            empty: !target,
            folded: Boolean(target?.folded),
        };
        if (JSON.stringify(layout) === JSON.stringify(this._layout)) return;
        this._layout = layout;
        if (!this._visible) {
            this._visible = true;
            // The first position is set without a glide; later steps glide.
            requestAnimationFrame(() => {
                this._animate = true;
                this.requestUpdate();
                this.renderRoot.querySelector('.primary')?.focus({ preventScroll: true });
            });
        }
    }

    _go(index) {
        this._step = Math.max(0, Math.min(index, TOUR_STEPS.length - 1));
        this.updateComplete.then(() => this.renderRoot.querySelector('.primary')?.focus({ preventScroll: true }));
    }

    _next() {
        if (this._step >= TOUR_STEPS.length - 1) this._close('done');
        else this._go(this._step + 1);
    }

    _close(reason) {
        this.dispatchEvent(new CustomEvent('close', { detail: { reason }, bubbles: true, composed: true }));
    }

    _onKey(event) {
        // The tour owns the keyboard while it is open, so Delete or R cannot
        // change the circuit underneath it.
        const keys = { Escape: () => this._close('skip'), ArrowRight: () => this._next(), ArrowLeft: () => this._go(this._step - 1) };
        if (keys[event.key]) {
            event.preventDefault();
            keys[event.key]();
        }
        if (event.key !== 'Tab' && event.key !== 'Enter' && event.key !== ' ') event.stopPropagation();
    }

    render() {
        if (!this.open) return nothing;
        const step = TOUR_STEPS[this._step];
        const last = this._step === TOUR_STEPS.length - 1;
        const layout = this._layout;
        const hole = layout?.hole ?? { left: 0, top: 0, width: 0, height: 0 };
        const place = layout?.place ?? { side: 'none', x: -9999, y: -9999, arrow: 0 };
        const holeStyle = `transform: translate(${hole.left}px, ${hole.top}px); width: ${hole.width}px; height: ${hole.height}px;`;
        const vertical = place.side === 'top' || place.side === 'bottom';
        const arrowStyle = vertical ? `left: ${place.arrow - 6}px;` : `top: ${place.arrow - 6}px;`;

        return html`
          <div class="layer ${this._visible ? 'visible' : ''} ${this._animate ? 'animate' : ''}">
            <div class="blocker" @click=${event => event.stopPropagation()}></div>
            <div class="hole ${layout?.empty ? 'empty' : ''}" style=${holeStyle}></div>
            <div class="ring ${layout?.empty ? 'empty' : ''}" style=${holeStyle}></div>
            <section class="tip" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body"
              style="transform: translate(${place.x}px, ${place.y}px);">
              <span class="arrow ${place.side}" style=${arrowStyle}></span>
              <button class="close" @click=${() => this._close('skip')} aria-label="Close the tour">${faIcon('xmark')}</button>
              <p class="count">Step ${this._step + 1} of ${TOUR_STEPS.length}</p>
              <div class="progress" aria-hidden="true"><span style="width: ${((this._step + 1) / TOUR_STEPS.length) * 100}%"></span></div>
              <h2 id="tour-title">${step.title}</h2>
              ${step.demo ? html`<div class="demo-frame">${tourDemo(step.demo, { still: prefersStill() })}</div>` : nothing}
              <p class="body" id="tour-body">${step.body}</p>
              ${layout?.folded && step.folded ? html`<p class="folded">${step.folded}</p>` : nothing}
              <div class="footer">
                <span class="spacer"></span>
                ${last ? nothing : html`<button class="skip" @click=${() => this._close('skip')}>Skip tour</button>`}
                ${this._step > 0 ? html`<button @click=${() => this._go(this._step - 1)}>Back</button>` : nothing}
                <button class="primary" @click=${this._next}>${last ? 'Done' : 'Next'}</button>
              </div>
            </section>
          </div>
        `;
    }
}

function findTourTarget(root, name) {
    const selector = `[data-tour="${name}"]`;
    const direct = root.querySelector(selector);
    if (direct) return direct;
    for (const host of root.querySelectorAll('[data-tour-host]')) {
        const inner = host.shadowRoot?.querySelector(selector);
        if (inner) return inner;
    }
    return null;
}

function prefersStill() {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function roundRect(rect) {
    return {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
    };
}

customElements.define('onboarding-tour', OnboardingTour);
