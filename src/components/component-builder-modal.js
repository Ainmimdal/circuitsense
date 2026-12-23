import { LitElement, html, css } from 'lit';
import {
    componentLibrary,
    getComponentVisualOverride,
    PIN,
    registerComponentVisualOverride,
    registerCustomComponent,
    resetComponentVisualOverride,
} from '../component-library.js';
import { getPartDefinition } from '../core/part-registry.js';
import { measureImageContent, normalizeContentBounds } from '../core/image-content-bounds.js';
import { createPartVisualElement } from '../core/visual-adapter.js';
import {
    detectSvgPins,
    guessPinType,
    layoutPinRow,
    migrateCustomPinRefs,
    nextPinName,
    rescalePins,
    roundCoord,
    validateBuilderPins,
    withExplicitSvgSize,
} from '../core/custom-part-pins.js';
import { photoPinScanner, ScanCancelled } from '../core/photo-pin-scanner.js';
import {
    dropOverlapping,
    nextUnnamedPin,
    PinHistory,
    pinAt,
    QUICK_PIN_NAMES,
    snapRadius,
    snapToPinCentre,
} from '../core/pin-placement.js';
import { physicalCircuitStore } from '../physical/circuit-store.js';
import { confirmDialog } from './app-dialogs.js';
import { faIcon } from '../utils/fa-icons.js';

const PIN_TYPES = [
    PIN.VCC,
    PIN.GND,
    PIN.DIGITAL,
    PIN.ANALOG,
    PIN.PWM,
    PIN.I2C_SDA,
    PIN.I2C_SCL,
    PIN.SIGNAL,
    PIN.DATA,
];

const PIN_TYPE_LABELS = {
    [PIN.VCC]: 'Power (VCC)',
    [PIN.GND]: 'Ground (GND)',
    [PIN.DIGITAL]: 'Digital',
    [PIN.ANALOG]: 'Analog',
    [PIN.PWM]: 'PWM',
    [PIN.I2C_SDA]: 'I2C data (SDA)',
    [PIN.I2C_SCL]: 'I2C clock (SCL)',
    [PIN.SIGNAL]: 'Other signal',
    [PIN.DATA]: 'Data',
};

class ComponentBuilderModal extends LitElement {
    static properties = {
        open: { type: Boolean, reflect: true },
        componentId: { attribute: false },
        _name: { state: true },
        _description: { state: true },
        _currentDraw: { state: true },
        _imageUrl: { state: true },
        _imageWidth: { state: true },
        _imageHeight: { state: true },
        _contentBounds: { state: true },
        _pins: { state: true },
        _selectedPinIndex: { state: true },
        _error: { state: true },
        _editingComponentId: { state: true },
        _editingCustom: { state: true },
        _notice: { state: true },
        _rowTool: { state: true },
        _rowCount: { state: true },
        _dragOver: { state: true },
        _loading: { state: true },
        _suggestions: { state: true },
        _looking: { state: true },
        _snap: { state: true },
        _historyTick: { state: true },
    };

    static styles = css`
        :host {
            display: none;
            position: fixed;
            inset: 0;
            z-index: 1200;
            background: rgba(0, 0, 0, 0.68);
            align-items: center;
            justify-content: center;
            backdrop-filter: blur(4px);
        }

        :host([open]) {
            display: flex;
        }

        .modal {
            width: min(920px, calc(100vw - 32px));
            max-height: min(820px, calc(100vh - 32px));
            display: grid;
            grid-template-rows: auto auto 1fr auto;
            background: #18181b;
            border: 1px solid #27272a;
            border-radius: 10px;
            box-shadow: 0 24px 60px rgba(0, 0, 0, 0.48);
            overflow: hidden;
        }

        .header,
        .footer {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 14px 16px;
            background: #111113;
            border-bottom: 1px solid #27272a;
        }

        .footer {
            border-top: 1px solid #27272a;
            border-bottom: 0;
            justify-content: flex-end;
        }

        .title {
            flex: 1;
            color: #fafafa;
            font-size: 14px;
            font-weight: 600;
        }

        .close-btn,
        .btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 7px;
            height: 34px;
            padding: 0 12px;
            border-radius: 6px;
            border: 1px solid #3f3f46;
            background: #27272a;
            color: #d4d4d8;
            font: inherit;
            font-size: 12px;
            cursor: pointer;
        }

        .close-btn {
            width: 34px;
            padding: 0;
        }

        .btn:hover,
        .close-btn:hover {
            background: #3f3f46;
            color: #fafafa;
        }

        .btn.primary {
            border-color: var(--primary);
            background: var(--primary);
            color: #fff;
        }

        .btn:disabled {
            opacity: 0.45;
            cursor: not-allowed;
        }

        .steps {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            border-bottom: 1px solid #27272a;
            background: #18181b;
        }

        .step {
            padding: 10px 14px;
            color: #71717a;
            font-size: 11px;
            border-right: 1px solid #27272a;
        }

        .step:last-child {
            border-right: 0;
        }

        .step.active {
            color: var(--text);
            background: var(--primary);
        }

        .body {
            overflow: auto;
            padding: 16px;
            /* Keep room for the scrollbar so its coming and going never resizes the picture. */
            scrollbar-gutter: stable;
        }

        .layout {
            display: grid;
            grid-template-columns: minmax(280px, 1fr) 320px;
            gap: 16px;
            align-items: start;
        }

        .panel {
            border: 1px solid #27272a;
            border-radius: 8px;
            background: #111113;
            padding: 14px;
        }

        .panel-title {
            margin: 0 0 10px;
            color: #fafafa;
            font-size: 13px;
            font-weight: 600;
        }

        .upload-zone {
            display: grid;
            place-items: center;
            min-height: 240px;
            border: 1px dashed #3f3f46;
            border-radius: 8px;
            background: #0c0c0e;
            color: #71717a;
            text-align: center;
            padding: 18px;
        }

        .upload-zone input {
            margin-top: 12px;
            max-width: 100%;
            color: #a1a1aa;
        }

        .preview-shell {
            display: grid;
            place-items: center;
            min-height: 360px;
            border: 1px solid #27272a;
            border-radius: 8px;
            background-image: radial-gradient(circle, rgba(113, 113, 122, 0.35) 1px, transparent 1px);
            background-size: 18px 18px;
            overflow: hidden;
            padding: 20px;
        }

        .preview {
            position: relative;
            line-height: 0;
            cursor: default;
            touch-action: none;
        }

        .preview img,
        .custom-thumb {
            display: block;
            object-fit: contain;
            user-select: none;
            -webkit-user-drag: none;
        }

        .provider-artwork {
            position: absolute;
            inset: 0 auto auto 0;
            display: flex;
            transform-origin: 0 0;
            pointer-events: none;
        }

        .pin-marker {
            position: absolute;
            width: 12px;
            height: 12px;
            border-radius: 50%;
            transform: translate(-50%, -50%);
            border: 2px solid #fff;
            background: #22c55e;
            box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.25);
            cursor: grab;
            pointer-events: auto;
        }

        .pin-marker:active {
            cursor: grabbing;
        }

        .pin-marker.selected {
            box-shadow: 0 0 0 5px color-mix(in srgb, var(--primary-hover) 34%, transparent);
        }

        .pin-marker.power {
            background: #ef4444;
            box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.25);
        }

        .pin-marker.ground {
            background: #111827;
            box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.16);
        }

        label {
            display: grid;
            gap: 6px;
            margin-bottom: 10px;
            color: #a1a1aa;
            font-size: 11px;
        }

        input,
        textarea,
        select {
            width: 100%;
            border: 1px solid #3f3f46;
            border-radius: 6px;
            background: #27272a;
            color: #fafafa;
            padding: 8px 9px;
            font: inherit;
            font-size: 12px;
            box-sizing: border-box;
        }

        textarea {
            min-height: 66px;
            resize: vertical;
        }

        .pin-list {
            display: grid;
            gap: 8px;
            margin-top: 10px;
        }

        .pin-row {
            display: grid;
            grid-template-columns: 1fr 1fr 1fr 34px;
            grid-template-areas:
                "name name name remove"
                "type x y remove";
            gap: 8px;
            align-items: end;
            box-sizing: border-box;
            width: 100%;
        }

        .pin-row.selected {
            padding: 8px;
            border: 1px solid var(--primary-hover);
            border-radius: 8px;
            background: color-mix(in srgb, var(--primary) 8%, transparent);
        }

        .pin-row label {
            min-width: 0;
            margin-bottom: 0;
        }

        .pin-row .pin-name-field {
            grid-area: name;
        }

        .pin-row .pin-type-field {
            grid-area: type;
        }

        .pin-row .pin-x-field {
            grid-area: x;
        }

        .pin-row .pin-y-field {
            grid-area: y;
        }

        .pin-row button {
            grid-area: remove;
            height: 34px;
            border: 1px solid #3f3f46;
            border-radius: 6px;
            background: #27272a;
            color: #ef4444;
            cursor: pointer;
        }

        .meta {
            color: #71717a;
            font-size: 11px;
            line-height: 1.5;
        }

        .pin-hint {
            margin: 10px 0 0;
            color: #71717a;
            font-size: 11px;
            line-height: 1.5;
        }

        .placement-actions {
            display: flex;
            align-items: center;
            gap: 8px;
            margin-top: 12px;
            flex-wrap: wrap;
        }

        .placement-actions .btn {
            height: 32px;
        }

        .error {
            margin-right: auto;
            color: #fca5a5;
            font-size: 12px;
        }

        .editing-note {
            margin: 0 0 12px;
            padding: 9px 10px;
            border-left: 3px solid var(--primary-hover);
            color: var(--text-muted);
            background: color-mix(in srgb, var(--primary) 20%, transparent);
            font-size: 11px;
            line-height: 1.5;
        }

        :host { background: color-mix(in srgb, var(--ink) 72%, transparent); font-family: var(--font-ui, 'Public Sans', sans-serif); }
        .modal, .header, .footer, .steps, .panel, .upload-zone { background: var(--panel); border-color: var(--panel-border); color: var(--text); }
        .modal, .panel, .upload-zone { border-radius: 4px; }
        .title, .panel-title { color: var(--text); }
        .close-btn, .btn, .pin-row button { height: 34px; box-sizing: border-box; padding: 0 14px; border-radius: 4px; border-color: var(--panel-border); background: var(--panel); color: var(--text); }
        .close-btn { width: 34px; padding: 0; }
        .btn:hover, .close-btn:hover, .pin-row button:hover { background: var(--primary-hover); color: var(--text); }
        .btn.primary { border-color: var(--primary); background: var(--primary); color: var(--text); }
        .btn.primary:hover { background: var(--primary-hover); }
        .step { color: var(--text-muted); border-color: var(--panel-border); }
        .step.active { color: var(--text); background: var(--primary); }
        .preview-shell { border-color: var(--panel-border); border-radius: 4px; background-color: var(--ink); background-image: radial-gradient(circle, var(--panel-border) 1px, transparent 1px); }
        .pin-marker.selected { box-shadow: 0 0 0 5px color-mix(in srgb, var(--primary-hover) 52%, transparent); }
        label, .meta, .pin-hint, .upload-zone { color: var(--text-muted); }
        input, textarea, select { border-color: var(--panel-border); border-radius: 4px; background: var(--panel); color: var(--text); }
        input:not([type="file"]), select { height: 34px; }
        input:focus, textarea:focus, select:focus { outline: none; border-color: var(--primary-hover); }
        .pin-row.selected { border-color: var(--primary-hover); border-radius: 4px; background: color-mix(in srgb, var(--primary) 28%, transparent); }
        .placement-actions .btn { height: 34px; }

        .modal:focus { outline: none; }
        .upload-zone { cursor: pointer; transition: border-color 120ms, background 120ms; }
        .upload-zone.drag-over, .preview-shell.drag-over { border-color: var(--primary-hover); border-style: dashed; }
        .upload-icon { font-size: 32px; margin-bottom: 10px; }
        .upload-title { color: var(--text); font-size: 13px; font-weight: 600; margin-bottom: 4px; }
        .upload-sub { font-size: 11px; line-height: 1.5; max-width: 340px; margin: 2px auto 0; }
        .upload-zone input[type="file"] { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
        .preview.placing { cursor: crosshair; }
        .pin-label {
            position: absolute; left: 50%; bottom: calc(100% + 4px); transform: translateX(-50%);
            padding: 1px 4px; border-radius: 3px; background: rgba(0, 0, 0, .72); color: #fff;
            font: 600 10px/1.4 var(--font-ui, sans-serif); white-space: nowrap; pointer-events: none;
        }
        /* Long names would pile up over the board; the selected pin shows its full name. */
        .pin-label { max-width: 56px; overflow: hidden; text-overflow: ellipsis; }
        .pin-marker.selected .pin-label { max-width: none; z-index: 3; }
        .pin-marker { background: #22c55e; box-shadow: 0 0 0 3px rgba(34, 197, 94, .25); }
        .pin-marker.power { background: #ef4444; box-shadow: 0 0 0 3px rgba(239, 68, 68, .25); }
        .pin-marker.ground { background: #111827; box-shadow: 0 0 0 3px rgba(255, 255, 255, .16); }
        .pin-marker.selected { z-index: 2; box-shadow: 0 0 0 5px color-mix(in srgb, var(--primary-hover) 60%, transparent); }
        /* The pin being named stands out, so a beginner sees which marker the name buttons change. */
        .pin-marker.selected { outline: 2px solid #facc15; outline-offset: 3px; transform: translate(-50%, -50%) scale(1.25); }
        .ghost-pin {
            position: absolute; width: 14px; height: 14px; transform: translate(-50%, -50%);
            border: 2px solid #fff; border-radius: 50%; background: rgba(34, 197, 94, .45);
            box-shadow: 0 0 0 1px rgba(0, 0, 0, .6); pointer-events: none; display: none;
        }
        .ghost-pin.snapped { background: rgba(34, 197, 94, .8); }
        .loupe {
            position: fixed; z-index: 10; width: 132px; height: 132px; border-radius: 50%;
            border: 2px solid #fafafa; box-shadow: 0 6px 22px rgba(0, 0, 0, .55), 0 0 0 1px rgba(0, 0, 0, .6);
            background-color: #0c0c0e; background-repeat: no-repeat; pointer-events: none; display: none; overflow: hidden;
        }
        .loupe::before, .loupe::after {
            content: ''; position: absolute; left: 50%; top: 50%; background: rgba(250, 250, 250, .85);
            box-shadow: 0 0 0 1px rgba(0, 0, 0, .45);
        }
        .loupe::before { width: 1px; height: 26px; transform: translate(-50%, -50%); }
        .loupe::after { width: 26px; height: 1px; transform: translate(-50%, -50%); }
        .loupe-dot {
            position: absolute; width: 10px; height: 10px; border-radius: 50%; transform: translate(-50%, -50%);
            border: 2px solid #fff; background: #22c55e; box-shadow: 0 0 0 1px rgba(0, 0, 0, .6); display: none;
        }
        .name-bar {
            display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 0 0 12px; padding: 9px 10px;
            border: 1px solid var(--panel-border, #27272a); border-radius: 6px; font-size: 11px;
        }
        .name-bar .name-what { width: 100%; color: var(--text); }
        .name-bar .name-what strong { font-weight: 600; }
        .chip {
            height: 26px; padding: 0 9px; border-radius: 13px; border: 1px solid var(--panel-border, #3f3f46);
            background: transparent; color: var(--text, #fafafa); font: 600 11px var(--font-ui, sans-serif); cursor: pointer;
        }
        .chip:hover:not(:disabled) { border-color: var(--primary-hover, #22c55e); }
        .chip:disabled { opacity: .35; cursor: default; text-decoration: line-through; }
        .chip.next { margin-left: auto; }
        .snap-toggle { display: flex; align-items: center; gap: 6px; margin: 10px 0 0; font-size: 11px; color: var(--text-muted); }
        .snap-toggle input { margin: 0; width: auto; }
        .row-start {
            position: absolute; width: 14px; height: 14px; transform: translate(-50%, -50%);
            border: 2px dashed #fff; border-radius: 50%; pointer-events: none;
        }
        .row-tool { display: flex; align-items: end; gap: 10px; margin-top: 12px; flex-wrap: wrap; }
        .row-tool .row-count { width: 120px; margin: 0; }
        .row-instruction { flex: 1; min-width: 160px; margin: 0 0 10px; color: var(--text-muted); font-size: 11px; }
        .file-btn { position: relative; }
        .notice {
            margin: 0 0 12px; padding: 9px 10px; border-left: 3px solid var(--accent, #22c55e);
            color: var(--text); background: color-mix(in srgb, var(--accent, #22c55e) 12%, transparent);
            font-size: 11px; line-height: 1.5;
        }
        .field-hint { color: var(--text-muted); font-size: 10px; }
        .suggestion {
            position: absolute; width: 14px; height: 14px; transform: translate(-50%, -50%);
            border: 2px dashed #facc15; border-radius: 50%; background: rgba(250, 204, 21, .18);
            box-shadow: 0 0 0 1px rgba(0, 0, 0, .55); cursor: pointer; pointer-events: auto;
        }
        .suggestion:hover { border-style: solid; border-color: #f87171; background: rgba(248, 113, 113, .3); }
        .suggest-bar {
            display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 0 0 12px; padding: 9px 10px;
            border-left: 3px solid #facc15; background: color-mix(in srgb, #facc15 12%, transparent);
            font-size: 11px; line-height: 1.5;
        }
        .suggest-bar span { flex: 1; min-width: 180px; }
        .notice.looking { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .notice.looking .looking-text { flex: 1; min-width: 160px; }
        .spinner {
            flex: none; width: 12px; height: 12px; border-radius: 50%;
            border: 2px solid color-mix(in srgb, var(--accent, #22c55e) 30%, transparent);
            border-top-color: var(--accent, #22c55e); animation: spin .8s linear infinite;
        }
        @keyframes spin { to { transform: rotate(360deg); } }
        @media (prefers-reduced-motion: reduce) { .spinner { animation-duration: 2.4s; } }
        .count { margin-left: 6px; color: var(--text-muted); font-weight: 400; }
        /* The name gets a whole line so long pin names stay readable; type, X and Y share the next. */
        .pin-row {
            grid-template-columns: minmax(0, 1fr) 68px 68px;
            grid-template-areas: "name name remove" "type x y" "error error error";
            padding: 8px; border: 1px solid transparent; border-radius: 4px;
        }
        .pin-row button { justify-self: end; width: 34px; padding: 0; }
        .pin-row input[type="number"] { padding-right: 4px; }
        .pin-row.selected { padding: 8px; }
        .file-btn { display: inline-flex; margin: 0; }
        .pin-row.invalid input { border-color: #f87171; }
        .pin-error { grid-area: error; color: #fca5a5; font-size: 11px; }
        .save-hint { margin-right: auto; color: var(--text-muted); font-size: 12px; }
        .step.done { color: var(--text); }
        .step { display: flex; align-items: center; gap: 6px; line-height: 1.3; }
        .step svg, .step i { flex: none; }
        .btn { white-space: nowrap; }
        .placement-actions { flex-wrap: wrap; }
        .footer { flex-wrap: wrap; }
        .save-hint, .error { flex: 1 1 160px; min-width: 0; }

        /* With a long pin list, keep the picture in view while the list scrolls. */
        @media (min-width: 761px) {
            .layout > .panel:first-child { position: sticky; top: 0; }
        }

        @media (max-width: 760px) {
            .layout {
                grid-template-columns: 1fr;
            }

            /* Keep the three steps on one line so the form gets the height. */
            .step { padding: 8px 10px; }

            .header, .footer { padding: 10px 12px; }
            .body { padding: 12px; }
            .panel { padding: 12px; }
            .preview-shell { min-height: 240px; padding: 12px; }
            .upload-zone { min-height: 180px; }
        }

        @media (max-width: 480px) {
            .modal {
                width: calc(100vw - 16px);
                max-height: calc(100dvh - 16px);
            }
            .save-hint, .error { flex-basis: 100%; }
        }
    `;

    constructor() {
        super();
        this.open = false;
        this.componentId = null;
        this._reset();
        this._onWindowResize = () => { if (this.open) this.requestUpdate(); };
    }

    connectedCallback() {
        super.connectedCallback();
        window.addEventListener('resize', this._onWindowResize);
    }

    disconnectedCallback() {
        window.removeEventListener('resize', this._onWindowResize);
        this._shellObserver?.disconnect();
        this._observedShell = null;
        this._stopScan();
        super.disconnectedCallback();
    }

    _reset() {
        this._name = '';
        this._description = '';
        this._currentDraw = 0;
        this._imageUrl = '';
        this._imageWidth = 0;
        this._imageHeight = 0;
        this._contentBounds = null;
        this._imageKind = '';
        this._svgDoc = null;
        this._pins = [];
        this._selectedPinIndex = -1;
        this._error = '';
        this._notice = '';
        this._editingComponentId = null;
        this._editingCustom = false;
        this._titleName = '';
        this._sessionComponentId = null;
        this._visualComponent = null;
        this._rowTool = null;
        this._rowCount = 4;
        this._dirty = false;
        this._dragOver = false;
        this._frozenBounds = null;
        this._loading = false;
        // Pins Elera thinks it saw in a photo, waiting for the student to accept.
        this._suggestions = null;
        this._looking = false;
        // Bumped whenever the picture changes, so an old scan's answer is ignored.
        this._scanId = (this._scanId || 0) + 1;
        this._offerMatches = true;
        this._pixelCache = null;
        this._snap ??= true;
        this._history = new PinHistory();
        this._historyTick = 0;
    }

    /** Editing a built-in part: only the visual pin positions may move. */
    get _alignOnly() {
        return Boolean(this._editingComponentId) && !this._editingCustom;
    }

    updated(changedProperties) {
        if (this.open && (changedProperties.has('open') || changedProperties.has('componentId')) &&
            this._sessionComponentId !== (this.componentId || null)) {
            this._beginSession(this.componentId || null);
            return;
        }
        if (this.open && changedProperties.has('open')) {
            this.renderRoot.querySelector('.modal')?.focus();
        }
        this._watchShell(this.open ? this.renderRoot.querySelector('.preview-shell') : null);
        if (this.open && this._alignOnly) this._mountProviderArtwork();
    }

    /**
     * The picture is sized to the room its frame has. Reading that width on
     * every render used to loop forever on some screens: a bigger picture
     * brought a scrollbar, the scrollbar made the frame narrower, the smaller
     * picture removed the scrollbar, and round again until the tab crashed.
     * Now a ResizeObserver reports the width at most once a frame, and the
     * picture only grows again for a change bigger than any scrollbar.
     */
    _watchShell(shell) {
        if (shell === this._observedShell) return;
        this._shellObserver?.disconnect();
        this._observedShell = shell;
        if (!shell) return;
        if (typeof ResizeObserver !== 'function') {
            this._shellWidth = shell.clientWidth || this._shellWidth;
            return;
        }
        this._shellObserver = new ResizeObserver(() => {
            const width = shell.clientWidth;
            const current = this._shellWidth || 0;
            if (!width) return;
            if (width < current - 1 || width > current + SCROLLBAR_ROOM || !current) {
                this._shellWidth = width;
                this.requestUpdate();
            }
        });
        this._shellObserver.observe(shell);
    }

    _beginSession(componentId) {
        this._reset();
        this._sessionComponentId = componentId;
        if (!componentId) return;
        const component = componentLibrary[componentId];
        const part = getPartDefinition(componentId);
        const isCustom = component?.type === 'custom';
        const adapterPins = isCustom ? {} : part?.visualAdapter?.nativePins || {};
        const customPins = Object.fromEntries((component?.customPins || []).map(pin => [pin.name, {
            x: Number(pin.x),
            y: Number(pin.y),
        }]));
        const nativePins = Object.keys(adapterPins).length ? adapterPins : customPins;
        const sourceSize = (!isCustom && part?.visualAdapter?.sourceSize) || component?.size;
        if (!component || !sourceSize?.width || !sourceSize?.height || (!isCustom && !Object.keys(nativePins).length)) {
            this._error = 'This component does not expose editable visual pin coordinates.';
            return;
        }
        this._editingComponentId = componentId;
        this._editingCustom = isCustom;
        this._visualComponent = component;
        this._imageUrl = component.imageUrl || '';
        this._imageKind = /^data:image\/svg/.test(this._imageUrl) ? 'svg' : 'raster';
        this._name = component.name || componentId;
        this._titleName = this._name;
        // The placeholder text saved for parts without a description is not worth editing.
        this._description = component.description === DEFAULT_DESCRIPTION ? '' : component.description || '';
        this._currentDraw = Number(component.currentDraw_mA) || 0;
        this._imageWidth = Number(sourceSize.width);
        this._imageHeight = Number(sourceSize.height);
        this._contentBounds = normalizeContentBounds(component.contentBounds, sourceSize);
        this._pins = Object.entries(nativePins).map(([name, point]) => ({
            name,
            originalName: name,
            type: component.pinMeta?.[name] || PIN.SIGNAL,
            typeSet: true,
            x: Number(point.x),
            y: Number(point.y),
        }));
        this._selectedPinIndex = this._pins.length ? 0 : -1;
    }

    async _requestClose() {
        if (this._rowTool) {
            this._rowTool = null;
            return;
        }
        if (this._dirty) {
            const discard = await confirmDialog({
                title: 'Discard your changes?',
                message: 'The pins and details you set here have not been saved.',
                confirmLabel: 'Discard',
                cancelLabel: 'Keep editing',
                danger: true,
            });
            if (!discard) {
                this.renderRoot.querySelector('.modal')?.focus();
                return;
            }
        }
        this._close();
    }

    _close() {
        this._stopScan();
        this.open = false;
        this.dispatchEvent(new CustomEvent('close', {
            bubbles: true,
            composed: true,
        }));
        this._reset();
    }

    _onFileChange(e) {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) this._loadFile(file);
    }

    _onDragOver(e) {
        if (this._alignOnly || !e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
        this._dragOver = true;
    }

    _onDrop(e) {
        if (this._alignOnly) return;
        e.preventDefault();
        this._dragOver = false;
        const file = e.dataTransfer?.files?.[0];
        if (file) this._loadFile(file);
    }

    async _loadFile(file) {
        const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
        const isRaster = /^image\/(png|jpeg|gif|webp)$/.test(file.type) || /\.(png|jpe?g|gif|webp)$/i.test(file.name);
        if (!isSvg && !isRaster) {
            this._error = 'Please choose a PNG, JPG, WebP or SVG image.';
            return;
        }
        this._loading = true;
        this._error = '';
        try {
            let imageUrl;
            let svgDoc = null;
            if (isSvg) {
                svgDoc = new DOMParser().parseFromString(await file.text(), 'image/svg+xml');
                if (svgDoc.getElementsByTagName('parsererror').length || !withExplicitSvgSize(svgDoc)) {
                    throw new Error('unreadable svg');
                }
                imageUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svgDoc))}`;
            } else {
                imageUrl = await shrinkRasterImage(await readFileAsDataUrl(file));
            }
            if (imageUrl.length > MAX_IMAGE_CHARS) {
                this._error = 'This image is too large to keep in the browser. Try a smaller or simpler file.';
                return;
            }
            const metrics = await measureImageContent(imageUrl);
            const previousSize = { width: this._imageWidth, height: this._imageHeight };
            const replacing = Boolean(this._imageUrl);
            this._imageUrl = imageUrl;
            this._imageKind = isSvg ? 'svg' : 'raster';
            this._svgDoc = svgDoc;
            this._imageWidth = metrics.size.width;
            this._imageHeight = metrics.size.height;
            this._contentBounds = metrics.contentBounds;
            this._name = this._name || file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
            this._dirty = true;
            this._rowTool = null;
            this._suggestions = null;
            this._offerMatches = true;
            this._stopScan();
            if (replacing && this._pins.length) {
                this._remember();
                this._pins = rescalePins(this._pins, previousSize, metrics.size);
                this._notice = 'New image loaded and your pins were kept. Check they still sit on the right spots.';
                return;
            }
            this._pins = [];
            this._selectedPinIndex = -1;
            this._history?.clear();
            this._historyTick = (this._historyTick || 0) + 1;
            // Read the pixels now, so the first click can already snap to a pin.
            queueMicrotask(() => this._snapPixels());
            if (svgDoc) this._detectPins();
            // Photos are not scanned on upload: the student starts a scan with
            // Find pins, so a slow scan never greets them on a weak computer.
            else this._notice = 'Click on each pin in the picture to place it, or press Find pins and Elera will look for them.';
        } catch {
            this._error = 'Could not read that image. Try saving it again as PNG or SVG.';
        } finally {
            this._loading = false;
        }
    }

    /** Find pins in the uploaded SVG and put markers on them. */
    async _detectPins() {
        let doc = this._svgDoc;
        if (!doc && this._imageKind === 'svg') {
            try {
                const text = decodeURIComponent(this._imageUrl.slice(this._imageUrl.indexOf(',') + 1));
                doc = new DOMParser().parseFromString(text, 'image/svg+xml');
            } catch {
                doc = null;
            }
        }
        const result = doc ? detectSvgPins(doc) : { pins: [] };
        if (!result.pins.length) {
            this._notice = 'No pins were found in this SVG. Click on the image where each pin is, or use Add pin row.';
            return;
        }
        if (this._pins.length) {
            const replace = await confirmDialog({
                title: 'Replace your pins?',
                message: `Found ${result.pins.length} pins in the SVG. They will replace the ${this._pins.length} pins you placed.`,
                confirmLabel: 'Replace pins',
            });
            this.renderRoot.querySelector('.modal')?.focus();
            if (!replace) return;
        }
        // Keep the old names of a saved part so its wires can follow.
        const originals = this._pins.map(pin => pin.originalName).filter(Boolean);
        this._remember();
        this._pins = result.pins.map(pin => ({
            ...pin,
            originalName: originals.includes(pin.name) ? pin.name : undefined,
            typeSet: false,
        }));
        this._selectedPinIndex = 0;
        this._dirty = true;
        const named = result.method === 'labelled' || result.pins.some(pin => !/^PIN\d+$/.test(pin.name));
        this._notice = `Found ${result.pins.length} ${result.pins.length === 1 ? 'pin' : 'pins'} automatically. ` +
            (named ? 'Check each marker sits on its pin and the names match the board.'
                : 'Check each marker sits on its pin, then rename them to match the labels on the board.');
    }

    /** Look for header pins and pads in a photo and offer them as suggestions. */
    async _findPhotoPins() {
        const scan = ++this._scanId;
        const stale = () => scan !== this._scanId;
        this._suggestions = null;
        this._looking = true;
        this._notice = '';
        let found = [];
        let slow = false;
        try {
            const result = await this._scanPhoto('detect');
            if (stale()) return;
            slow = !!result.timedOut;
            found = this._withoutPlacedPins(result.pins, result.pitch);
        } catch (error) {
            if (error instanceof ScanCancelled) return;
            found = [];
        } finally {
            if (!stale()) this._looking = false;
        }
        if (stale()) return;
        if (found.length) this._suggestions = { kind: 'photo', pins: found };
        else if (slow) this._notice = SLOW_SCAN_NOTICE;
        else this._notice = 'Elera could not spot the pins in this photo. Click on one pin and Elera will look for the others like it. For a header, you can also use Add pin row.';
    }

    /** The student stopped a scan: keep the page and let them place pins by hand. */
    _cancelScan() {
        this._stopScan();
        // A clicked pin no longer starts a new scan; Find pins still does.
        this._offerMatches = false;
        this._notice = 'Scan stopped. Click on each pin in the picture to place it, or use Add pin row for a header.';
    }

    /** Ignore and stop any scan in progress. */
    _stopScan() {
        this._scanId = (this._scanId || 0) + 1;
        if (this._looking) photoPinScanner().cancel();
        this._looking = false;
    }

    /**
     * Run one scan on the current photo. Very large pictures are scanned at a
     * smaller size (the detector shrinks them anyway) and the pins are scaled back.
     */
    async _scanPhoto(kind, point = null) {
        const width = Math.round(this._imageWidth);
        const height = Math.round(this._imageHeight);
        const scale = Math.min(1, MAX_SCAN_SIDE / Math.max(width, height, 1));
        const scanWidth = Math.max(1, Math.round(width * scale));
        const scanHeight = Math.max(1, Math.round(height * scale));
        const pixels = await this._readPixels(scanWidth, scanHeight);
        const scanner = photoPinScanner();
        const result = kind === 'match'
            ? await scanner.match(pixels, scanWidth, scanHeight, { x: point.x * scale, y: point.y * scale })
            : await scanner.detect(pixels, scanWidth, scanHeight);
        if (scale === 1) return result;
        return {
            ...result,
            pins: result.pins.map(pin => ({ ...pin, x: pin.x / scale, y: pin.y / scale })),
            pitch: result.pitch / scale,
        };
    }

    /** The student placed a pin on a photo: offer the pins that look like it. */
    async _offerMatchingPins(point, { replace = false } = {}) {
        if (this._imageKind !== 'raster' || (this._suggestions && !replace) || !this._offerMatches || this._looking) return;
        const replacing = this._suggestions;
        const scan = ++this._scanId;
        const stale = () => scan !== this._scanId;
        this._looking = true;
        let found = [];
        try {
            const result = await this._scanPhoto('match', point);
            if (stale()) return;
            if (result.timedOut) {
                // This picture is too slow to match on this computer; stop trying on every click.
                this._offerMatches = false;
                if (!replacing) this._notice = SLOW_SCAN_NOTICE;
            }
            found = this._withoutPlacedPins(result.pins, result.pitch);
        } catch (error) {
            if (error instanceof ScanCancelled) return;
            found = [];
        } finally {
            if (!stale()) this._looking = false;
        }
        if (stale() || this._suggestions !== replacing || found.length < 2) return;
        this._suggestions = { kind: 'match', pins: found };
    }

    async _readPixels(width, height) {
        const cache = this._pixelCache;
        if (cache?.url !== this._imageUrl || cache.width !== width || cache.height !== height) {
            const url = this._imageUrl;
            const pixels = await readImagePixels(url, width, height);
            this._pixelCache = { url, width, height, pixels };
        }
        return this._pixelCache.pixels;
    }

    /** Skip suggestions that sit on a pin the student already placed. */
    _withoutPlacedPins(pins, pitch) {
        const near = Math.max(4, (pitch || 0) * .4);
        return pins
            .filter(pin => pin.x >= 0 && pin.y >= 0 && pin.x <= this._imageWidth && pin.y <= this._imageHeight)
            .filter(pin => !this._pins.some(placed => Math.hypot(placed.x - pin.x, placed.y - pin.y) < near))
            .map(pin => ({ x: pin.x, y: pin.y }));
    }

    _acceptSuggestions() {
        // A suggestion on a pin placed since the scan would stack two pins on one spot.
        const pins = dropOverlapping(this._suggestions?.pins || [], this._pins, this._hitRadius());
        if (!pins.length) {
            this._suggestions = null;
            return;
        }
        this._remember();
        const added = [];
        for (const pin of pins) {
            added.push({
                name: nextPinName([...this._pins, ...added]),
                type: PIN.SIGNAL,
                typeSet: false,
                x: this._clampCoord(pin.x, this._imageWidth),
                y: this._clampCoord(pin.y, this._imageHeight),
            });
        }
        this._pins = [...this._pins, ...added];
        // Naming starts with the first pin that still needs a name, in board order.
        const first = nextUnnamedPin(this._pins, -1);
        this._selectedPinIndex = first !== -1 ? first : this._pins.length - added.length;
        this._suggestions = null;
        this._dirty = true;
        // The name bar above the picture says what to do next.
        this._notice = '';
    }

    _dismissSuggestions() {
        // Saying no once is enough: stop offering look-alikes for this image.
        if (this._suggestions?.kind === 'match') this._offerMatches = false;
        this._suggestions = null;
    }

    _dropSuggestion(index) {
        const pins = this._suggestions.pins.filter((_, i) => i !== index);
        this._suggestions = pins.length ? { ...this._suggestions, pins } : null;
    }

    _findPins() {
        if (this._imageKind === 'raster') {
            this._offerMatches = true;
            this._findPhotoPins();
        } else {
            this._detectPins();
        }
    }

    _addPinAt(point) {
        this._remember();
        const name = nextPinName(this._pins);
        this._pins = [...this._pins, { name, type: PIN.SIGNAL, typeSet: false, x: point.x, y: point.y }];
        this._selectedPinIndex = this._pins.length - 1;
        this._dirty = true;
        this._notice = '';
    }

    // ------------------------------------------------------------ undo

    _pinState() {
        return { pins: this._pins, selected: this._selectedPinIndex };
    }

    /** Call just before changing the pins, so the change can be undone. */
    _remember(key = null) {
        this._history ??= new PinHistory();
        this._history.record(this._pinState(), key);
        this._historyTick = (this._historyTick || 0) + 1;
    }

    _restore(state) {
        if (!state) return;
        this._pins = state.pins;
        this._selectedPinIndex = Math.min(state.selected, this._pins.length - 1);
        this._suggestions = null;
        this._dirty = true;
        this._historyTick = (this._historyTick || 0) + 1;
    }

    _undo() {
        this._restore(this._history?.undo(this._pinState()));
    }

    _redo() {
        this._restore(this._history?.redo(this._pinState()));
    }

    // ------------------------------------------------------------ placing helpers

    /** Image pixels per screen pixel in the preview. */
    _imagePerScreen() {
        const rect = this.renderRoot.querySelector('.preview')?.getBoundingClientRect();
        const bounds = this._previewBounds();
        return rect?.width ? bounds.width / rect.width : 1 / this._previewScale();
    }

    /** How close to a marker a click counts as a click on that pin, in image pixels. */
    _hitRadius() {
        return Math.max(2, 11 * this._imagePerScreen());
    }

    /** Pixels of the picture for snapping; null until they have been read once. */
    _snapPixels() {
        if (!this._imageUrl || this._alignOnly) return null;
        const width = Math.round(this._imageWidth);
        const height = Math.round(this._imageHeight);
        const scale = Math.min(1, MAX_SCAN_SIDE / Math.max(width, height, 1));
        const w = Math.max(1, Math.round(width * scale));
        const h = Math.max(1, Math.round(height * scale));
        const cache = this._pixelCache;
        if (cache?.url === this._imageUrl && cache.width === w && cache.height === h) return { ...cache, scale };
        if (!this._readingPixels) {
            this._readingPixels = this._readPixels(w, h).catch(() => null).finally(() => { this._readingPixels = null; });
        }
        return null;
    }

    /** A rough point moved to the centre of the pad under it, when snapping is on. */
    _snapped(point, event) {
        if (!this._snap || event?.altKey) return { ...point, snapped: false };
        const source = this._snapPixels();
        if (!source) return { ...point, snapped: false };
        const { pixels, width, height, scale } = source;
        const result = snapToPinCentre(pixels, width, height, { x: point.x * scale, y: point.y * scale },
            { radius: snapRadius(width, height) });
        if (!result.snapped) return { ...point, snapped: false };
        return {
            x: this._clampCoord(roundCoord(result.x / scale), this._imageWidth),
            y: this._clampCoord(roundCoord(result.y / scale), this._imageHeight),
            snapped: true,
        };
    }

    _setQuickName(name) {
        const index = this._selectedPinIndex;
        if (!this._pins[index]) return;
        this._remember();
        this._updatePin(index, { name });
        const next = nextUnnamedPin(this._pins, index);
        if (next !== -1) this._selectedPinIndex = next;
    }

    _selectNextPin(step = 1) {
        if (!this._pins.length) return;
        const from = this._selectedPinIndex < 0 ? (step > 0 ? -1 : 0) : this._selectedPinIndex;
        this._selectedPinIndex = (from + step + this._pins.length) % this._pins.length;
    }

    // ------------------------------------------------------------ magnifier

    _loupeParts() {
        const root = this.renderRoot;
        return {
            loupe: root.querySelector('.loupe'),
            dot: root.querySelector('.loupe-dot'),
            ghost: root.querySelector('.ghost-pin'),
            preview: root.querySelector('.preview'),
        };
    }

    /** Show the magnifier around an image point, near the pointer at (clientX, clientY). */
    _showLoupe(point, clientX, clientY, { ghost = null } = {}) {
        const { loupe, dot, ghost: ghostEl, preview } = this._loupeParts();
        if (!loupe || !preview || this._alignOnly) return;
        const rect = preview.getBoundingClientRect();
        const bounds = this._previewBounds();
        const scale = rect.width / bounds.width;
        const zoom = LOUPE_ZOOM;
        const size = 132;
        const px = (point.x * scale) * zoom;
        const py = (point.y * scale) * zoom;
        loupe.style.backgroundImage = `url("${this._imageUrl}")`;
        loupe.style.backgroundSize = `${this._imageWidth * scale * zoom}px ${this._imageHeight * scale * zoom}px`;
        loupe.style.backgroundPosition = `${size / 2 - px}px ${size / 2 - py}px`;
        // Above and to the right of the pointer, flipped where it would leave the screen.
        let left = clientX + 24;
        let top = clientY - size - 24;
        if (left + size > window.innerWidth - 8) left = clientX - size - 24;
        if (top < 8) top = clientY + 24;
        loupe.style.left = `${left}px`;
        loupe.style.top = `${top}px`;
        loupe.style.display = 'block';
        if (dot) {
            if (ghost?.snapped) {
                dot.style.left = `${size / 2 + (ghost.x - point.x) * scale * zoom}px`;
                dot.style.top = `${size / 2 + (ghost.y - point.y) * scale * zoom}px`;
                dot.style.display = 'block';
            } else dot.style.display = 'none';
        }
        if (ghostEl) {
            if (ghost) {
                ghostEl.style.left = `${(ghost.x - bounds.x) / bounds.width * 100}%`;
                ghostEl.style.top = `${(ghost.y - bounds.y) / bounds.height * 100}%`;
                ghostEl.classList.toggle('snapped', Boolean(ghost.snapped));
                ghostEl.style.display = 'block';
            } else ghostEl.style.display = 'none';
        }
    }

    _hideLoupe() {
        const { loupe, ghost } = this._loupeParts();
        if (loupe) loupe.style.display = 'none';
        if (ghost) ghost.style.display = 'none';
        cancelAnimationFrame(this._hoverFrame);
        this._hoverFrame = 0;
    }

    _onPreviewHover(e) {
        if (this._alignOnly || !this._imageUrl || this._dragging || e.pointerType === 'touch') return;
        const { clientX, clientY, altKey } = e;
        const target = e.target;
        if (target?.closest?.('.pin-marker, .suggestion')) {
            this._hideLoupe();
            return;
        }
        // One update a frame is plenty, and keeps slow computers smooth.
        cancelAnimationFrame(this._hoverFrame);
        this._hoverFrame = requestAnimationFrame(() => {
            this._hoverFrame = 0;
            const point = this._pointFromEvent({ clientX, clientY });
            const onPin = pinAt(this._pins, point, this._hitRadius()) !== -1;
            const ghost = onPin ? null : this._snapped(point, { altKey });
            this._showLoupe(point, clientX, clientY, { ghost });
        });
    }


    _startRowTool() {
        this._rowTool = { start: null };
        this._notice = '';
    }

    _onPreviewClick(e) {
        if (this._alignOnly || !this._imageUrl) return;
        const rough = this._pointFromEvent(e);
        // A click right beside a marker means that pin, not a second pin on top of it.
        const hit = this._rowTool ? -1 : pinAt(this._pins, rough, this._hitRadius());
        if (hit !== -1) {
            this._selectPin(hit);
            return;
        }
        const { snapped, ...point } = this._snapped(rough, e);
        if (this._rowTool) {
            if (!this._rowTool.start) {
                this._rowTool = { start: point };
                return;
            }
            const row = layoutPinRow(this._rowTool.start, point, this._rowCount, this._pins)
                .map(pin => ({ ...pin, typeSet: false }));
            this._remember();
            this._pins = [...this._pins, ...row];
            const first = nextUnnamedPin(this._pins, -1);
            this._selectedPinIndex = first !== -1 ? first : this._pins.length - row.length;
            this._rowTool = null;
            this._dirty = true;
            this._notice = '';
            return;
        }
        if (this._suggestions) {
            // A pin placed by hand replaces any suggestion on the same spot.
            const pins = this._suggestions.pins.filter(pin => Math.hypot(pin.x - point.x, pin.y - point.y) > 6);
            const onSuggestion = pins.length < this._suggestions.pins.length;
            this._suggestions = pins.length ? { ...this._suggestions, pins } : null;
            this._addPinAt(point);
            // A click away from the guesses means they missed: look for pins like this one instead.
            if (!onSuggestion && this._suggestions?.kind === 'photo') this._offerMatchingPins(point, { replace: true });
            return;
        }
        this._addPinAt(point);
        this._offerMatchingPins(point);
    }

    _updatePin(index, patch) {
        this._pins = this._pins.map((pin, i) => {
            if (i !== index) return pin;
            const next = { ...pin, ...patch };
            if ('x' in patch) next.x = this._clampCoord(patch.x, this._imageWidth);
            if ('y' in patch) next.y = this._clampCoord(patch.y, this._imageHeight);
            if ('type' in patch) next.typeSet = true;
            if ('name' in patch && !pin.typeSet) next.type = guessPinType(patch.name);
            return next;
        });
        this._dirty = true;
    }

    _removePin(index) {
        this._remember();
        this._pins = this._pins.filter((_, i) => i !== index);
        if (!this._pins.length) this._selectedPinIndex = -1;
        else if (this._selectedPinIndex >= index) this._selectedPinIndex = Math.max(0, this._selectedPinIndex - 1);
        this._dirty = true;
    }

    _onKeyDown(e) {
        e.stopPropagation();
        if (e.key === 'Escape') {
            e.preventDefault();
            this._requestClose();
            return;
        }
        const typing = e.composedPath().some(node => ['INPUT', 'TEXTAREA', 'SELECT'].includes(node?.tagName));
        if (typing) return;
        const mod = e.ctrlKey || e.metaKey;
        if (mod && !this._alignOnly && (e.key === 'z' || e.key === 'Z')) {
            e.preventDefault();
            if (e.shiftKey) this._redo();
            else this._undo();
            return;
        }
        if (mod && !this._alignOnly && (e.key === 'y' || e.key === 'Y')) {
            e.preventDefault();
            this._redo();
            return;
        }
        if (e.key === 'Tab' && this._pins.length && e.target === this.renderRoot.querySelector('.modal')) {
            e.preventDefault();
            this._selectNextPin(e.shiftKey ? -1 : 1);
            return;
        }
        const pin = this._pins[this._selectedPinIndex];
        if (!pin) return;
        if ((e.key === 'Delete' || e.key === 'Backspace') && !this._alignOnly) {
            e.preventDefault();
            this._removePin(this._selectedPinIndex);
            return;
        }
        const step = e.shiftKey ? 10 : this._alignOnly ? .1 : 1;
        const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
        if (!moves[e.key]) return;
        e.preventDefault();
        const [dx, dy] = moves[e.key];
        this._remember(`nudge-${this._selectedPinIndex}`);
        this._updatePin(this._selectedPinIndex, { x: pin.x + dx, y: pin.y + dy });
    }

    _stopShortcutPropagation(e) {
        e.stopPropagation();
    }

    _selectPin(index) {
        this._selectedPinIndex = index;
    }

    _clampCoord(value, max) {
        const num = Number(value);
        if (!Number.isFinite(num)) return 0;
        return Math.max(0, Math.min(max, Math.round(num * 100) / 100));
    }

    _pointFromEvent(e) {
        const preview = this.renderRoot.querySelector('.preview');
        const rect = preview.getBoundingClientRect();
        const bounds = this._previewBounds();
        const x = bounds.x + (e.clientX - rect.left) / rect.width * bounds.width;
        const y = bounds.y + (e.clientY - rect.top) / rect.height * bounds.height;
        // Built-in parts are aligned to a hundredth; uploaded art to a tenth of a pixel.
        const round = this._alignOnly ? (v => v) : roundCoord;
        return {
            x: this._clampCoord(round(x), this._imageWidth),
            y: this._clampCoord(round(y), this._imageHeight),
        };
    }

    _startPinDrag(e, index) {
        e.preventDefault();
        e.stopPropagation();
        this._selectPin(index);
        this.renderRoot.querySelector('.modal')?.focus();

        const marker = e.currentTarget;
        marker.setPointerCapture(e.pointerId);
        // The preview frame grows to fit pins; hold it still while dragging.
        this._frozenBounds = this._previewBounds();
        this._dragging = true;
        this._hideLoupe();
        const startX = e.clientX;
        const startY = e.clientY;
        let moved = false;

        const onMove = (moveEvent) => {
            if (!moved && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 3) return;
            if (!moved && !this._alignOnly) this._remember();
            moved = true;
            const point = this._pointFromEvent(moveEvent);
            this._updatePin(index, point);
            if (!this._alignOnly) {
                // On touch the finger hides the pin, so the magnifier sits above it.
                const lift = moveEvent.pointerType === 'touch' ? 60 : 0;
                this._showLoupe(point, moveEvent.clientX, moveEvent.clientY - lift);
            }
        };

        const onUp = (upEvent) => {
            marker.releasePointerCapture(upEvent.pointerId);
            marker.removeEventListener('pointermove', onMove);
            marker.removeEventListener('pointerup', onUp);
            marker.removeEventListener('pointercancel', onUp);
            this._frozenBounds = null;
            this._dragging = false;
            this._hideLoupe();
            if (moved && !this._alignOnly && upEvent.type === 'pointerup') {
                const { snapped, ...point } = this._snapped(this._pointFromEvent(upEvent), upEvent);
                if (snapped) this._updatePin(index, point);
            }
            this.requestUpdate();
        };

        marker.addEventListener('pointermove', onMove);
        marker.addEventListener('pointerup', onUp);
        marker.addEventListener('pointercancel', onUp);
    }

    _pinClass(pin) {
        const type = String(pin?.type || '').toUpperCase();
        if (type === PIN.VCC) return 'power';
        if (type === PIN.GND) return 'ground';
        const name = guessPinType(pin?.name);
        if (type === PIN.SIGNAL && name === PIN.VCC) return 'power';
        if (type === PIN.SIGNAL && name === PIN.GND) return 'ground';
        return 'signal';
    }

    _pinMarkerStyle(pin) {
        const bounds = this._previewBounds();
        const left = (pin.x - bounds.x) / bounds.width * 100;
        const top = (pin.y - bounds.y) / bounds.height * 100;
        return `left:${left}%; top:${top}%;`;
    }

    _previewScale() {
        if (!(this._imageWidth > 0) || !(this._imageHeight > 0)) return 1;
        const bounds = this._previewBounds();
        const room = Math.max(160, (this._shellWidth || 520) - 44);
        const fit = Math.min(room / bounds.width, 400 / bounds.height);
        if (!this._alignOnly) return Math.min(4, fit);
        return Math.max(.2, Math.min(8, fit, Math.max(1, 300 / bounds.width)));
    }

    _previewStyle() {
        const scale = this._previewScale();
        const bounds = this._previewBounds();
        return `width:${bounds.width * scale}px; height:${bounds.height * scale}px;`;
    }

    _previewBounds() {
        if (this._frozenBounds) return this._frozenBounds;
        const content = normalizeContentBounds(this._contentBounds, {
            width: this._imageWidth,
            height: this._imageHeight,
        });
        const xs = [content.x, content.x + content.width, ...this._pins.map(pin => Number(pin.x)).filter(Number.isFinite)];
        const ys = [content.y, content.y + content.height, ...this._pins.map(pin => Number(pin.y)).filter(Number.isFinite)];
        const x = Math.max(0, Math.min(...xs));
        const y = Math.max(0, Math.min(...ys));
        return {
            x,
            y,
            width: Math.max(1, Math.min(this._imageWidth, Math.max(...xs)) - x),
            height: Math.max(1, Math.min(this._imageHeight, Math.max(...ys)) - y),
        };
    }

    _customImageStyle() {
        const scale = this._previewScale();
        const bounds = this._previewBounds();
        return `position:absolute;left:${-bounds.x * scale}px;top:${-bounds.y * scale}px;` +
            `width:${this._imageWidth * scale}px;height:${this._imageHeight * scale}px;max-width:none;max-height:none;`;
    }

    _mountProviderArtwork() {
        const mount = this.renderRoot.querySelector('.provider-artwork-mount');
        if (!mount) return;
        const component = componentLibrary[this._editingComponentId] || this._visualComponent;
        let artwork = mount.firstElementChild;
        if (!artwork || mount.dataset.componentId !== this._editingComponentId) {
            artwork = createPartVisualElement(component);
            if (!artwork) return;
            artwork.classList.add('provider-artwork');
            mount.replaceChildren(artwork);
            mount.dataset.componentId = this._editingComponentId;
        }
        const scale = this._previewScale();
        const bounds = this._previewBounds();
        artwork.style.left = `${-bounds.x * scale}px`;
        artwork.style.top = `${-bounds.y * scale}px`;
        artwork.style.width = `${this._imageWidth}px`;
        artwork.style.height = `${this._imageHeight}px`;
        artwork.style.transform = `scale(${scale})`;
    }

    _slugify(value) {
        return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom-component';
    }

    /** What still stops the part from being saved, in one short sentence. */
    _saveBlocker() {
        if (!this._editingComponentId && !this._imageUrl) return 'Upload an image of the part first.';
        if (!this._name.trim()) return 'Give the component a name.';
        if (this._alignOnly) return '';
        return validateBuilderPins(this._pins).message;
    }

    _canSave() {
        return !this._saveBlocker();
    }

    _pinChanges() {
        const renames = {};
        const kept = new Set();
        for (const pin of this._pins) {
            if (!pin.originalName) continue;
            kept.add(pin.originalName);
            if (pin.name.trim() !== pin.originalName) renames[pin.originalName] = pin.name.trim();
        }
        const removed = (this._visualComponent?.customPins || []).map(pin => pin.name).filter(name => !kept.has(name));
        return { renames, removed };
    }

    async _save() {
        const blocker = this._saveBlocker();
        if (blocker) {
            this._error = blocker;
            return;
        }

        if (this._alignOnly) {
            const nativePins = Object.fromEntries(this._pins.map(pin => [pin.name, {
                x: Number(pin.x),
                y: Number(pin.y),
            }]));
            const saved = registerComponentVisualOverride(this._editingComponentId, { nativePins });
            if (!saved) {
                this._error = 'Could not save the visual pin alignment.';
                return;
            }
            this.dispatchEvent(new CustomEvent('component-updated', {
                detail: { componentId: this._editingComponentId, visualOverride: saved },
                bubbles: true,
                composed: true,
            }));
            this._close();
            return;
        }

        const customPins = this._pins.map(pin => ({
            name: pin.name.trim(),
            type: pin.type || PIN.SIGNAL,
            x: Number(pin.x),
            y: Number(pin.y),
        }));
        const details = {
            name: this._name.trim(),
            description: this._description.trim() || DEFAULT_DESCRIPTION,
            imageUrl: this._imageUrl,
            size: { width: this._imageWidth, height: this._imageHeight },
            contentBounds: this._contentBounds,
            customPins,
            pinMeta: Object.fromEntries(customPins.map(pin => [pin.name, pin.type])),
            currentDraw_mA: Math.max(0, Number(this._currentDraw) || 0),
        };

        if (this._editingCustom) {
            const pinChanges = this._pinChanges();
            const { removedWires } = migrateCustomPinRefs(
                physicalCircuitStore.project, this._editingComponentId, pinChanges.renames, pinChanges.removed,
            );
            if (removedWires > 0) {
                const proceed = await confirmDialog({
                    title: 'Remove connected wires?',
                    message: `${removedWires} ${removedWires === 1 ? 'wire is' : 'wires are'} connected to pins you removed. ` +
                        'Saving will delete them from your circuit.',
                    confirmLabel: 'Save and remove wires',
                    danger: true,
                });
                this.renderRoot.querySelector('.modal')?.focus();
                if (!proceed) return;
            }
            const current = componentLibrary[this._editingComponentId];
            const saved = registerCustomComponent({ ...current, ...details, id: this._editingComponentId });
            if (!saved) {
                this._error = 'Not enough browser storage to save this part. Try a smaller image.';
                return;
            }
            this.dispatchEvent(new CustomEvent('component-updated', {
                detail: { componentId: this._editingComponentId, component: saved, pinChanges },
                bubbles: true,
                composed: true,
            }));
            this._close();
            return;
        }

        const saved = registerCustomComponent({
            id: `custom-${this._slugify(this._name)}-${Date.now()}`,
            ...details,
        });

        if (!saved) {
            this._error = 'Not enough browser storage to save this part. Try a smaller image, or delete parts you no longer use.';
            return;
        }

        this.dispatchEvent(new CustomEvent('component-created', {
            detail: { component: saved },
            bubbles: true,
            composed: true,
        }));
        this._close();
    }

    _resetVisualOverride() {
        const componentId = this._editingComponentId;
        if (!componentId || !resetComponentVisualOverride(componentId)) return;
        this._beginSession(componentId);
        this._error = '';
    }

    _renderPreview() {
        if (this._alignOnly) {
            return html`
                <div class="preview-shell">
                    <div class="preview" style=${this._previewStyle()}>
                        <div class="provider-artwork-mount"></div>
                        ${this._renderPinMarkers()}
                    </div>
                </div>
            `;
        }
        if (!this._imageUrl) {
            return html`
                <label class="upload-zone ${this._dragOver ? 'drag-over' : ''}"
                    @dragover=${this._onDragOver}
                    @dragleave=${() => { this._dragOver = false; }}
                    @drop=${this._onDrop}>
                    <div>
                        <div class="upload-icon">${faIcon('upload')}</div>
                        <div class="upload-title">${this._loading ? 'Reading image…' : 'Drop an image of your part here'}</div>
                        <div class="upload-sub">or click to choose a PNG, JPG or SVG file</div>
                        <div class="upload-sub">A straight-on top view with the pins visible works best. Elera will try to find the pins for you.</div>
                        <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.svg" @change=${this._onFileChange} />
                    </div>
                </label>
            `;
        }

        const start = this._rowTool?.start;
        const bounds = this._previewBounds();
        return html`
            <div class="preview-shell ${this._dragOver ? 'drag-over' : ''}"
                @dragover=${this._onDragOver}
                @dragleave=${() => { this._dragOver = false; }}
                @drop=${this._onDrop}>
                <div class="preview placing" style=${this._previewStyle()} @click=${this._onPreviewClick}
                    @pointermove=${this._onPreviewHover} @pointerleave=${this._hideLoupe}>
                    <img src=${this._imageUrl} alt="Custom component preview" style=${this._customImageStyle()} />
                    <span class="ghost-pin" aria-hidden="true"></span>
                    ${this._renderPinMarkers()}
                    ${this._renderSuggestions()}
                    ${start ? html`<span class="row-start" style="left:${(start.x - bounds.x) / bounds.width * 100}%; top:${(start.y - bounds.y) / bounds.height * 100}%;"></span>` : ''}
                </div>
                <div class="loupe" aria-hidden="true"><span class="loupe-dot"></span></div>
            </div>
        `;
    }

    _renderPinMarkers() {
        return this._pins.map((pin, index) => html`
            <span
                class="pin-marker ${this._pinClass(pin)} ${this._selectedPinIndex === index ? 'selected' : ''}"
                style=${this._pinMarkerStyle(pin)}
                title=${pin.name}
                @pointerdown=${e => this._startPinDrag(e, index)}
                @click=${e => e.stopPropagation()}
            ><span class="pin-label">${pin.name || '?'}</span></span>
        `);
    }

    _renderSuggestions() {
        if (!this._suggestions || this._rowTool) return '';
        return this._suggestions.pins.map((pin, index) => html`
            <span class="suggestion" style=${this._pinMarkerStyle(pin)} title="Not a pin? Click to remove it"
                @pointerdown=${e => e.stopPropagation()}
                @click=${e => { e.stopPropagation(); this._dropSuggestion(index); }}></span>
        `);
    }

    _renderSuggestionBar() {
        const count = this._suggestions?.pins.length || 0;
        if (!count) return '';
        const what = this._suggestions.kind === 'match'
            ? `Found ${count} more ${count === 1 ? 'pin' : 'pins'} that look like the one you placed`
            : `Elera found ${count} possible ${count === 1 ? 'pin' : 'pins'}`;
        return html`
            <div class="suggest-bar" role="status">
                <span>${what} (yellow dashed circles). Click any circle that is not a pin to remove it.</span>
                <button class="btn primary" @click=${this._acceptSuggestions}>${faIcon('check')} Use ${count === 1 ? 'this pin' : 'these pins'}</button>
                <button class="btn" @click=${this._dismissSuggestions}>Dismiss</button>
            </div>
        `;
    }

    _renderPlacementTools() {
        if (!this._imageUrl && !this._editingComponentId) return '';
        if (this._alignOnly) {
            return html`<p class="pin-hint">Drag a marker onto its pin, or select it and use the arrow keys. Exact X/Y values can be typed in the pin list.</p>`;
        }
        if (this._rowTool) {
            return html`
                <div class="row-tool">
                    <label class="row-count">
                        Pins in the row
                        <input type="number" min="2" max="64" .value=${String(this._rowCount)}
                            @change=${e => { this._rowCount = Math.max(2, Math.min(64, Math.round(Number(e.target.value) || 2))); }} />
                    </label>
                    <span class="row-instruction">Count every pin in the header, even ones you will not use.</span>
                    <button class="btn" @click=${() => { this._rowTool = null; }}>Cancel</button>
                </div>
            `;
        }
        return html`
            <div class="placement-actions">
                <button class="btn" @click=${this._startRowTool} title="Place a whole header of evenly spaced pins with two clicks">
                    ${faIcon('plus')} Add pin row
                </button>
                ${this._imageKind ? html`
                    <button class="btn" @click=${this._findPins} ?disabled=${this._looking}
                        title=${this._imageKind === 'svg' ? 'Look for pins in the SVG drawing' : 'Look for header pins and pads in the photo'}>
                        ${faIcon('wand')} Find pins
                    </button>
                ` : ''}
                <label class="btn file-btn" title="Use a different picture and keep the pins">
                    ${faIcon('upload')} Replace image
                    <input type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.svg" @change=${this._onFileChange} />
                </label>
                <button class="btn" @click=${this._undo} ?disabled=${!this._history?.canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
                    ${faIcon('rotateLeft')} Undo
                </button>
                <button class="btn" @click=${this._redo} ?disabled=${!this._history?.canRedo} title="Redo (Ctrl+Y)" aria-label="Redo">Redo</button>
            </div>
            <label class="snap-toggle">
                <input type="checkbox" .checked=${this._snap} @change=${e => { this._snap = e.target.checked; }} />
                Snap to the centre of each pin (hold Alt to place a pin exactly where you click)
            </label>
            <p class="pin-hint">${this._imageKind === 'raster' ? 'Click on a pin to add it, and Elera will look for the others like it. ' : 'Click on the image to add a pin. '}The magnifier shows where the pin will go. Drag a marker to move it, or select it and use the arrow keys (Shift for bigger steps, Delete to remove, Ctrl+Z to undo).</p>
        `;
    }

    /** One-click names for the selected pin; naming moves on to the next unnamed pin. */
    _renderNameBar() {
        const pin = this._pins[this._selectedPinIndex];
        if (!pin || this._alignOnly) return '';
        const used = new Set(this._pins.filter((_, i) => i !== this._selectedPinIndex)
            .map(other => String(other.name || '').trim().toUpperCase()));
        const left = this._pins.filter(other => /^PIN\d+$/i.test(String(other.name || '').trim())).length;
        return html`
            <div class="name-bar" role="group" aria-label="Name the selected pin">
                <span class="name-what">Name <strong>${pin.name || 'this pin'}</strong> (the highlighted marker) the way it is printed on the board:</span>
                ${QUICK_PIN_NAMES.map(name => html`
                    <button class="chip" ?disabled=${used.has(name)} @click=${() => this._setQuickName(name)}
                        title=${used.has(name) ? `Another pin is already called ${name}` : `Call this pin ${name}`}>${name}</button>
                `)}
                <button class="chip next" @click=${() => this._selectNextPin(1)} title="Select the next pin (Tab)">Next pin ›</button>
                ${left ? html`<span class="field-hint" style="width:100%">${left} ${left === 1 ? 'pin still has' : 'pins still have'} a placeholder name. Other names can be typed in the pin list.</span>` : ''}
            </div>
        `;
    }

    _renderSteps() {
        const hasArt = Boolean(this._imageUrl || this._editingComponentId);
        const step = !hasArt ? 1 : this._pins.length === 0 || this._rowTool ? 2 : 3;
        const labels = [this._editingComponentId ? 'Artwork' : 'Upload image', 'Place pins', 'Name and check'];
        return html`
            <div class="steps">
                ${labels.map((label, index) => html`
                    <div class="step ${step === index + 1 ? 'active' : ''} ${step > index + 1 ? 'done' : ''}">
                        ${step > index + 1 ? faIcon('check') : `${index + 1}.`} ${label}
                    </div>
                `)}
            </div>
        `;
    }

    render() {
        if (!this.open) return html``;
        const locked = this._alignOnly;
        const validation = validateBuilderPins(this._pins);
        const blocker = this._saveBlocker();

        return html`
            <div
                class="modal"
                tabindex="-1"
                role="dialog"
                aria-modal="true"
                aria-label=${this._editingComponentId ? `Edit ${this._titleName}` : 'Create a custom component'}
                @keydown=${this._onKeyDown}
                @keyup=${this._stopShortcutPropagation}
                @keypress=${this._stopShortcutPropagation}
            >
                <div class="header">
                    <div class="title">${this._editingComponentId ? `Edit ${this._titleName}` : 'Create a custom component'}</div>
                    <button class="close-btn" @click=${this._requestClose} title="Close">${faIcon('xmark')}</button>
                </div>

                ${this._renderSteps()}

                <div class="body">
                    <div class="layout">
                        <div class="panel">
                            <h3 class="panel-title">Image and pin placement</h3>
                            ${locked ? html`
                                <p class="editing-note">
                                    Drag the markers onto the real artwork. This changes visual alignment only;
                                    electrical pin names, roles, breadboard spacing, and validation rules stay unchanged.
                                </p>
                            ` : ''}
                            ${this._rowTool ? html`
                                <p class="notice">${this._rowTool.start
                                    ? 'Now click the centre of the last pin in the row.'
                                    : 'Click the centre of the first pin in the row.'}</p>
                            ` : this._looking ? html`<div class="notice looking" role="status"><span class="spinner" aria-hidden="true"></span>
                                    <span class="looking-text">Looking for pins in the picture…</span>
                                    <button class="btn" @click=${this._cancelScan}>Stop and place pins myself</button></div>`
                                : this._suggestions ? this._renderSuggestionBar()
                                : html`${this._notice ? html`<p class="notice">${this._notice}</p>` : ''}${this._renderNameBar()}`}
                            ${this._renderPreview()}
                            ${this._renderPlacementTools()}
                        </div>

                        <div class="panel">
                            <h3 class="panel-title">Component details</h3>
                            <label>
                                Name
                                <input .value=${this._name} ?disabled=${locked}
                                    @input=${e => { this._name = e.target.value; this._dirty = true; }} placeholder="e.g. Soil moisture sensor" />
                            </label>
                            <label>
                                Description
                                <textarea .value=${this._description} ?disabled=${locked}
                                    @input=${e => { this._description = e.target.value; this._dirty = true; }} placeholder="Short description shown in the parts library"></textarea>
                            </label>
                            <label>
                                Current draw (mA)
                                <input type="number" min="0" .value=${String(this._currentDraw)} ?disabled=${locked}
                                    @input=${e => { this._currentDraw = e.target.value; this._dirty = true; }} />
                                ${locked ? '' : html`<span class="field-hint">How much current the part uses. Leave 0 if you are not sure.</span>`}
                            </label>

                            <h3 class="panel-title">Pins ${this._pins.length ? html`<span class="count">${this._pins.length}</span>` : ''}</h3>
                            ${this._pins.length === 0 ? html`
                                <p class="meta">${this._imageUrl ? 'Click on the image where each pin is. Name each pin the way it is printed on the board, like VCC, GND or OUT.' : 'Upload an image first.'}</p>
                            ` : html`
                                <div class="pin-list">
                                    ${this._pins.map((pin, index) => html`
                                        <div class="pin-row ${this._selectedPinIndex === index ? 'selected' : ''} ${validation.pinErrors[index] ? 'invalid' : ''}" @click=${() => this._selectPin(index)}>
                                            <label class="pin-name-field">
                                                Pin name
                                                <input
                                                    .value=${pin.name}
                                                    ?disabled=${locked}
                                                    placeholder="e.g. VCC"
                                                    @focus=${() => this._selectPin(index)}
                                                    @input=${e => { this._remember(`name-${index}`); this._updatePin(index, { name: e.target.value }); }}
                                                />
                                            </label>
                                            <label class="pin-type-field">
                                                Type
                                                <select .value=${pin.type || PIN.SIGNAL} ?disabled=${locked}
                                                    @change=${e => { this._remember(); this._updatePin(index, { type: e.target.value }); }}>
                                                    ${PIN_TYPES.map(type => html`<option value=${type} ?selected=${type === (pin.type || PIN.SIGNAL)}>${PIN_TYPE_LABELS[type] || type}</option>`)}
                                                </select>
                                            </label>
                                            <label class="pin-x-field">
                                                X
                                                <input
                                                    type="number"
                                                    min="0"
                                                    max=${this._imageWidth}
                                                    step=${locked ? '0.01' : '0.1'}
                                                    .value=${String(pin.x)}
                                                    @change=${e => { this._remember(); this._updatePin(index, { x: e.target.value }); }}
                                                />
                                            </label>
                                            <label class="pin-y-field">
                                                Y
                                                <input
                                                    type="number"
                                                    min="0"
                                                    max=${this._imageHeight}
                                                    step=${locked ? '0.01' : '0.1'}
                                                    .value=${String(pin.y)}
                                                    @change=${e => { this._remember(); this._updatePin(index, { y: e.target.value }); }}
                                                />
                                            </label>
                                            ${locked ? '' : html`
                                                <button @click=${e => { e.stopPropagation(); this._removePin(index); }} title="Remove pin" aria-label="Remove pin ${pin.name}">${faIcon('trash')}</button>
                                            `}
                                            ${validation.pinErrors[index] && !locked ? html`<span class="pin-error">${validation.pinErrors[index]}</span>` : ''}
                                        </div>
                                    `)}
                                </div>
                            `}
                        </div>
                    </div>
                </div>

                <div class="footer">
                    ${this._error ? html`<span class="error">${this._error}</span>`
                        : blocker && (this._imageUrl || this._editingComponentId) ? html`<span class="save-hint">${blocker}</span>` : ''}
                    ${locked && getComponentVisualOverride(this._editingComponentId) ? html`
                        <button class="btn" @click=${this._resetVisualOverride}>${faIcon('rotateLeft')} Reset alignment</button>
                    ` : ''}
                    <button class="btn" @click=${this._requestClose}>Cancel</button>
                    <button class="btn primary" @click=${this._save} ?disabled=${!this._canSave()}>
                        ${faIcon('save')} ${locked ? 'Save alignment' : this._editingComponentId ? 'Save changes' : 'Save component'}
                    </button>
                </div>
            </div>
        `;
    }
}

const DEFAULT_DESCRIPTION = 'Custom uploaded component';
const MAX_IMAGE_CHARS = 1_500_000;
const MAX_RASTER_SIDE = 1200;
/** Photos are read for scanning at no more than this many pixels a side. */
const MAX_SCAN_SIDE = 1200;
/** Wider than any scrollbar: a frame that grows by less than this keeps its picture size. */
const SCROLLBAR_ROOM = 24;
/** How much the magnifier enlarges the picture as shown. */
const LOUPE_ZOOM = 3.5;
const SLOW_SCAN_NOTICE = 'This picture is taking too long to scan on this computer, so Elera stopped looking. ' +
    'Click on each pin in the picture to place it, or use Add pin row for a header.';

function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

/** RGBA pixels of an image at the given size, after the browser has painted. */
async function readImagePixels(url, width, height) {
    await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve)));
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, width);
    canvas.height = Math.max(1, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height).data;
}

/** Large photos are scaled down so they fit in browser storage. */
async function shrinkRasterImage(dataUrl) {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    const scale = Math.min(1, MAX_RASTER_SIDE / longest);
    if (scale === 1 && dataUrl.length <= MAX_IMAGE_CHARS) return dataUrl;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL('image/png');
    if (png.length <= MAX_IMAGE_CHARS) return png;
    return canvas.toDataURL('image/webp', .85);
}

customElements.define('component-builder-modal', ComponentBuilderModal);
