import { LitElement, html, css } from 'lit';
import Konva from 'konva';

import { componentLibrary, registerCustomComponent } from '../component-library.js';
import { calibratePhysicalPinInfo, getComponentGeometry } from '../core/component-geometry.js';
import { measureImageContent, normalizeContentBounds } from '../core/image-content-bounds.js';
import { getComponentPropertyDefinitions, validateComponentPropertyValue, visualPropertyValues } from '../core/component-metadata.js';
import { canonicalLedColor, LED_COLOR_PROFILES } from '../core/led-resistor.js';
import { applyVisualProperties, createPartVisualElement } from '../core/visual-adapter.js';
import { getResistorPackageVisual } from './resistor-variant-elements.js';
import { describeResistorMounting, planResistorMounting, resistorMountingKind } from '../physical/resistor-mounting.js';
import { PhysicalCircuitStore, physicalCircuitStore } from '../physical/circuit-store.js';
import { InteractionController } from '../editor/interaction-controller.js';
import { pickHole } from '../editor/hole-picking.js';
import { clearFreePosition, newPartMount } from '../physical/breadboard-layout.js';
import { normalizeSelectionRect, rectsIntersect, routeIntersectsRect } from '../editor/selection.js';
import { addComponentCommand, addSurfaceCommand, deleteSelectionCommand, deleteSurfaceCommand, mountComponentCommand, moveSelectionCommand, rotateFreeComponentCommand, setComponentPropertyCommand } from '../physical/commands.js';
import { createComponentInstance, componentPinRef, componentWorldTransform, resolveConnectionWorldPoint, surfaceHoleRef } from '../physical/model.js';
import { calibrateFreeComponentFootprint, defaultFootprintForComponent, footprintsForComponent, getFootprintDefinition, getPhysicalComponentDefinition, projectFootprintPoint } from '../physical/footprints.js';
import { BREADBOARD_COLORS, breadboardArtwork } from '../core/breadboard-artwork.js';
import { createFullBreadboardSurface, createHalfBreadboardSurface, getSurfaceDefinition, holeWorldPosition, holesInElectricalGroup } from '../physical/breadboard.js';
import { applyTransform, screenToWorld } from '../physical/geometry.js';
import { pinExitDirection } from '../physical/routing.js';
import { editableWirePoints, insertWireWaypoint, isOrthogonalRoute, moveWireRouteEndpoints, moveWireSegment, moveWireWaypoint, removeWireWaypoint, translateWireRoute } from '../physical/wire-edit.js';
import { inspectNetAt, inspectWireNet, NET_HOVER_DELAY_MS, resolveNetFocus } from '../physical/net-inspector.js';
import { WIRE_COLOR_CHOICES } from '../physical/wire-colors.js';
import { lessonBounds } from '../physical/lessons.js';
import { faIcon } from '../utils/fa-icons.js';
import { firstRunHint, LIBRARY_RAIL_MEDIA } from '../core/first-run-hint.js';
import { hasMovedEnough, panCamera, pinchCamera, spaceCanPan } from '../editor/canvas-gestures.js';

const CAMERA = Object.freeze({ pixelsPerMillimetre: 5.2, minZoom: 0.42, maxZoom: 2.5 });
const CSS_PIXELS_PER_INCH = 96;
const MILLIMETRES_PER_CSS_PIXEL = 25.4 / CSS_PIXELS_PER_INCH;
Konva.dragButtons = [0];

function cssLengthMillimetres(value) {
    const match = /^\s*(-?\d+(?:\.\d+)?)\s*(mm|cm|in|px)?\s*$/i.exec(String(value || ''));
    if (!match) return null;
    const amount = Number(match[1]);
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const unit = String(match[2] || 'px').toLowerCase();
    if (unit === 'mm') return amount;
    if (unit === 'cm') return amount * 10;
    if (unit === 'in') return amount * 25.4;
    return amount * MILLIMETRES_PER_CSS_PIXEL;
}

function isPrimaryPointer(event) {
    const button = event?.evt?.button;
    return button === undefined || button === 0;
}

class CircuitCanvas extends LitElement {
    static properties = {
        guided: { type: Boolean },
        // Preview mode: a read-only picture of `previewProject` drawn by the real renderer
        // (lesson thumbnails). `highlight` is a part or wire id to mark; `fitProject` frames the view.
        preview: { type: Boolean, reflect: true },
        previewProject: { attribute: false },
        fitProject: { attribute: false },
        fitBounds: { attribute: false },
        highlight: { attribute: false },
        // Preview only: part states as the simulator reports them (a lit LED), for pictures of a running sketch.
        previewSimulation: { attribute: false },
        _status: { state: true },
        _zoomLabel: { state: true },
        _hintsOpen: { state: true },
        _hoveredPinView: { state: true },
    };

    static styles = css`
        :host([preview]) { pointer-events: none; }
        :host([preview]) .workspace::before { display: none; }
        :host([preview]) :is(.mode-pill, .pin-readout, .zoom-controls, .net-inspector, .property-inspector, .canvas-hints) { display: none; }
        :host {
            display: block;
            position: relative;
            min-width: 0;
            min-height: 0;
            overflow: hidden;
            background: var(--ink);
            user-select: none;
        }

        .workspace,
        .stage-host,
        .component-visual-layer {
            position: absolute;
            inset: 0;
        }

        .workspace { isolation: isolate; }
        .workspace::before {
            content: '';
            position: absolute;
            inset: 6px;
            z-index: 19;
            pointer-events: none;
            border: 1px solid var(--panel-border);
            border-radius: 4px;
            box-shadow: inset 0 0 24px color-mix(in srgb, var(--panel-border) 32%, transparent);
        }
        /* The dot grid is two CSS gradients, so panning it costs no canvas redraw. */
        .stage-host {
            touch-action: none;
            background-image:
                radial-gradient(circle, var(--panel-border) 1.15px, transparent 1.65px),
                radial-gradient(circle, color-mix(in srgb, var(--panel-border) 72%, transparent) .7px, transparent 1.2px);
        }

        /* Panning moves this one element; the parts inside only move when the zoom changes. */
        .visual-pan { position: absolute; left: 0; top: 0; will-change: transform; }

        .component-visual-layer {
            z-index: 4;
            overflow: hidden;
            pointer-events: none;
        }

        .component-visual {
            position: absolute;
            left: 0;
            top: 0;
            width: 0;
            height: 0;
            transform-origin: 0 0;
            pointer-events: none;
        }

        .component-artwork {
            position: absolute;
            left: 0;
            top: 0;
            /* Wokwi hosts use flex so their inline SVG has no text-baseline offset. */
            display: flex;
            transform-origin: 0 0;
            pointer-events: none !important;
            user-select: none;
        }

        .component-visual { transition: opacity 120ms ease; }
        .component-visual.net-dimmed { opacity: .28; }
        .component-visual.net-highlight:not(.selected) .component-artwork {
            filter: drop-shadow(0 0 3px var(--primary));
        }
        .component-visual.lesson-ghost { opacity: .38; animation: lesson-ghost 1.8s ease-in-out infinite; }
        .component-visual.lesson-ghost .component-artwork {
            filter: drop-shadow(0 0 6px var(--accent));
        }
        @keyframes lesson-ghost { 50% { opacity: .62; } }
        @media (prefers-reduced-motion: reduce) { .component-visual.lesson-ghost { animation: none; } }

        .component-visual.selected .component-artwork {
            filter: drop-shadow(0 0 5px var(--primary-hover)) drop-shadow(0 0 1px var(--text));
        }

        .visual-terminal {
            position: absolute;
            left: 0;
            top: 0;
            z-index: 2;
            box-sizing: border-box;
            width: 7px;
            height: 7px;
            border: 1.5px solid var(--primary-hover);
            border-radius: 50%;
            background: var(--text);
            box-shadow: 0 0 0 1px var(--primary);
            transform-origin: center;
            pointer-events: none;
            transition: background 90ms ease, border-color 90ms ease, box-shadow 90ms ease;
        }

        .visual-terminal::after {
            content: '';
            position: absolute;
            inset: -5px;
            border: 2px solid var(--primary-hover);
            border-radius: 50%;
            box-shadow: 0 0 12px var(--primary-hover);
            opacity: 0;
            transform: scale(.65);
            transition: opacity 90ms ease, transform 90ms ease;
        }

        .visual-terminal.hovered {
            border-color: var(--text);
            background: var(--primary-hover);
            box-shadow: 0 0 0 2px color-mix(in srgb, var(--primary-hover) 38%, transparent);
        }

        .visual-terminal.hovered::after {
            opacity: 1;
            transform: scale(1);
        }

        .dom-dip {
            display: grid;
            place-items: center;
            border: 2px solid var(--panel-border);
            border-radius: 6px;
            background: var(--ink);
            color: var(--text);
            font: 700 13px var(--font-ui, 'Public Sans', sans-serif);
            box-shadow: inset 0 0 0 2px var(--ink);
        }

        .mode-pill,
        .zoom-controls,
        .canvas-hints,
        .net-inspector,
        .property-inspector {
            position: absolute;
            z-index: 20;
            pointer-events: none;
            color: var(--text);
            background: var(--panel);
            border: 1px solid var(--panel-border);
            border-radius: 4px;
            box-shadow: 0 8px 24px color-mix(in srgb, var(--ink) 70%, transparent);
            font-family: var(--font-ui, 'Public Sans', sans-serif);
        }

        .pin-readout {
            position: absolute;
            z-index: 20;
            left: 14px;
            top: 62px;
            min-width: 148px;
            max-width: min(250px, calc(100% - 28px));
            display: grid;
            grid-template-columns: 4px minmax(0, 1fr);
            overflow: hidden;
            pointer-events: none;
            color: var(--text);
            background: color-mix(in srgb, var(--panel) 94%, transparent);
            border: 1px solid var(--panel-border);
            border-radius: 4px;
            box-shadow: 0 8px 24px color-mix(in srgb, var(--ink) 70%, transparent);
            font-family: var(--font-ui, 'Public Sans', sans-serif);
        }

        .pin-readout::before { content: ''; background: var(--primary-hover); }
        .pin-readout-content { min-width: 0; padding: 9px 11px 9px 9px; }
        .pin-readout small {
            display: block;
            overflow: hidden;
            color: var(--text-muted);
            font: 8px/1.2 var(--font-tech, '0xProto', monospace);
            letter-spacing: .08em;
            text-overflow: ellipsis;
            text-transform: uppercase;
            white-space: nowrap;
        }
        .pin-readout strong {
            display: block;
            margin-top: 3px;
            overflow: hidden;
            color: var(--text);
            font: 700 15px/1.15 var(--font-tech, '0xProto', monospace);
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .pin-readout span {
            display: block;
            margin-top: 3px;
            color: var(--text-muted);
            font-size: 9px;
            line-height: 1.2;
        }

        .mode-pill {
            top: 14px;
            left: 50%;
            transform: translateX(-50%);
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 7px 10px;
            font-size: 10px;
            max-width: min(620px, 70%);
            text-align: center;
        }

        .mode-pill span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

        .canvas-hints {
            right: 14px;
            bottom: 50px;
            width: 252px;
            overflow: hidden;
            pointer-events: auto;
            font-size: 11px;
        }
        .canvas-hints.closed { width: auto; }
        .hints-toggle {
            display: flex; align-items: center; gap: 7px; width: 100%; height: 32px; padding: 0 10px;
            border: 0; background: transparent; color: var(--text-muted); cursor: pointer;
            font: 600 10px/1 var(--font-ui, 'Public Sans', sans-serif); letter-spacing: .06em; text-transform: uppercase;
            transition: color 140ms;
        }
        .hints-toggle:hover, .hints-toggle:focus-visible { color: var(--text); outline: none; }
        .hints-toggle .chev { margin-left: auto; transition: transform 200ms ease; }
        .canvas-hints:not(.closed) .hints-toggle .chev { transform: rotate(180deg); }
        .canvas-hints.closed .hints-toggle .chev { margin-left: 4px; }
        .hint-list { display: grid; gap: 2px; padding: 0 6px 6px; margin: 0; list-style: none; }
        .hint {
            display: grid; grid-template-columns: 74px 1fr; align-items: center; gap: 8px;
            padding: 5px 6px; border-radius: 4px; color: var(--text-muted);
            transition: background 140ms, color 140ms, transform 140ms;
        }
        .hint:hover { background: color-mix(in srgb, var(--primary) 70%, transparent); color: var(--text); transform: translateX(-2px); }
        .hint-keys { display: flex; align-items: center; gap: 3px; color: var(--text); }
        .hint-keys .fa-icon { width: 17px; height: 17px; transition: transform 160ms ease; }
        .hint-keys .mouse-button { color: var(--accent); opacity: .55; transition: opacity 160ms; }
        .hint:hover .mouse-button { opacity: 1; }
        .hint:hover .mouse-wheel { animation: wheel-roll 700ms ease-in-out infinite; }
        .hint:hover .hint-keys > .fa-icon { transform: translateY(-1px); }
        @keyframes wheel-roll { 50% { transform: translateY(2px); } }
        .hint-keys small { color: var(--text-muted); font-size: 9px; }
        kbd {
            min-width: 20px; height: 20px; padding: 0 5px; display: inline-grid; place-items: center;
            border: 1px solid var(--panel-border); border-bottom-width: 2px; border-radius: 4px;
            background: var(--ink); color: var(--text);
            font: 10px/1 var(--font-tech, '0xProto', monospace);
            transition: transform 120ms, border-color 120ms, border-bottom-width 120ms;
        }
        .hint:hover kbd { transform: translateY(1px); border-bottom-width: 1px; border-color: var(--accent); }
        .legend {
            display: flex; flex-wrap: wrap; gap: 4px 12px; padding: 8px 12px;
            border-top: 1px solid var(--panel-border); color: var(--text-muted); font-size: 10px;
        }
        .legend span { display: inline-flex; align-items: center; gap: 6px; }
        .legend i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
        .legend .valid-dot { background: var(--accent-sensors); }
        .legend .strip-dot { background: var(--accent-breadboards); }
        @media (prefers-reduced-motion: reduce) {
            .hint, .hint *, .hints-toggle .chev { transition: none !important; animation: none !important; }
        }

        .net-inspector {
            right: 14px;
            top: 62px;
            width: min(260px, calc(100% - 28px));
            padding: 10px 11px;
            pointer-events: auto;
            font: 11px/1.4 var(--font-ui, 'Public Sans', sans-serif);
        }

        .net-inspector header { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
        .net-inspector strong { color: var(--text); font: 11px/1 var(--font-tech, '0xProto', monospace); }
        .net-inspector small { color: var(--text-muted); }
        .net-pins { margin-top: 7px; display: grid; gap: 4px; }
        .net-pin { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; padding-top: 5px; border-top: 1px solid var(--panel-border); }
        .net-part { min-width: 0; display: flex; flex-direction: column; }
        .net-part span { color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .net-part small { color: var(--text-muted); font: 8px/1.2 var(--font-tech, '0xProto', monospace); }
        .wire-colors { margin-top: 9px; padding-top: 8px; border-top: 1px solid var(--panel-border); display: grid; gap: 6px; }
        .wire-colors > span { color: var(--text-muted); }
        .wire-swatches { display: flex; flex-wrap: wrap; gap: 6px; }
        .wire-swatch {
            width: 20px; height: 20px; padding: 0; border-radius: 50%; cursor: pointer;
            background: var(--swatch); border: 2px solid var(--panel-border);
            box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .18);
        }
        .wire-swatch:hover { border-color: var(--text-muted); }
        .wire-swatch.current { border-color: var(--text); box-shadow: 0 0 0 2px var(--primary-hover); }
        .net-pin code { color: var(--text); font: 10px/1.2 var(--font-tech, '0xProto', monospace); }

        .property-inspector {
            right: 14px;
            top: 62px;
            width: min(270px, calc(100% - 28px));
            padding: 0;
            overflow: hidden;
            pointer-events: auto;
            user-select: text;
        }

        .property-inspector header {
            display: grid;
            grid-template-columns: minmax(0, 1fr) auto;
            gap: 8px;
            align-items: center;
            padding: 10px 11px;
            border-bottom: 1px solid var(--panel-border);
        }
        .property-title { min-width: 0; }
        .property-title strong, .property-title small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .property-title strong { font: 700 12px/1.2 var(--font-ui, 'Public Sans', sans-serif); }
        .property-title small { margin-top: 3px; color: var(--text-muted); font: 8px/1.2 var(--font-tech, '0xProto', monospace); }
        .property-actions { display: flex; align-items: center; gap: 6px; }
        .property-close, .property-edit {
            height: 28px; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
            border: 1px solid var(--panel-border); border-radius: 4px;
            color: var(--text-muted); background: transparent; cursor: pointer;
        }
        .property-close { width: 28px; padding: 0; }
        .property-edit { padding: 0 8px; font: 600 9px/1 var(--font-ui, 'Public Sans', sans-serif); }
        .property-close:hover, .property-edit:hover { color: var(--text); border-color: var(--primary-hover); background: var(--primary); }
        .property-fields { display: grid; gap: 10px; padding: 11px; }
        .property-field { display: grid; gap: 5px; }
        .property-field > span { display: flex; justify-content: space-between; gap: 8px; color: var(--text-muted); font-size: 10px; }
        .property-field em { color: var(--text-muted); font: normal 9px/1 var(--font-tech, '0xProto', monospace); }
        .property-field input, .property-field select {
            box-sizing: border-box; width: 100%; height: 32px; padding: 0 8px;
            border: 1px solid var(--panel-border); border-radius: 4px; outline: none;
            color: var(--text); background: var(--ink);
            font: 11px/1 var(--font-tech, '0xProto', monospace);
        }
        .property-field input:focus, .property-field select:focus { border-color: var(--primary-hover); }
        .property-field input[type="color"] { padding: 3px; cursor: pointer; }
        .property-resistance { display: grid; grid-template-columns: minmax(0, 1fr) 76px; gap: 6px; }
        .property-checkbox { grid-template-columns: 1fr auto; align-items: center; }
        .property-checkbox input { width: 18px; height: 18px; accent-color: var(--primary-hover); }
        .property-empty { margin: 0; padding: 11px; color: var(--text-muted); font-size: 10px; line-height: 1.5; }
        .property-mounting { border-top: 1px solid var(--panel-border); }
        .mounting-switch { display: grid; grid-template-columns: 1fr 1fr; border: 1px solid var(--panel-border); border-radius: 4px; overflow: hidden; }
        .mounting-switch button {
            height: 30px; border: 0; color: var(--text-muted); background: var(--ink); cursor: pointer;
            font: 600 10px/1 var(--font-ui, 'Public Sans', sans-serif);
        }
        .mounting-switch button + button { border-left: 1px solid var(--panel-border); }
        .mounting-switch button.active { color: var(--text); background: var(--primary); }
        .mounting-switch button:not(.active):not(:disabled):hover { color: var(--text); }
        .mounting-switch button:disabled { cursor: default; opacity: .55; }
        .mounting-detail { color: var(--text-muted); font-size: 10px; line-height: 1.45; }

        .zoom-controls {
            right: 14px;
            top: 14px;
            padding: 6px;
            display: flex;
            align-items: center;
            gap: 5px;
            pointer-events: auto;
        }

        .zoom-controls button {
            width: 34px;
            height: 34px;
            border: 0;
            border: 1px solid var(--panel-border);
            border-radius: 4px;
            background: var(--panel);
            color: var(--text);
            cursor: pointer;
            font: 600 14px var(--font-ui, 'Public Sans', sans-serif);
        }

        .zoom-controls button:hover { background: var(--primary); border-color: var(--primary-hover); }
        .zoom-controls output { width: 42px; height: 34px; display: grid; place-items: center; text-align: center; color: var(--text-muted); font: 10px/1 var(--font-tech, '0xProto', monospace); }

        .workspace.drag-over::after {
            content: 'Drop to place component';
            position: absolute;
            inset: 10px;
            z-index: 6;
            display: grid;
            place-items: center;
            border: 2px dashed var(--primary-hover);
            color: var(--text);
            background: color-mix(in srgb, var(--primary) 18%, transparent);
            pointer-events: none;
            font: 600 13px var(--font-ui, 'Public Sans', sans-serif);
        }

        @media (max-width: 900px) {
            .mode-pill { top: 10px; max-width: calc(100% - 150px); }
            .zoom-controls { top: 10px; right: 10px; }
            .zoom-controls button { width: 34px; height: 34px; }
            .zoom-controls output { display: none; }
            .net-inspector {
                position: absolute;
                inset: auto 10px 70px 10px;
                width: auto;
                max-height: 34vh;
                overflow: auto;
            }
            .property-inspector {
                position: absolute;
                inset: auto 10px 70px 10px;
                width: auto;
                max-height: 42vh;
                overflow: auto;
            }
            .canvas-hints { right: 10px; bottom: 46px; }
            .pin-readout { left: 10px; top: 58px; max-width: calc(100% - 150px); }
        }

        @media (max-width: 650px) {
            /* Too narrow to sit between the library button and the zoom controls:
               drop the status below them and let long messages wrap. */
            .mode-pill {
                top: 58px;
                left: 10px;
                right: 10px;
                transform: none;
                max-width: none;
                justify-content: center;
                line-height: 1.35;
            }
            .mode-pill span { white-space: normal; overflow: visible; }
            .pin-readout { top: 104px; max-width: calc(100% - 20px); }
        }
    `;

    constructor() {
        super();
        this.store = physicalCircuitStore;
        this.guided = false;
        this.interaction = new InteractionController(this.store);
        this.camera = { pixelsPerMillimetre: CAMERA.pixelsPerMillimetre, zoom: 1, panX: 36, panY: 28 };
        this._zoomLabel = '100%';
        this._hintsOpen = window.innerWidth > 900;
        this._status = firstRunHint(window.matchMedia?.(LIBRARY_RAIL_MEDIA).matches);
        this._hoveredHole = null;
        this._hoveredTerminalRef = null;
        this._hoveredPinView = null;
        this._selectedComponentIds = new Set();
        this._selectedWireIds = new Set();
        this._selectedComponentId = null;
        this._selectedWireId = null;
        this._selectedSurfaceId = null;
        this._lastPointerWorld = { x: 0, y: 0 };
        this._panning = null;
        this._pinch = null;
        this._spaceHeld = false;
        this._marquee = null;
        this._groupDrag = null;
        this._netHoverRef = null;
        this._netHoverTimer = null;
        this._netFocus = null;
        this._netFocusKey = null;
        this._netFocusBusy = false;
        this._altHeld = false;
        this._suppressStageClick = false;
        this._dragOver = false;
        this._pendingPinCalibration = new Set();
        this._storeHandler = event => {
            if (event.detail?.routesOnly) {
                this._renderWires();
                this._renderInteractionLayer();
                return;
            }
            this._renderScene();
        };
        this._interactionHandler = () => {
            this._syncNetFocusBusy();
            this._renderInteractionLayer();
        };
        this._lessonGhost = null;
        this._lessonGhostHandler = event => {
            this._lessonGhost = event.detail || null;
            // A part dropped on the outline goes in turned the way the outline shows.
            const ghost = this._lessonGhost?.kind === 'component' ? this._lessonGhost.component : null;
            if (this.interaction) {
                this.interaction.outline = ghost?.placement?.type === 'surface' ? {
                    definitionId: ghost.definitionId, surfaceId: ghost.placement.surfaceId, footprintId: ghost.footprintId,
                    rotation: ghost.placement.rotation, bindings: { ...ghost.placement.bindings },
                } : null;
            }
            this._renderLessonGhost();
        };
        this._lessonFitHandler = event => {
            this._lessonFit = { target: event.detail, at: Date.now() };
            // The controls list would cover part of the circuit the guide is pointing at.
            if (event.detail) this._hintsOpen = false;
            this._refitLesson();
        };
        // While code runs, the simulator sends the properties each part should show (null when it stops).
        this._simulation = null;
        this._simulationHandler = event => {
            const stopped = this._simulation && !event.detail;
            this._simulation = event.detail || null;
            if (stopped) this._renderComponentVisuals();
            else this._applySimulation();
        };
        this._keyHandler = event => this._onKeyDown(event);
        this._keyUpHandler = event => {
            if (event.code === 'Space') this._setSpaceHeld(false);
            if (event.key === 'Alt') {
                // Stops Firefox on Windows from focusing its menu bar after an Alt trace.
                event.preventDefault();
                this._setAltHeld(false);
            }
        };
        this._blurHandler = () => {
            this._setAltHeld(false);
            this._setSpaceHeld(false);
        };
        this._physicalAddHandler = event => this._quickAddPhysical(event.detail?.componentId);
        this._physicalSelectHandler = event => {
            const componentId = event.detail?.componentId;
            if (!this.store.project.components.some(component => component.id === componentId)) return;
            this._selectComponent(componentId);
            this._renderComponents();
        };
        this._physicalSelectWireHandler = event => {
            if (this._selectWire(event.detail?.wireId)) this._renderComponents();
        };
        this._componentLibraryHandler = () => {
            this._pendingPinCalibration.clear();
            this._renderScene();
            this.requestUpdate();
        };
    }

    render() {
        const net = this._selectedNetView();
        const propertyInspector = this._selectedPropertyInspector();
        const showStatus = this.store.project.components.length === 0
            || this.interaction.state?.type !== 'idle'
            || this._dragOver
            || this._selectedItemCount() > 0
            || this._selectedSurfaceId;
        return html`
            <div class="workspace ${this._dragOver ? 'drag-over' : ''}"
                @dragover=${this._onDragOver}
                @dragleave=${this._onDragLeave}
                @drop=${this._onDrop}>
                <div class="stage-host"></div>
                <div class="component-visual-layer" aria-hidden="true"><div class="visual-pan"></div></div>
                ${showStatus ? html`<div class="mode-pill"><span>${this._status}</span></div>` : ''}
                ${this._hoveredPinView ? html`
                    <aside class="pin-readout" aria-live="polite" aria-label="Hovered pin">
                        <div class="pin-readout-content">
                            <small>${this._hoveredPinView.owner}</small>
                            <strong>${this._hoveredPinView.name}</strong>
                            <span>${this._hoveredPinView.detail}</span>
                        </div>
                    </aside>
                ` : ''}
                <div class="zoom-controls" data-tour="zoom" @pointerdown=${event => event.stopPropagation()} aria-label="Canvas zoom controls">
                    <button @click=${() => this._zoomBy(1.2)} title="Zoom in" aria-label="Zoom in">${faIcon('plus')}</button>
                    <output>${this._zoomLabel}</output>
                    <button @click=${() => this._zoomBy(1 / 1.2)} title="Zoom out" aria-label="Zoom out">${faIcon('minus')}</button>
                    <button @click=${this._resetCamera} title="Fit canvas" aria-label="Fit canvas">${faIcon('focus')}</button>
                </div>
                ${net ? html`
                    <section class="net-inspector" aria-label="Selected electrical net">
                        <header>
                            <strong>${net.label}</strong>
                            <small>${net.wireCount} ${net.wireCount === 1 ? 'wire' : 'wires'}</small>
                        </header>
                        <div class="net-pins">
                            ${net.terminals.map(terminal => html`
                                <div class="net-pin">
                                    <div class="net-part" title=${`${terminal.componentName} ${terminal.componentRef}`}>
                                        <span>${terminal.componentName}</span>
                                        <small>${terminal.componentRef}</small>
                                    </div>
                                    <code>${terminal.pinId}</code>
                                </div>
                            `)}
                            ${net.terminals.length ? '' : html`<small>No component pins found on this net.</small>`}
                        </div>
                        ${this._renderWireColorPicker()}
                    </section>
                ` : ''}
                ${propertyInspector ? this._renderPropertyInspector(propertyInspector) : ''}
                ${this._renderHints()}
            </div>
        `;
    }

    _renderWireColorPicker() {
        const wire = this.store.project.wires.find(item => item.id === this._selectedWireId);
        if (!wire) return '';
        const current = String(wire.color || '').toLowerCase();
        return html`
            <div class="wire-colors" role="radiogroup" aria-label="Wire colour"
                @pointerdown=${event => event.stopPropagation()} @click=${event => event.stopPropagation()}>
                <span>Wire colour</span>
                <div class="wire-swatches">
                    ${WIRE_COLOR_CHOICES.map(choice => html`
                        <button class="wire-swatch ${current === choice.value ? 'current' : ''}" role="radio"
                            aria-checked=${current === choice.value ? 'true' : 'false'}
                            style=${`--swatch:${choice.value}`} title=${choice.label} aria-label=${choice.label}
                            @click=${() => this._setSelectedWireColor(choice.value)}></button>
                    `)}
                </div>
            </div>
        `;
    }

    _setSelectedWireColor(color) {
        const ids = [...this._selectedWireIds];
        if (!ids.length) return;
        if (this.store.setWireColor(ids, color)) {
            this._status = 'Wire colour changed. Press Ctrl+Z to undo.';
        }
        this.requestUpdate();
    }

    _renderHints() {
        const mouse = (icon, label) => html`${faIcon(icon)}${label ? html`<small>${label}</small>` : ''}`;
        const keys = (...names) => names.map(name => html`<kbd>${name}</kbd>`);
        const hints = [
            [mouse('mouseLeft', 'drag'), 'Place or move a part'],
            [mouse('mouseLeft', 'pin'), 'Click a pin, then another pin to wire'],
            [mouse('mouseLeft', 'bend'), 'While wiring, click anywhere to add a bend'],
            [mouse('mouseLeft', 'empty'), 'Drag to box-select'],
            [mouse('mouseWheel'), 'Zoom in and out'],
            [keys('Space'), 'Hold and drag to pan'],
            [keys('Shift'), 'Hold to add to selection'],
            [keys('R'), 'Rotate selected part'],
            [keys('Del'), 'Delete selection'],
            [keys('Esc'), 'Cancel a wire (or right-click)'],
            [keys('Ctrl', 'Z'), 'Undo'],
        ];
        return html`
            <section class="canvas-hints ${this._hintsOpen ? '' : 'closed'}" data-tour="controls" @pointerdown=${event => event.stopPropagation()} aria-label="Canvas controls">
                <button class="hints-toggle" @click=${() => { this._hintsOpen = !this._hintsOpen; }} aria-expanded=${this._hintsOpen ? 'true' : 'false'}>
                    ${faIcon('keyboard')} Controls ${faIcon('chevronUp', 'chev')}
                </button>
                ${this._hintsOpen ? html`
                    <ul class="hint-list">
                        ${hints.map(([input, label]) => html`<li class="hint"><span class="hint-keys">${input}</span><span>${label}</span></li>`)}
                    </ul>
                    <div class="legend">
                        <span><i class="valid-dot"></i>Valid connection</span>
                        <span><i class="strip-dot"></i>Connected strip</span>
                    </div>
                ` : ''}
            </section>
        `;
    }

    _selectedPropertyInspector() {
        if (this._selectedComponentIds.size !== 1 || this._selectedWireIds.size > 0) return null;
        const instance = this.store.project.components.find(component => component.id === this._selectedComponentId);
        const definition = instance && componentLibrary[instance.definitionId];
        if (!instance || !definition) return null;
        return {
            instance,
            definition,
            descriptors: getComponentPropertyDefinitions(definition).filter(descriptor => descriptor.editable),
            values: visualPropertyValues(definition, instance.properties),
        };
    }

    _renderPropertyInspector({ instance, definition, descriptors, values }) {
        return html`
            <aside class="property-inspector" aria-label="Component properties"
                @pointerdown=${event => event.stopPropagation()} @click=${event => event.stopPropagation()}>
                <header>
                    <div class="property-title">
                        <strong>${definition.name}</strong>
                        <small>${instance.id}</small>
                    </div>
                    <div class="property-actions">
                        <button class="property-edit" @click=${() => this._editComponentDefinition(instance)}
                            title="Edit artwork pin alignment">${faIcon('wrench')} Edit pins</button>
                        <button class="property-close" @click=${this._closePropertyInspector} title="Close properties" aria-label="Close properties">×</button>
                    </div>
                </header>
                ${descriptors.length ? html`
                    <div class="property-fields">
                        ${descriptors.map(descriptor => this._renderPropertyField(instance, descriptor, values[descriptor.name]))}
                    </div>
                ` : html`<p class="property-empty">This component has no editable properties yet.</p>`}
                ${instance.definitionId === 'resistor' ? this._renderResistorMounting(instance) : ''}
            </aside>
        `;
    }

    _renderResistorMounting(instance) {
        const footprint = getFootprintDefinition(instance.footprintId);
        const mounting = describeResistorMounting(footprint);
        const plugged = mounting.kind !== 'loose';
        const option = (kind, label) => html`
            <button type="button" role="radio" aria-checked=${String(mounting.kind === kind)}
                class=${mounting.kind === kind ? 'active' : ''} ?disabled=${!plugged}
                @click=${() => this._setResistorMounting(instance, kind)}>${label}</button>`;
        return html`
            <div class="property-fields property-mounting">
                <div class="property-field">
                    <span>How it sits</span>
                    <div class="mounting-switch" role="radiogroup" aria-label="How the resistor sits">
                        ${option('flat', 'Lying flat')}
                        ${option('upright', 'Standing up')}
                    </div>
                    <small class="mounting-detail">${mounting.detail}</small>
                </div>
            </div>
        `;
    }

    _setResistorMounting(instance, kind) {
        const component = this.store.project.components.find(item => item.id === instance.id);
        const current = getFootprintDefinition(component?.footprintId);
        if (!component || resistorMountingKind(current) === kind) return;
        const candidate = planResistorMounting(this.store.project, component, this.interaction.solver, { kind });
        const changed = Boolean(candidate) && this.store.execute(mountComponentCommand(component.id, candidate));
        this._status = changed
            ? (kind === 'upright' ? 'Resistor stood up. Its legs now use two holes side by side.' : 'Resistor laid flat.')
            : (kind === 'upright'
                ? 'No room to stand it up here. The hole next to its first leg is taken.'
                : 'No room to lay it flat here. Move it to a clearer spot first.');
        this.requestUpdate();
    }

    _renderPropertyField(instance, descriptor, value) {
        if (descriptor.control === 'checkbox') {
            return html`
                <label class="property-field property-checkbox">
                    <span>${descriptor.label}</span>
                    <input type="checkbox" .checked=${Boolean(value)}
                        @change=${event => this._commitComponentProperty(instance, descriptor, event.currentTarget.checked)} />
                </label>
            `;
        }
        if (descriptor.control === 'select' && descriptor.options?.length) {
            const selectedValue = descriptor.name === 'color' ? canonicalLedColor(value) : String(value ?? '');
            return html`
                <label class="property-field">
                    <span>${descriptor.label}${descriptor.unit ? html`<em>${descriptor.unit}</em>` : ''}</span>
                    <select .value=${selectedValue}
                        @change=${event => this._commitComponentProperty(instance, descriptor, event.currentTarget.value)}>
                        ${descriptor.options.map(option => html`<option .value=${String(option)}>${LED_COLOR_PROFILES[option]?.label || option}</option>`)}
                    </select>
                </label>
            `;
        }
        if (descriptor.unitFamily === 'resistance') {
            const ohms = Math.max(1, Number(value) || 1);
            const multiplier = ohms >= 1_000_000 ? 1_000_000 : ohms >= 1_000 ? 1_000 : 1;
            const displayed = Math.round(ohms / multiplier * 1000) / 1000;
            return html`
                <label class="property-field">
                    <span>${descriptor.label}</span>
                    <div class="property-resistance">
                        <input type="number" .value=${String(displayed)} min="0.001" step="any"
                            @change=${event => this._commitResistance(instance, descriptor, event.currentTarget)} />
                        <select .value=${String(multiplier)} @change=${event => this._commitResistance(instance, descriptor,
                            event.currentTarget.parentElement.querySelector('input'), event.currentTarget.value)}>
                            <option value="1">Ω</option>
                            <option value="1000">kΩ</option>
                            <option value="1000000">MΩ</option>
                        </select>
                    </div>
                </label>
            `;
        }
        const type = descriptor.control === 'color' ? 'color' : descriptor.type === 'number' ? 'number' : 'text';
        return html`
            <label class="property-field">
                <span>${descriptor.label}${descriptor.unit ? html`<em>${descriptor.unit}</em>` : ''}</span>
                <input type=${type} .value=${String(value ?? '')}
                    min=${descriptor.min ?? ''} max=${descriptor.max ?? ''} step=${descriptor.step ?? ''}
                    @change=${event => this._commitComponentProperty(instance, descriptor,
                        descriptor.type === 'number' ? event.currentTarget.valueAsNumber : event.currentTarget.value)} />
            </label>
        `;
    }

    _commitComponentProperty(instance, descriptor, value) {
        if (!descriptor.editable || !validateComponentPropertyValue(descriptor, value)) {
            this._status = `${descriptor.label} has an invalid value.`;
            this.requestUpdate();
            return;
        }
        if (Object.is(visualPropertyValues(componentLibrary[instance.definitionId], instance.properties)[descriptor.name], value)) return;
        this.store.execute(setComponentPropertyCommand(instance.id, descriptor.name, value));
        this._status = `${descriptor.label} updated for ${componentLibrary[instance.definitionId]?.name || instance.definitionId}.`;
        this.requestUpdate();
    }

    _commitResistance(instance, descriptor, input, selectedMultiplier = null) {
        const multiplier = Number(selectedMultiplier || input.parentElement.querySelector('select')?.value || 1);
        const ohms = Number(input.value) * multiplier;
        this._commitComponentProperty(instance, descriptor, ohms);
    }

    _closePropertyInspector = () => {
        this._clearItemSelection();
        this._status = 'Selection cleared.';
        this.requestUpdate();
    };

    _editComponentDefinition(instance) {
        this.dispatchEvent(new CustomEvent('edit-component-definition', {
            detail: { componentId: instance.definitionId },
            bubbles: true,
            composed: true,
        }));
    }

    updated(changed) {
        if (this.preview && ['previewProject', 'fitProject', 'fitBounds', 'highlight'].some(key => changed.has(key))) this._showPreview();
        if (this.preview && changed.has('previewSimulation')) {
            this._simulation = this.previewSimulation || null;
            this._applySimulation();
        }
    }

    _showPreview() {
        if (!this.stage || !this.previewProject) return;
        this.store.importProject(structuredClone(this.previewProject));
        this._clearItemSelection();
        if (this.highlight && !this._selectComponent(this.highlight)) this._selectWire(this.highlight);
        this._lessonFit = { target: this.fitProject || this.previewProject, bounds: this.fitBounds, at: Date.now() };
        this._fittedCamera = null;
        this._refitLesson();
    }

    firstUpdated() {
        if (this.preview) {
            // Its own circuit, never saved and never mixed with the one being edited.
            this.store = new PhysicalCircuitStore({ load: false, routingWorker: null });
            this.store.save = () => {};
            this.interaction = new InteractionController(this.store);
            this._hintsOpen = false;
        }
        const container = this.shadowRoot.querySelector('.stage-host');
        this.visualLayer = this.shadowRoot.querySelector('.visual-pan');
        // Full-size canvases at 3x cost 9x the pixels; 2x looks the same and halves draw time.
        Konva.pixelRatio = Math.min(globalThis.devicePixelRatio || 1, 2);
        this.stage = new Konva.Stage({ container, width: container.clientWidth, height: container.clientHeight });
        // Every canvas is repainted and composited on each pan frame, so there are only two:
        // one under the DOM part artwork and one over it. The old per-purpose layers are groups.
        this.lowerLayer = new Konva.Layer();
        this.upperLayer = new Konva.Layer();
        this.stage.add(this.lowerLayer, this.upperLayer);
        this._setLayerDepth(this.lowerLayer, 1);
        this._setLayerDepth(this.upperLayer, 5);
        const group = (layer, config) => {
            const node = new Konva.Group(config);
            node.batchDraw = () => layer.batchDraw();
            layer.add(node);
            return node;
        };
        this.boardLayer = group(this.lowerLayer);
        this.componentLayer = group(this.lowerLayer);
        this.wireLayer = group(this.upperLayer);
        this.ghostLayer = group(this.upperLayer, { listening: false });
        this.interactionLayer = group(this.upperLayer, { listening: false });
        Konva.dragDistance = 4;

        this.stage.on('wheel', event => this._onWheel(event));
        this.stage.on('mousemove touchmove', event => this._onStageMove(event));
        this.stage.on('mousedown touchstart', event => this._onStageDown(event));
        this.stage.on('mouseup touchend', event => this._onStageUp(event));
        // Two fingers pinch to zoom. Konva only follows the first finger, so the
        // second is read from the raw touch events.
        container.addEventListener('touchstart', event => this._onPinchTouch(event), { passive: false });
        container.addEventListener('touchmove', event => this._onPinchTouch(event), { passive: false });
        container.addEventListener('touchend', event => this._onPinchTouch(event));
        container.addEventListener('touchcancel', event => this._onPinchTouch(event));
        this.stage.on('mouseleave', event => this._onStageUp(event));
        this.stage.on('click tap', event => this._onStageClick(event));
        // Right-click cancels a wire being drawn.
        this.stage.on('contextmenu', event => {
            if (this._cancelWireDrawing()) event.evt?.preventDefault();
        });

        this._resizeObserver = new ResizeObserver(() => this._resizeStage());
        this._resizeObserver.observe(container);
        this.store.addEventListener('change', this._storeHandler);
        this.interaction.addEventListener('change', this._interactionHandler);
        window.addEventListener('elera-component-library-change', this._componentLibraryHandler);
        if (this.preview) {
            this._showPreview();
            return;
        }
        window.addEventListener('keydown', this._keyHandler);
        window.addEventListener('keyup', this._keyUpHandler);
        window.addEventListener('blur', this._blurHandler);
        window.addEventListener('elera-add-physical-component', this._physicalAddHandler);
        window.addEventListener('elera-select-physical-component', this._physicalSelectHandler);
        window.addEventListener('elera-select-physical-wire', this._physicalSelectWireHandler);
        window.addEventListener('elera-lesson-ghost', this._lessonGhostHandler);
        window.addEventListener('elera-lesson-fit', this._lessonFitHandler);
        window.addEventListener('elera-simulation-state', this._simulationHandler);
        this._renderScene();
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this._resizeObserver?.disconnect();
        this.store.removeEventListener('change', this._storeHandler);
        this.interaction.removeEventListener('change', this._interactionHandler);
        window.removeEventListener('keydown', this._keyHandler);
        window.removeEventListener('keyup', this._keyUpHandler);
        window.removeEventListener('blur', this._blurHandler);
        clearTimeout(this._netHoverTimer);
        window.removeEventListener('elera-add-physical-component', this._physicalAddHandler);
        window.removeEventListener('elera-select-physical-component', this._physicalSelectHandler);
        window.removeEventListener('elera-select-physical-wire', this._physicalSelectWireHandler);
        window.removeEventListener('elera-component-library-change', this._componentLibraryHandler);
        window.removeEventListener('elera-lesson-ghost', this._lessonGhostHandler);
        window.removeEventListener('elera-lesson-fit', this._lessonFitHandler);
        window.removeEventListener('elera-simulation-state', this._simulationHandler);
        this._ghostAnimation?.stop();
        cancelAnimationFrame(this._cameraFrame);
        clearTimeout(this._boardCacheTimer);
        this.stage?.destroy();
    }

    _resizeStage() {
        const container = this.shadowRoot.querySelector('.stage-host');
        if (!container || !this.stage) return;
        this.stage.size({ width: container.clientWidth, height: container.clientHeight });
        // With the code panel open the canvas is short, and the controls list would cover the circuit.
        if (container.clientHeight < 440) this._hintsOpen = false;
        // A panel opening beside the canvas resizes it right after a lesson frames the view.
        if (!this._refitLesson()) this._renderBackground();
    }

    _setLayerDepth(layer, depth) {
        const canvas = layer?.getCanvas?.()?._canvas;
        if (canvas) canvas.style.zIndex = String(depth);
    }

    _applyCamera() {
        const scale = this.camera.pixelsPerMillimetre * this.camera.zoom;
        for (const layer of [this.lowerLayer, this.upperLayer]) {
            layer.position({ x: this.camera.panX, y: this.camera.panY });
            layer.scale({ x: scale, y: scale });
        }
        // Mid-zoom the old board bitmap is stretched; it is redrawn sharp once the zoom rests.
        if (scale * Konva.pixelRatio !== this._boardCacheRatio) {
            clearTimeout(this._boardCacheTimer);
            this._boardCacheTimer = setTimeout(() => {
                this._cacheBoards();
                this.boardLayer.batchDraw();
            }, 140);
        }
        this._zoomLabel = `${Math.round(this.camera.zoom * 100)}%`;
        this._renderBackground();
        this.visualLayer.style.transform = `translate(${this.camera.panX}px, ${this.camera.panY}px)`;
        if (scale !== this._visualScale) {
            this._visualScale = scale;
            this._positionComponentVisuals();
        }
    }

    // Pointer and wheel events can arrive several times per frame; the camera is applied once.
    _scheduleCamera() {
        if (this._cameraFrame) return;
        this._cameraFrame = requestAnimationFrame(() => {
            this._cameraFrame = 0;
            this._applyCamera();
        });
    }

    _pointerWorld() {
        const pointer = this.stage?.getPointerPosition();
        return pointer ? screenToWorld(pointer, this.camera) : this._lastPointerWorld;
    }

    _themeColor(token) {
        return getComputedStyle(this).getPropertyValue(token).trim();
    }

    _renderScene() {
        if (!this.stage) return;
        const componentIds = new Set(this.store.project.components.map(component => component.id));
        const wireIds = new Set(this.store.project.wires.map(wire => wire.id));
        this._selectedComponentIds = new Set([...this._selectedComponentIds].filter(id => componentIds.has(id)));
        this._selectedWireIds = new Set([...this._selectedWireIds].filter(id => wireIds.has(id)));
        this._syncSelectionPrimaries();
        this._applyCamera();
        this._renderBoards();
        this._renderWires();
        this._renderComponents();
        this._refreshNetFocus();
        this._applyNetHover();
        this._renderLessonGhost();
        this._renderInteractionLayer();
        this.requestUpdate();
    }

    _renderBackground() {
        const host = this.stage?.container();
        if (!host) return;
        const spacing = 2.54 * this.camera.pixelsPerMillimetre * this.camera.zoom;
        const major = spacing * 5;
        const { panX, panY } = this.camera;
        // Below 6 px the dots merge into noise, so the grid is hidden.
        host.style.backgroundImage = spacing >= 6 ? '' : 'none';
        host.style.backgroundSize = `${major}px ${major}px, ${spacing}px ${spacing}px`;
        host.style.backgroundPosition = `${panX - major / 2}px ${panY - major / 2}px, ${panX - spacing / 2}px ${panY - spacing / 2}px`;
    }

    _renderBoards() {
        this.boardLayer.destroyChildren();
        for (const surface of this.store.project.surfaces) {
            const definition = getSurfaceDefinition(surface);
            if (!definition) continue;
            const group = new Konva.Group({
                id: `surface:${surface.id}`,
                name: 'placement-surface',
                x: surface.transform.x,
                y: surface.transform.y,
                rotation: surface.transform.rotation || 0,
                draggable: true,
            });
            group.setAttr('surfaceId', surface.id);
            this._drawBreadboardFace(group, surface, definition);

            let origin = null;
            group.on('dragstart', () => {
                origin = { x: group.x(), y: group.y() };
                this._status = 'Move the breadboard; attached parts will move with it.';
                this.requestUpdate();
            });
            group.on('dragmove', () => {
                if (!origin) return;
                const dx = group.x() - origin.x;
                const dy = group.y() - origin.y;
                for (const node of this.componentLayer.find(node => node.getAttr('surfaceId') === surface.id)) {
                    node.position({ x: node.getAttr('baseX') + dx, y: node.getAttr('baseY') + dy });
                    this._positionComponentVisual(node.getAttr('componentId'), {
                        x: node.x(), y: node.y(), rotation: node.rotation(),
                    });
                }
                this.componentLayer.batchDraw();
                this._previewSurfaceWires(surface.id, { x: dx, y: dy });
            });
            group.on('dragend', () => {
                this.interaction.moveSurface(surface.id, { x: group.x(), y: group.y(), rotation: surface.transform.rotation || 0 });
                this._status = 'Breadboard moved. Attached parts and connections were kept.';
                this.requestUpdate();
            });
            group.on('click tap', event => {
                // A click on a hole bubbles to the stage, which starts or finishes the wire there.
                // Look at the clicked point itself: a tap on a tablet has no hover before it.
                if (!isPrimaryPointer(event) || pickHole(this.store.project, this._pointerWorld())) return;
                event.cancelBubble = true;
                if (this._addWireBend()) return;
                this._clearItemSelection();
                this._selectedSurfaceId = surface.id;
                this._status = 'Breadboard selected. Press Delete to remove it; mounted parts will remain free.';
                this._renderBoards();
                this.requestUpdate();
            });
            this.boardLayer.add(group);
        }
        this._cacheBoards();
        this.boardLayer.batchDraw();
    }

    // A breadboard is static while panning, so it is drawn once into a bitmap at the current zoom.
    _cacheBoards() {
        const ratio = this.camera.pixelsPerMillimetre * this.camera.zoom * Konva.pixelRatio;
        for (const group of this.boardLayer.getChildren()) {
            const rect = group.getClientRect({ skipTransform: true });
            // shortcut: bitmap capped at 4096 px, so a full breadboard is slightly soft at max zoom on 2x screens; tile it if that shows.
            group.cache({ pixelRatio: Math.min(ratio, 4096 / Math.max(rect.width, rect.height)) });
        }
        this._boardCacheRatio = ratio;
    }

    _previewSurfaceWires(surfaceId, delta) {
        const attached = ref => (ref?.type === 'surface-hole' && ref.surfaceId === surfaceId) ||
            (ref?.type === 'component-pin' && this.store.project.components.find(item => item.id === ref.componentId)
                ?.placement?.surfaceId === surfaceId);
        const shift = point => point && { x: point.x + delta.x, y: point.y + delta.y };
        for (const wire of this.store.project.wires) {
            const fromAttached = attached(wire.from);
            const toAttached = attached(wire.to);
            if (!fromAttached && !toAttached) continue;
            const route = this.store.routes.get(wire.id);
            const line = this.wireLayer.findOne(node => node.id?.() === `wire:${wire.id}`);
            if (!route || route.length < 2 || !line) continue;
            const preview = fromAttached && toAttached
                ? route.map(shift)
                : moveWireRouteEndpoints(route, {
                    from: fromAttached ? shift(route[0]) : route[0],
                    to: toAttached ? shift(route.at(-1)) : route.at(-1),
                    fromDirection: pinExitDirection(this.store.project, wire.from),
                    toDirection: pinExitDirection(this.store.project, wire.to),
                });
            const points = preview.flatMap(point => [point.x, point.y]);
            line.points(points);
            this.wireLayer.findOne(node => node.id?.() === `wire-selection:${wire.id}`)?.points(points);
        }
        this.wireLayer.batchDraw();
    }

    _drawBreadboardFace(group, surface, definition) {
        const art = breadboardArtwork(definition);
        const selected = surface.id === this._selectedSurfaceId;
        group.add(new Konva.Rect({
            name: 'board-body', x: 0, y: 0, width: art.width, height: art.height,
            cornerRadius: art.cornerRadius, fill: BREADBOARD_COLORS.body,
            stroke: selected ? this._themeColor('--primary-hover') : BREADBOARD_COLORS.bodyEdge,
            strokeWidth: selected ? .7 : .3,
            shadowColor: '#000', shadowBlur: 2.4, shadowOffsetY: 1, shadowOpacity: .28,
        }));
        for (const y of art.seams) {
            group.add(new Konva.Line({ points: [.6, y, art.width - .6, y], stroke: BREADBOARD_COLORS.seam, strokeWidth: .22, listening: false }));
        }
        group.add(new Konva.Rect({
            x: .6, y: art.channel.y1, width: art.width - 1.2, height: art.channel.y2 - art.channel.y1,
            cornerRadius: .5, listening: false,
            fillLinearGradientStartPoint: { x: 0, y: art.channel.y1 },
            fillLinearGradientEndPoint: { x: 0, y: art.channel.y2 },
            fillLinearGradientColorStops: [0, BREADBOARD_COLORS.channelShade, .45, BREADBOARD_COLORS.channel, 1, BREADBOARD_COLORS.body],
        }));
        for (const stripe of art.railStripes) {
            group.add(new Konva.Line({
                points: [stripe.x1, stripe.y, stripe.x2, stripe.y],
                stroke: stripe.color, strokeWidth: .32, lineCap: 'round', listening: false,
            }));
        }
        const half = art.holeSize / 2;
        group.add(new Konva.Shape({
            listening: false,
            sceneFunc: (context, shape) => {
                context.beginPath();
                for (const hole of definition.holes) context.rect(hole.x - half, hole.y - half, art.holeSize, art.holeSize);
                context.fillStrokeShape(shape);
            },
            fill: BREADBOARD_COLORS.hole, stroke: BREADBOARD_COLORS.holeRim, strokeWidth: .14,
        }));
        for (const label of art.labels) {
            const fontSize = label.text === '+' || label.text === '\u2212' ? 1.9 : 1.35;
            group.add(new Konva.Text({
                x: label.x - 2, y: label.y - fontSize / 2, width: 4, height: fontSize,
                text: label.text, align: 'center', verticalAlign: 'middle', fontSize,
                fontStyle: label.color ? 'bold' : 'normal', fill: label.color || BREADBOARD_COLORS.label, listening: false,
            }));
        }
    }

    _renderWires() {
        this.wireLayer.destroyChildren();
        for (const wire of this.store.project.wires) {
            const route = this.store.routes.get(wire.id);
            if (!route || route.length < 2) continue;
            const color = wire.color || this._themeColor('--accent-sensors');
            const line = new Konva.Line({
                id: `wire:${wire.id}`,
                points: route.flatMap(point => [point.x, point.y]),
                stroke: color,
                strokeWidth: .72,
                lineCap: 'round',
                lineJoin: 'round',
                shadowColor: '#000',
                shadowBlur: .55,
                shadowOffsetY: .28,
                shadowOpacity: .7,
        hitStrokeWidth: 'auto',
            });
            line.on('mouseenter', () => {
                this.stage.container().style.cursor = 'pointer';
                this._setHoverNet(wire.from);
            });
            line.on('mouseleave', () => {
                this.stage.container().style.cursor = '';
                this._setHoverNet(this._hoverNetFallbackRef());
            });
            line.draggable(true);
            line.on('dragstart', event => this._beginWireDrag(event, line, wire.id));
            line.on('dragmove', event => this._updateGroupDrag(event));
            line.on('dragend', event => this._finishGroupDrag(event));
            line.on('click tap', event => {
                if (!isPrimaryPointer(event)) return;
                event.cancelBubble = true;
                if (this._addWireBend()) return;
                this._selectWireWithOptions(wire.id, { additive: Boolean(event.evt?.shiftKey), toggle: Boolean(event.evt?.shiftKey), preserveGroup: true });
            });
            line.on('dblclick dbltap', event => {
                event.cancelBubble = true;
                const point = this._pointerWorld();
                const waypoints = insertWireWaypoint(wire, route, point, {
                    snap: this.store.manualWireSnap,
                    gridSize: 2.54,
                });
                this._selectWire(wire.id);
                this.store.setManualRoute(wire.id, waypoints);
                this._status = 'Wire point added. Drag it to reshape the route.';
                this.requestUpdate();
            });
            this.wireLayer.add(line);
        }
        this._refreshWireSelectionVisuals();
        this._applyNetHover();
    }

    _selectedItemCount() {
        return this._selectedComponentIds.size + this._selectedWireIds.size;
    }

    _syncSelectionPrimaries() {
        if (!this._selectedComponentIds.has(this._selectedComponentId)) {
            this._selectedComponentId = [...this._selectedComponentIds].at(-1) || null;
        }
        if (!this._selectedWireIds.has(this._selectedWireId)) {
            this._selectedWireId = [...this._selectedWireIds].at(-1) || null;
        }
    }

    _clearItemSelection() {
        this._selectedComponentIds.clear();
        this._selectedWireIds.clear();
        this._selectedComponentId = null;
        this._selectedWireId = null;
        this._clearWireSelectionVisuals();
        this._syncComponentVisualSelection();
        this._refreshNetFocus();
        this._renderInteractionLayer();
    }

    _selectComponent(componentId, { additive = false, toggle = false, preserveGroup = false } = {}) {
        if (!this.store.project.components.some(component => component.id === componentId)) return false;
        if (!additive && !(preserveGroup && this._selectedComponentIds.has(componentId) && this._selectedItemCount() > 1)) {
            this._clearItemSelection();
        }
        if (toggle && this._selectedComponentIds.has(componentId)) this._selectedComponentIds.delete(componentId);
        else this._selectedComponentIds.add(componentId);
        this._selectedComponentId = this._selectedComponentIds.has(componentId) ? componentId : null;
        this._syncSelectionPrimaries();
        this._selectedSurfaceId = null;
        this._refreshSelectionVisuals();
        return true;
    }

    _selectWire(wireId) {
        const selected = this._selectWireWithOptions(wireId);
        this._refreshWireSelectionVisuals();
        return selected;
    }

    _selectWireWithOptions(wireId, { additive = false, toggle = false, preserveGroup = false } = {}) {
        if (!this.store.project.wires.some(wire => wire.id === wireId)) return false;
        if (!additive && !(preserveGroup && this._selectedWireIds.has(wireId) && this._selectedItemCount() > 1)) {
            this._clearItemSelection();
        }
        if (toggle && this._selectedWireIds.has(wireId)) this._selectedWireIds.delete(wireId);
        else this._selectedWireIds.add(wireId);
        this._selectedWireId = this._selectedWireIds.has(wireId) ? wireId : null;
        this._syncSelectionPrimaries();
        this._selectedSurfaceId = null;
        this._status = this._selectedItemCount() === 0
            ? 'Selection cleared.'
            : this._selectedItemCount() > 1
            ? `${this._selectedItemCount()} items selected. Drag one to move the group; hold Shift to adjust the selection.`
            : (isOrthogonalRoute(this.store.routes.get(wireId))
                ? 'Wire selected. Drag it to move its route, or drag a straight section or corner to reshape it.'
                : 'Wire selected. Drag it to move its route, or drag a point to reshape it.');
        this._refreshSelectionVisuals();
        this.requestUpdate();
        return true;
    }

    _refreshSelectionVisuals() {
        this._refreshWireSelectionVisuals();
        this._syncComponentVisualSelection();
        this._refreshNetFocus();
        this._renderInteractionLayer();
        this.requestUpdate();
    }

    _clearWireSelectionVisuals() {
        if (!this.wireLayer) return;
        for (const name of ['wire-selection-overlay', 'wire-segment-handle', 'wire-waypoint-handle', 'wire-alignment-guide']) {
            for (const node of this.wireLayer.find(`.${name}`)) node.destroy();
        }
    }

    _refreshWireSelectionVisuals() {
        if (!this.wireLayer) return;
        this._clearWireSelectionVisuals();
        for (const wireId of this._selectedWireIds) {
            const wire = this.store.project.wires.find(item => item.id === wireId);
            const route = wire ? this.store.routes.get(wire.id) : null;
            const line = wire ? this.wireLayer.findOne(node => node.id?.() === `wire:${wire.id}`) : null;
            if (!wire || !route || route.length < 2 || !line) continue;
            const color = wire.color || this._themeColor('--accent-sensors');
            this.wireLayer.add(new Konva.Line({
                id: `wire-selection:${wire.id}`,
                name: 'wire-selection-overlay',
                points: route.flatMap(point => [point.x, point.y]),
                stroke: color,
                strokeWidth: .72,
                lineCap: 'round',
                lineJoin: 'round',
                // A lesson picture marks the step's wire with a glow and no editing handles.
                shadowColor: this._themeColor(this.preview ? '--accent' : '--primary-hover'),
                shadowBlur: this.preview ? 6 : 2.2,
                shadowOpacity: 1,
                listening: false,
            }));
            if (!this.preview && this._selectedWireIds.size === 1 && this._selectedComponentIds.size === 0) {
                if (isOrthogonalRoute(route)) this._addWireSegmentHandles(wire, route, line);
                this._addWireWaypointHandles(wire, route, line);
            }
        }
        this.wireLayer.batchDraw();
    }

    _syncComponentVisualSelection() {
        for (const wrapper of this.visualLayer?.children || []) {
            wrapper.classList.toggle('selected', this._selectedComponentIds.has(wrapper.dataset.componentId));
        }
    }

    _addWireSegmentHandles(wire, route, line) {
        const points = editableWirePoints(wire, route);
        for (let segmentIndex = 0; segmentIndex < points.length - 1; segmentIndex++) {
            const a = points[segmentIndex], b = points[segmentIndex + 1];
            const horizontal = Math.abs(a.y - b.y) < 1e-6;
            const vertical = Math.abs(a.x - b.x) < 1e-6;
            const length = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
            if ((!horizontal && !vertical) || length < 3) continue;
            const handle = new Konva.Rect({
                name: 'wire-segment-handle',
                x: (a.x + b.x) / 2,
                y: (a.y + b.y) / 2,
                width: (horizontal ? 4.2 : 1.7) / this.camera.zoom,
                height: (horizontal ? 1.7 : 4.2) / this.camera.zoom,
                offsetX: (horizontal ? 2.1 : .85) / this.camera.zoom,
                offsetY: (horizontal ? .85 : 2.1) / this.camera.zoom,
                cornerRadius: .45 / this.camera.zoom,
                fill: this._themeColor('--primary-hover'),
                stroke: this._themeColor('--text'),
                strokeWidth: .3 / this.camera.zoom,
                draggable: true,
                hitStrokeWidth: 2.2 / this.camera.zoom,
            });
            handle.setAttrs({ wireId: wire.id, segmentIndex });
            // The preview repositions every handle, so remember where the pointer dragged this one.
            let dragPoint = null;
            handle.on('mouseenter', () => {
                this.stage.container().style.cursor = horizontal ? 'ns-resize' : 'ew-resize';
            });
            handle.on('mouseleave', () => { this.stage.container().style.cursor = ''; });
            handle.on('click tap', event => { event.cancelBubble = true; });
            handle.on('dragmove', event => {
                event.cancelBubble = true;
                dragPoint = handle.position();
                const target = this._snapWireEditorPoint(dragPoint, route, { pitch: false });
                const waypoints = moveWireSegment(wire, route, segmentIndex, target, {
                    snap: false, gridSize: 2.54,
                });
                this._syncWireEditorPreview(wire.id, line, route, waypoints);
            });
            handle.on('dragend', event => {
                event.cancelBubble = true;
                const target = this._snapWireEditorPoint(dragPoint || handle.position(), route, { pitch: true });
                this._clearWireAlignmentGuides();
                const waypoints = moveWireSegment(wire, route, segmentIndex, target, {
                    snap: false, gridSize: 2.54,
                });
                this.store.setManualRoute(wire.id, waypoints);
                this._status = 'Wire route saved. Drag another section to keep adjusting it.';
                this.requestUpdate();
            });
            this.wireLayer.add(handle);
        }
    }

    _addWireWaypointHandles(wire, route, line) {
        const points = editableWirePoints(wire, route);
        for (let waypointIndex = 0; waypointIndex < points.length - 2; waypointIndex++) {
            const point = points[waypointIndex + 1];
            const handle = new Konva.Circle({
                name: 'wire-waypoint-handle',
                x: point.x,
                y: point.y,
                radius: 1.15 / this.camera.zoom,
                fill: this._themeColor('--primary-hover'),
                stroke: this._themeColor('--text'),
                strokeWidth: .42 / this.camera.zoom,
                shadowColor: '#000',
                shadowBlur: .7,
                shadowOpacity: .75,
                draggable: true,
                hitStrokeWidth: 2.3 / this.camera.zoom,
            });
            handle.setAttrs({ wireId: wire.id, waypointIndex });
            // The preview repositions every handle, so remember where the pointer dragged this one.
            let dragPoint = null;
            handle.on('mouseenter', () => { this.stage.container().style.cursor = 'move'; });
            handle.on('mouseleave', () => { this.stage.container().style.cursor = ''; });
            handle.on('click tap', event => { event.cancelBubble = true; });
            handle.on('dragmove', event => {
                event.cancelBubble = true;
                dragPoint = handle.position();
                const target = this._snapWireEditorPoint(dragPoint, route, { pitch: false });
                const waypoints = moveWireWaypoint(wire, route, waypointIndex, target, {
                    mode: isOrthogonalRoute(route) ? 'orthogonal' : 'freestyle',
                    snap: false,
                    gridSize: 2.54,
                });
                this._syncWireEditorPreview(wire.id, line, route, waypoints);
            });
            handle.on('dragend', event => {
                event.cancelBubble = true;
                const target = this._snapWireEditorPoint(dragPoint || handle.position(), route, { pitch: true });
                this._clearWireAlignmentGuides();
                const waypoints = moveWireWaypoint(wire, route, waypointIndex, target, {
                    mode: isOrthogonalRoute(route) ? 'orthogonal' : 'freestyle',
                    snap: false,
                    gridSize: 2.54,
                });
                this.store.setManualRoute(wire.id, waypoints);
                this._status = 'Wire route saved. Use Reset Wires to route it automatically again.';
                this.requestUpdate();
            });
            handle.on('dblclick dbltap', event => {
                event.cancelBubble = true;
                this.store.setManualRoute(wire.id, removeWireWaypoint(wire, route, waypointIndex));
                this._status = 'Wire point removed.';
                this.requestUpdate();
            });
            handle.on('contextmenu', event => {
                event.evt?.preventDefault?.();
                event.cancelBubble = true;
                this.store.setManualRoute(wire.id, removeWireWaypoint(wire, route, waypointIndex));
                this._status = 'Wire point removed.';
                this.requestUpdate();
            });
            this.wireLayer.add(handle);
        }
    }

    _snapWireEditorPoint(point, route, { pitch = false } = {}) {
        if (!this.store.manualWireSnap) return { x: point.x, y: point.y };
        const origin = route[0] || { x: 0, y: 0 };
        const fallback = pitch ? {
            x: origin.x + Math.round((point.x - origin.x) / 2.54) * 2.54,
            y: origin.y + Math.round((point.y - origin.y) / 2.54) * 2.54,
        } : { x: point.x, y: point.y };
        const tolerance = Math.min(1.27, 8 / (this.camera.pixelsPerMillimetre * this.camera.zoom));
        let bestX = null, bestY = null;
        const consider = (reference, priority) => {
            const dx = Math.abs(point.x - reference.x), dy = Math.abs(point.y - reference.y);
            if (dx <= tolerance && (!bestX || priority < bestX.priority ||
                (priority === bestX.priority && dx < bestX.distance))) {
                bestX = { value: reference.x, distance: dx, priority, reference };
            }
            if (dy <= tolerance && (!bestY || priority < bestY.priority ||
                (priority === bestY.priority && dy < bestY.distance))) {
                bestY = { value: reference.y, distance: dy, priority, reference };
            }
        };
        for (const routePoint of route) consider(routePoint, 0);
        for (const component of this.store.project.components) {
            const footprint = getFootprintDefinition(component.footprintId);
            for (const pin of footprint?.pins || []) {
                const pinPoint = resolveConnectionWorldPoint(this.store.project, componentPinRef(component.id, pin.pinId));
                if (!pinPoint) continue;
                consider(pinPoint, 1);
            }
        }
        const snapped = { x: bestX?.value ?? fallback.x, y: bestY?.value ?? fallback.y };
        this._renderWireAlignmentGuides(snapped, { x: bestX?.reference, y: bestY?.reference });
        return snapped;
    }

    _renderWireAlignmentGuides(target, references) {
        this._clearWireAlignmentGuides();
        const color = this._themeColor('--primary-hover');
        const addRuler = (a, b, vertical) => {
            if (!a || !b || Math.hypot(a.x - b.x, a.y - b.y) < .2) return;
            this.wireLayer.add(new Konva.Line({
                name: 'wire-alignment-guide',
                points: [a.x, a.y, b.x, b.y],
                stroke: color, strokeWidth: .24 / this.camera.zoom, dash: [1, .7], opacity: .92,
                listening: false,
            }));
            const tick = 1.15 / this.camera.zoom;
            for (const point of [a, b]) {
                this.wireLayer.add(new Konva.Line({
                    name: 'wire-alignment-guide',
                    points: vertical
                        ? [point.x - tick, point.y, point.x + tick, point.y]
                        : [point.x, point.y - tick, point.x, point.y + tick],
                    stroke: color, strokeWidth: .32 / this.camera.zoom, listening: false,
                }));
            }
        };
        if (references.x) addRuler(references.x, { x: target.x, y: target.y }, true);
        if (references.y) addRuler(references.y, { x: target.x, y: target.y }, false);
        this.wireLayer.batchDraw();
    }

    _clearWireAlignmentGuides() {
        if (!this.wireLayer) return;
        for (const guide of this.wireLayer.find('.wire-alignment-guide')) guide.destroy();
    }

    _syncWireEditorPreview(wireId, line, route, waypoints) {
        const preview = [route[0], ...waypoints, route.at(-1)];
        const points = preview.flatMap(point => [point.x, point.y]);
        line.points(points);
        const overlay = this.wireLayer.findOne(node => node.id?.() === `wire-selection:${wireId}`);
        overlay?.points(points);

        for (const handle of this.wireLayer.find('.wire-waypoint-handle')) {
            if (handle.getAttr('wireId') !== wireId) continue;
            const point = preview[handle.getAttr('waypointIndex') + 1];
            handle.visible(Boolean(point));
            if (point) handle.position(point);
        }

        for (const handle of this.wireLayer.find('.wire-segment-handle')) {
            if (handle.getAttr('wireId') !== wireId) continue;
            const index = handle.getAttr('segmentIndex');
            const a = preview[index], b = preview[index + 1];
            if (!a || !b) {
                handle.visible(false);
                continue;
            }
            const horizontal = Math.abs(a.y - b.y) < 1e-6;
            const vertical = Math.abs(a.x - b.x) < 1e-6;
            const length = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
            const visible = (horizontal || vertical) && length >= 3;
            handle.visible(visible);
            if (!visible) continue;
            handle.position({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
            handle.size({
                width: (horizontal ? 4.2 : 1.7) / this.camera.zoom,
                height: (horizontal ? 1.7 : 4.2) / this.camera.zoom,
            });
            handle.offset({
                x: (horizontal ? 2.1 : .85) / this.camera.zoom,
                y: (horizontal ? .85 : 2.1) / this.camera.zoom,
            });
        }
        this.wireLayer.batchDraw();
    }

    _renderComponents() {
        this.componentLayer.destroyChildren();
        for (const component of this.store.project.components) {
            const footprint = getFootprintDefinition(component.footprintId);
            if (!footprint) continue;
            const transform = componentWorldTransform(this.store.project, component);
            const group = new Konva.Group({
                id: `component:${component.id}`,
                name: 'physical-component',
                x: transform.x,
                y: transform.y,
                rotation: transform.rotation,
                draggable: true,
            });
            group.setAttrs({
                componentId: component.id,
                surfaceId: component.placement.type === 'surface' ? component.placement.surfaceId : null,
                baseX: transform.x,
                baseY: transform.y,
            });
            if (footprint.packageType === 'dip') this._drawDipPackage(group, component, footprint);
            else this._drawGenericComponent(group, component, footprint);
            this._drawComponentPins(group, component, footprint);
            this._installComponentInteraction(group, component);
            this.componentLayer.add(group);
        }
        this.componentLayer.batchDraw();
        this._renderComponentVisuals();
    }

    _createComponentArtwork(component, footprint = null) {
        const definition = componentLibrary[component.definitionId];
        // Every resistor, plugged in or loose, uses Elera's own artwork so it
        // keeps one look when it snaps onto the breadboard.
        const packageVisual = component.definitionId === 'resistor' ? getResistorPackageVisual(footprint) : null;
        let artwork;
        if (packageVisual) {
            artwork = document.createElement(packageVisual.tag);
            if (packageVisual.leadSpanMm) artwork.leadSpanMm = packageVisual.leadSpanMm;
            if (packageVisual.viewWidthMm) artwork.viewWidthMm = packageVisual.viewWidthMm;
            applyVisualProperties(artwork, definition, component.properties);
        } else {
            artwork = createPartVisualElement(definition, { instanceProperties: component.properties }) || document.createElement('div');
        }
        artwork.classList.add('component-artwork');
        const nativeSize = getComponentGeometry(component.definitionId)?.native?.size;
        const sourceWidth = Math.max(1, Number(packageVisual?.sourceSize.width || nativeSize?.width || definition?.size?.width || 120));
        const sourceHeight = Math.max(1, Number(packageVisual?.sourceSize.height || nativeSize?.height || definition?.size?.height || 80));
        artwork.style.width = `${sourceWidth}px`;
        artwork.style.height = `${sourceHeight}px`;
        artwork.dataset.sourceWidth = String(sourceWidth);
        artwork.dataset.sourceHeight = String(sourceHeight);
        return artwork;
    }

    _renderComponentVisuals() {
        if (!this.visualLayer) return;
        this.visualLayer.replaceChildren();
        for (const component of this.store.project.components) {
            const footprint = getFootprintDefinition(component.footprintId);
            if (!footprint || footprint.packageType === 'dip') continue;
            const wrapper = document.createElement('div');
            wrapper.className = `component-visual${this._selectedComponentIds.has(component.id) ? ' selected' : ''}`;
            wrapper.dataset.componentId = component.id;
            wrapper.append(this._createComponentArtwork(component, footprint));
            for (const pin of footprint.pins) {
                const projected = projectFootprintPoint(footprint, pin);
                const terminal = document.createElement('span');
                terminal.className = 'visual-terminal';
                terminal.dataset.pinId = pin.pinId;
                terminal.dataset.pinX = String(projected.x);
                terminal.dataset.pinY = String(projected.y);
                wrapper.append(terminal);
            }
            this.visualLayer.append(wrapper);
            this._positionComponentVisual(component.id);
            this._queueArtworkPinCalibration(component.id);
        }
        this._syncLessonGhostVisual();
        this._applyNetHover();
        this._applySimulation();
    }

    // Lit LEDs, servo angles and pressed buttons are properties of the part artwork.
    _applySimulation() {
        if (!this._simulation || !this.visualLayer) return;
        for (const wrapper of this.visualLayer.children) {
            const state = this._simulation[wrapper.dataset.componentId];
            const artwork = state && wrapper.querySelector('.component-artwork');
            if (!artwork) continue;
            for (const [name, value] of Object.entries(state)) {
                if (artwork[name] === value) continue;
                artwork[name] = value;
                // Pixels and screens are drawn by a function instead of a property.
                if (typeof value === 'function') value(artwork);
            }
        }
    }

    _fitArtworkPlacement(footprint, sourceWidth, sourceHeight, sourceBounds = null) {
        const bounds = footprint.routingBounds || { x: 0, y: 0, width: 24, height: 14 };
        const content = normalizeContentBounds(sourceBounds, { width: sourceWidth, height: sourceHeight });
        const scale = Math.min(bounds.width / content.width, bounds.height / content.height);
        return {
            x: bounds.x + (bounds.width - content.width * scale) / 2 - content.x * scale,
            y: bounds.y + (bounds.height - content.height * scale) / 2 - content.y * scale,
            scale,
            rotation: 0,
        };
    }

    _artworkPlacement(component, footprint, sourceWidth, sourceHeight) {
        const geometry = getComponentGeometry(component.definitionId);
        const packageVisual = component.definitionId === 'resistor' ? getResistorPackageVisual(footprint) : null;
        const nativePins = packageVisual?.nativePins ||
            componentLibrary[component.definitionId]?.visualAdapter?.nativePins || geometry?.native?.pins;
        if (footprint.placementMode === 'free' && footprint.artworkPlacement) {
            return { ...footprint.artworkPlacement };
        }
        if (footprint.placementMode !== 'breadboard-rigid' || !nativePins) {
            return this._fitArtworkPlacement(
                footprint, sourceWidth, sourceHeight, componentLibrary[component.definitionId]?.contentBounds,
            );
        }
        const matches = footprint.pins
            .filter(pin => nativePins[pin.pinId])
            .map(pin => ({ native: nativePins[pin.pinId], target: projectFootprintPoint(footprint, pin) }));
        const first = matches[0];
        const second = matches.find(match =>
            Math.hypot(match.native.x - first?.native.x, match.native.y - first?.native.y) > .001);
        if (!first || !second) return this._fitArtworkPlacement(footprint, sourceWidth, sourceHeight);
        const nativeAngle = Math.atan2(second.native.y - first.native.y, second.native.x - first.native.x);
        const targetAngle = Math.atan2(second.target.y - first.target.y, second.target.x - first.target.x);
        const rotation = (targetAngle - nativeAngle) * 180 / Math.PI;
        const nativeDistance = Math.hypot(second.native.x - first.native.x, second.native.y - first.native.y);
        const targetDistance = Math.hypot(second.target.x - first.target.x, second.target.y - first.target.y);
        const scale = targetDistance / nativeDistance;
        const radians = rotation * Math.PI / 180;
        const rotatedX = (first.native.x * Math.cos(radians) - first.native.y * Math.sin(radians)) * scale;
        const rotatedY = (first.native.x * Math.sin(radians) + first.native.y * Math.cos(radians)) * scale;
        return { x: first.target.x - rotatedX, y: first.target.y - rotatedY, scale, rotation };
    }

    _physicalArtworkCalibration(artwork, definition, pins, sourceWidth, sourceHeight, currentFootprint) {
        if (!definition?.tag?.startsWith('wokwi-')) {
            const content = normalizeContentBounds(definition?.contentBounds, {
                width: sourceWidth,
                height: sourceHeight,
            });
            const sourceXs = [content.x, content.x + content.width,
                ...pins.map(pin => Number(pin.x)).filter(Number.isFinite)];
            const sourceYs = [content.y, content.y + content.height,
                ...pins.map(pin => Number(pin.y)).filter(Number.isFinite)];
            const occupiedSourceBounds = {
                x: Math.min(...sourceXs),
                y: Math.min(...sourceYs),
                width: Math.max(...sourceXs) - Math.min(...sourceXs),
                height: Math.max(...sourceYs) - Math.min(...sourceYs),
            };
            const placement = this._fitArtworkPlacement(
                currentFootprint, sourceWidth, sourceHeight, occupiedSourceBounds,
            );
            const transformedPins = pins.map(pin => ({
                pinId: pin.name,
                x: placement.x + Number(pin.x) * placement.scale,
                y: placement.y + Number(pin.y) * placement.scale,
            }));
            const xs = [placement.x + occupiedSourceBounds.x * placement.scale,
                placement.x + (occupiedSourceBounds.x + occupiedSourceBounds.width) * placement.scale];
            const ys = [placement.y + occupiedSourceBounds.y * placement.scale,
                placement.y + (occupiedSourceBounds.y + occupiedSourceBounds.height) * placement.scale];
            return {
                placement,
                bounds: {
                    x: Math.min(...xs),
                    y: Math.min(...ys),
                    width: Math.max(...xs) - Math.min(...xs),
                    height: Math.max(...ys) - Math.min(...ys),
                },
                pins: transformedPins,
            };
        }
        const svg = artwork.shadowRoot?.querySelector('svg');
        const physicalWidth = cssLengthMillimetres(svg?.getAttribute('width')) || sourceWidth * MILLIMETRES_PER_CSS_PIXEL;
        const physicalHeight = cssLengthMillimetres(svg?.getAttribute('height')) || sourceHeight * MILLIMETRES_PER_CSS_PIXEL;
        const placement = { x: 0, y: 0, scale: MILLIMETRES_PER_CSS_PIXEL, rotation: 0 };
        return {
            placement,
            bounds: { x: 0, y: 0, width: physicalWidth, height: physicalHeight },
            pins: pins.map(pin => ({
                pinId: pin.name,
                x: Number(pin.x) * placement.scale,
                y: Number(pin.y) * placement.scale,
            })),
        };
    }

    // The lesson ghost calibrates like a placed part, so its outline has the real size.
    _visualComponent(componentId) {
        const ghost = this._lessonGhost?.component;
        return this.store.project.components.find(item => item.id === componentId)
            || (ghost?.id === componentId ? ghost : null);
    }

    _queueArtworkPinCalibration(componentId, retries = 40) {
        if (this._pendingPinCalibration.has(componentId)) return;
        const component = this._visualComponent(componentId);
        const footprint = getFootprintDefinition(component?.footprintId);
        if (!component || footprint?.placementMode !== 'free') return;
        this._pendingPinCalibration.add(componentId);
        const inspect = remaining => requestAnimationFrame(async () => {
            const wrapper = [...(this.visualLayer?.children || [])].find(node => node.dataset.componentId === componentId);
            const artwork = wrapper?.querySelector('.component-artwork');
            const current = this._visualComponent(componentId);
            const currentFootprint = getFootprintDefinition(current?.footprintId);
            if (!artwork || !current || !currentFootprint) {
                this._pendingPinCalibration.delete(componentId);
                return;
            }
            let definition = componentLibrary[current.definitionId];
            if (definition?.type === 'custom' && !definition.contentBounds && definition.imageUrl) {
                try {
                    const metrics = await measureImageContent(definition.imageUrl);
                    definition = registerCustomComponent({
                        ...definition,
                        size: metrics.size,
                        contentBounds: metrics.contentBounds,
                    }) || definition;
                } catch {
                    // Keep the full image bounds when legacy artwork cannot be sampled.
                }
            }
            const adapterPins = definition?.visualAdapter?.nativePins;
            const rawPins = definition?.type === 'custom'
                ? definition.customPins
                : adapterPins && Object.keys(adapterPins).length
                    ? Object.entries(adapterPins).map(([name, point]) => ({ name, ...point }))
                    : artwork.pinInfo;
            const isPinless = definition?.pinless === true;
            if ((!rawPins || !rawPins.length) && !isPinless && remaining > 0) {
                inspect(remaining - 1);
                return;
            }
            this._pendingPinCalibration.delete(componentId);
            if (!rawPins?.length && !isPinless) return;
            const pins = rawPins?.length
                ? calibratePhysicalPinInfo(current.definitionId, [...rawPins])
                : [];
            const sourceWidth = Number(artwork.dataset.sourceWidth || 120);
            const sourceHeight = Number(artwork.dataset.sourceHeight || 80);
            const physical = this._physicalArtworkCalibration(
                artwork, definition, pins, sourceWidth, sourceHeight, currentFootprint,
            );
            if (calibrateFreeComponentFootprint(current.definitionId, {
                pins: physical.pins,
                routingBounds: physical.bounds,
                artworkPlacement: physical.placement,
                allowEmptyPins: isPinless,
            })) {
                // Pin calibration changes component geometry, not just routes.
                // Rebuild both marker layers immediately so the first visible
                // frame cannot retain the temporary generated footprint.
                this._renderComponents();
                this.store.recomputeRoutes();
                this._renderLessonGhost();
                this._refitLesson();
                this._renderInteractionLayer();
            }
        });
        inspect(retries);
    }

    _positionComponentVisual(componentId, overrideTransform = null) {
        if (!this.visualLayer) return;
        const wrapper = [...this.visualLayer.children].find(node => node.dataset.componentId === componentId);
        const component = this.store.project.components.find(item => item.id === componentId);
        this._placeComponentVisual(wrapper, component, overrideTransform);
    }

    _placeComponentVisual(wrapper, component, overrideTransform = null) {
        const footprint = getFootprintDefinition(component?.footprintId);
        const artwork = wrapper?.querySelector('.component-artwork');
        if (!wrapper || !component || !footprint || !artwork) return;
        const transform = overrideTransform || componentWorldTransform(this.store.project, component);
        const scale = this.camera.pixelsPerMillimetre * this.camera.zoom;
        const sourceWidth = Number(artwork.dataset.sourceWidth || 120);
        const sourceHeight = Number(artwork.dataset.sourceHeight || 80);
        const placement = this._artworkPlacement(component, footprint, sourceWidth, sourceHeight);
        wrapper.style.transform = `translate(${transform.x * scale}px, ${transform.y * scale}px) rotate(${transform.rotation || 0}deg)`;
        artwork.style.transform = `translate(${placement.x * scale}px, ${placement.y * scale}px) rotate(${placement.rotation}deg) scale(${placement.scale * scale})`;
        for (const terminal of wrapper.querySelectorAll('.visual-terminal')) {
            terminal.style.transform = `translate(${Number(terminal.dataset.pinX) * scale - 3.5}px, ${Number(terminal.dataset.pinY) * scale - 3.5}px)`;
        }
    }

    _positionComponentVisuals() {
        if (!this.visualLayer) return;
        for (const component of this.store.project.components) this._positionComponentVisual(component.id);
        const ghost = this.visualLayer.querySelector('.lesson-ghost');
        if (ghost) this._placeComponentVisual(ghost, this._lessonGhost?.component);
    }

    // Guided build: the next part or wire drawn as a glowing outline.
    _syncLessonGhostVisual() {
        if (!this.visualLayer) return;
        this.visualLayer.querySelector('.lesson-ghost')?.remove();
        const component = this._lessonGhost?.kind === 'component' ? this._lessonGhost.component : null;
        const footprint = getFootprintDefinition(component?.footprintId);
        if (!footprint || footprint.packageType === 'dip') return;
        const wrapper = document.createElement('div');
        wrapper.className = 'component-visual lesson-ghost';
        wrapper.dataset.componentId = component.id;
        wrapper.append(this._createComponentArtwork(component, footprint));
        this.visualLayer.append(wrapper);
        this._placeComponentVisual(wrapper, component);
        this._queueArtworkPinCalibration(component.id);
    }

    _renderLessonGhost() {
        if (!this.ghostLayer) return;
        this._ghostAnimation?.stop();
        this.ghostLayer.destroyChildren();
        this._syncLessonGhostVisual();
        const ghost = this._lessonGhost;
        const accent = this._themeColor('--accent');
        const rings = [], dashes = [];
        const target = (point, radius = 1.1) => {
            this.ghostLayer.add(new Konva.Circle({ x: point.x, y: point.y, radius: radius * .7, fill: accent, opacity: .85, listening: false }));
            const ring = new Konva.Circle({ x: point.x, y: point.y, radius, stroke: accent, strokeWidth: .35, listening: false });
            ring.setAttr('baseRadius', radius);
            rings.push(ring);
            this.ghostLayer.add(ring);
        };
        const outline = attrs => {
            const shape = new Konva.Rect({ stroke: accent, strokeWidth: .5, dash: [2, 1.2], listening: false, ...attrs });
            dashes.push(shape);
            this.ghostLayer.add(shape);
        };
        if (ghost?.kind === 'surface') {
            const definition = getSurfaceDefinition(ghost.surface);
            outline({ ...ghost.surface.transform, width: definition?.width || 84, height: definition?.height || 57, cornerRadius: 1.5 });
        } else if (ghost?.kind === 'component') {
            for (const hole of ghost.holes) {
                const surface = this.store.project.surfaces.find(item => item.id === hole.surfaceId);
                if (!surface) continue;
                for (const holeId of holesInElectricalGroup(surface, hole.holeId)) {
                    const point = holeWorldPosition(surface, holeId);
                    this.ghostLayer.add(new Konva.Circle({ x: point.x, y: point.y, radius: .9, fill: accent, opacity: .22, listening: false }));
                }
                target(holeWorldPosition(surface, hole.holeId));
            }
            const bounds = getFootprintDefinition(ghost.component.footprintId)?.routingBounds;
            if (!ghost.holes.length && bounds) {
                const transform = componentWorldTransform(this.store.project, ghost.component);
                outline({
                    x: transform.x, y: transform.y, rotation: transform.rotation, cornerRadius: 2,
                    offsetX: -bounds.x + 1.5, offsetY: -bounds.y + 1.5, width: bounds.width + 3, height: bounds.height + 3,
                });
            }
        } else if (ghost?.kind === 'wire') {
            // An accent halo keeps dark wire colours (ground is black) visible on the dark canvas.
            this.ghostLayer.add(new Konva.Line({
                points: [ghost.from.x, ghost.from.y, ghost.to.x, ghost.to.y],
                stroke: accent, strokeWidth: 1.6, lineCap: 'round', opacity: .3, listening: false,
            }));
            const line = new Konva.Line({
                points: [ghost.from.x, ghost.from.y, ghost.to.x, ghost.to.y],
                stroke: ghost.color, strokeWidth: .7, dash: [1.6, 1.1], lineCap: 'round', listening: false,
            });
            dashes.push(line);
            this.ghostLayer.add(line);
            target(ghost.from, 1.3);
            target(ghost.to, 1.3);
        }
        this.ghostLayer.batchDraw();
        if (!ghost || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
        let lastDraw = -Infinity;
        this._ghostAnimation = new Konva.Animation(frame => {
            // About 20 fps is plenty for a slow pulse; returning false skips the layer redraw.
            if (frame.time - lastDraw < 50) return false;
            lastDraw = frame.time;
            const phase = (frame.time % 1400) / 1400;
            for (const ring of rings) {
                ring.radius(ring.getAttr('baseRadius') * (1 + phase * 1.3));
                ring.opacity(1 - phase);
            }
            for (const item of dashes) item.dashOffset(-frame.time / 180);
        }, this.upperLayer);
        this._ghostAnimation.start();
    }

    // Frames a lesson's finished circuit. The panel opening beside the canvas and
    // the first artwork calibration both change the layout afterwards, so the
    // frame follows them until the student pans or zooms.
    _refitLesson() {
        const untouched = this._fittedCamera && ['zoom', 'panX', 'panY'].every(key => this.camera[key] === this._fittedCamera[key]);
        if (!this._lessonFit?.target || (Date.now() - this._lessonFit.at > 2500 && !untouched)) return false;
        this._fitToBounds(this._lessonFit.bounds || lessonBounds(this._lessonFit.target));
        this._fittedCamera = { ...this.camera };
        return true;
    }

    _fitToBounds(bounds) {
        if (!this.stage || !bounds) return;
        const width = this.stage.width(), height = this.stage.height();
        const fit = Math.min(width / (bounds.width * CAMERA.pixelsPerMillimetre), height / (bounds.height * CAMERA.pixelsPerMillimetre));
        // A thumbnail is far smaller than anything worth zooming out to while editing.
        this.camera.zoom = Math.max(this.preview ? .1 : CAMERA.minZoom, Math.min(CAMERA.maxZoom, fit * .9));
        const scale = this.camera.pixelsPerMillimetre * this.camera.zoom;
        this.camera.panX = width / 2 - (bounds.x + bounds.width / 2) * scale;
        this.camera.panY = height / 2 - (bounds.y + bounds.height / 2) * scale;
        this._applyCamera();
    }

    _drawDipPackage(group, component, footprint) {
        const selected = this._selectedComponentIds.has(component.id);
        const pins = footprint.pins.map(pin => ({ ...pin, ...projectFootprintPoint(footprint, pin) }));
        const xs = pins.map(pin => pin.x);
        const ys = pins.map(pin => pin.y);
        const left = Math.min(...xs) - footprint.pitch / 2 + .18;
        const right = Math.max(...xs) + footprint.pitch / 2 - .18;
        const topPins = Math.min(...ys);
        const bottomPins = Math.max(...ys);
        // A real DIP body is 6.35 mm across between its two 7.62 mm rows of legs.
        const inset = Math.max(.3, (footprint.rowSpacing - 6.35) / 2);
        const bodyTop = topPins + inset;
        const bodyBottom = bottomPins - inset;
        for (const pin of pins) {
            const towardBody = Math.abs(pin.y - topPins) < .001 ? 1 : -1;
            const bodyY = towardBody > 0 ? bodyTop : bodyBottom;
            // Leg: a wide shoulder at the body, narrowing to the part that goes into the hole.
            group.add(new Konva.Rect({
                x: pin.x - .62, y: Math.min(bodyY, bodyY - towardBody * .5), width: 1.24, height: .5,
                fill: '#c3c7cc', listening: false,
            }));
            group.add(new Konva.Rect({
                x: pin.x - .26, y: Math.min(pin.y, bodyY - towardBody * .5), width: .52,
                height: Math.abs(bodyY - towardBody * .5 - pin.y), fill: '#c3c7cc', listening: false,
            }));
        }
        group.add(new Konva.Rect({
            x: left, y: bodyTop, width: right - left, height: bodyBottom - bodyTop, cornerRadius: .35,
            fill: '#2a2a2e', stroke: selected ? this._themeColor('--primary-hover') : '#111113', strokeWidth: selected ? .65 : .2,
            name: 'component-body',
        }));
        const pin1 = pins.find(pin => pin.pinId === '1');
        const lastPin = pins.find(pin => pin.pinId === String(footprint.pinCount));
        const notchOnLeft = pin1.x <= (left + right) / 2;
        group.add(new Konva.Arc({
            x: notchOnLeft ? left : right, y: (pin1.y + lastPin.y) / 2, innerRadius: 0, outerRadius: .75, angle: 180,
            rotation: notchOnLeft ? 270 : 90, fill: '#18181b', listening: false,
        }));
        group.add(new Konva.Circle({
            x: pin1.x + (notchOnLeft ? .75 : -.75), y: pin1.y < (bodyTop + bodyBottom) / 2 ? bodyTop + .75 : bodyBottom - .75,
            radius: .32, fill: '#4b4b52', listening: false,
        }));
        const label = getPhysicalComponentDefinition(component.definitionId)?.visual?.label || `DIP-${footprint.pinCount}`;
        // Keep the marking readable when the chip is turned round on the board.
        const upsideDown = Math.abs((((component.placement?.rotation || 0) % 360) + 360) % 360 - 180) < 45;
        const labelWidth = right - left - 1;
        group.add(new Konva.Text({
            x: left + .5 + labelWidth / 2, y: (bodyTop + bodyBottom) / 2, width: labelWidth,
            offsetX: labelWidth / 2, offsetY: .9, rotation: upsideDown ? 180 : 0,
            text: label, align: 'center', fontSize: 1.8, fontStyle: 'bold', fill: '#d4d4d8', listening: false,
        }));
    }

    _drawGenericComponent(group, component, footprint) {
        const definition = componentLibrary[component.definitionId];
        const packageVisual = component.definitionId === 'resistor' ? getResistorPackageVisual(footprint) : null;
        const nativeSize = getComponentGeometry(component.definitionId)?.native?.size;
        // Keep the interaction box in the same coordinate system as the DOM
        // artwork. Physical resistor variants intentionally do not use the
        // much wider original Wokwi resistor source dimensions.
        const sourceWidth = Math.max(1, Number(packageVisual?.sourceSize.width || nativeSize?.width || definition?.size?.width || 120));
        const sourceHeight = Math.max(1, Number(packageVisual?.sourceSize.height || nativeSize?.height || definition?.size?.height || 80));
        const placement = this._artworkPlacement(component, footprint, sourceWidth, sourceHeight);
        // Some Wokwi hosts use SVG viewBox dimensions while their inner SVG
        // declares a much smaller physical CSS size (HX711: 580x430 versus
        // 58x43mm). Calibrated bounds are the real visible artwork extent.
        const calibratedBounds = footprint.placementMode === 'free' && footprint.artworkPlacement
            ? footprint.routingBounds
            : null;
        const corners = calibratedBounds
            ? [
                { x: calibratedBounds.x, y: calibratedBounds.y },
                { x: calibratedBounds.x + calibratedBounds.width, y: calibratedBounds.y },
                { x: calibratedBounds.x, y: calibratedBounds.y + calibratedBounds.height },
                { x: calibratedBounds.x + calibratedBounds.width, y: calibratedBounds.y + calibratedBounds.height },
            ]
            : (() => {
                const radians = placement.rotation * Math.PI / 180;
                const cos = Math.cos(radians) * placement.scale;
                const sin = Math.sin(radians) * placement.scale;
                return [
                    { x: 0, y: 0 }, { x: sourceWidth, y: 0 },
                    { x: 0, y: sourceHeight }, { x: sourceWidth, y: sourceHeight },
                ].map(point => ({
                    x: placement.x + point.x * cos - point.y * sin,
                    y: placement.y + point.x * sin + point.y * cos,
                }));
            })();
        const left = Math.min(...corners.map(point => point.x));
        const right = Math.max(...corners.map(point => point.x));
        const top = Math.min(...corners.map(point => point.y));
        const bottom = Math.max(...corners.map(point => point.y));
        // Interaction-only hit region. The DOM/Wokwi/custom artwork above it is
        // the visual. Match its transformed bounds exactly: no placeholder and
        // no selectable empty margin around the real component.
        group.add(new Konva.Rect({
            name: 'component-body', x: left, y: top, width: right - left, height: bottom - top,
            fill: 'rgba(0, 0, 0, 0.001)',
            strokeEnabled: false,
        }));
    }

    _drawComponentPins(group, component, footprint) {
        for (const pin of footprint.pins) {
            const projected = projectFootprintPoint(footprint, pin);
            const circle = new Konva.Circle({
                name: 'semantic-terminal', x: projected.x, y: projected.y, radius: .82,
                fill: this._themeColor('--text'), stroke: this._themeColor('--primary-hover'), strokeWidth: .3, opacity: .94,
                // Otherwise Konva draws every translucent pin through a stage-sized buffer canvas.
                perfectDrawEnabled: false,
                hitStrokeWidth: 1.3,
            });
            circle.setAttr('connectionRef', componentPinRef(component.id, pin.pinId));
            circle.on('mouseenter', () => {
                const ref = circle.getAttr('connectionRef');
                this._hoveredTerminalRef = ref;
                this._setHoveredPinView(ref);
                this._setVisualTerminalHover(ref, true);
                this._setHoverNet(ref);
                circle.setAttrs({
                    radius: 1.14,
                    fill: this._themeColor('--primary-hover'),
                    stroke: this._themeColor('--text'),
                    strokeWidth: .42,
                    shadowColor: this._themeColor('--primary-hover'),
                    shadowBlur: 2.2,
                    shadowOpacity: 1,
                    shadowEnabled: true,
                });
                this.componentLayer.batchDraw();
                this.stage.container().style.cursor = 'crosshair';
                if (this.interaction.state.type === 'drawing-wire') this._renderInteractionLayer();
            });
            circle.on('mouseleave', () => {
                const ref = circle.getAttr('connectionRef');
                this._hoveredTerminalRef = null;
                this._setVisualTerminalHover(ref, false);
                circle.setAttrs({
                    radius: .82,
                    fill: this._themeColor('--text'),
                    stroke: this._themeColor('--primary-hover'),
                    strokeWidth: .3,
                    shadowEnabled: false,
                });
                this.componentLayer.batchDraw();
                this._setHoveredPinView(this._hoveredHole
                    ? surfaceHoleRef(this._hoveredHole.surfaceId, this._hoveredHole.holeId)
                    : null);
                this._setHoverNet(this._hoverNetFallbackRef());
                this.stage.container().style.cursor = '';
                if (this.interaction.state.type === 'drawing-wire') this._renderInteractionLayer();
            });
            circle.on('click tap', event => {
                if (!isPrimaryPointer(event)) return;
                event.cancelBubble = true;
                this._activateTerminal(circle.getAttr('connectionRef'));
            });
            group.add(circle);
        }
    }

    _setVisualTerminalHover(ref, hovered) {
        if (ref?.type !== 'component-pin' || !this.visualLayer) return;
        for (const wrapper of this.visualLayer.children) {
            if (wrapper.dataset.componentId !== ref.componentId) continue;
            for (const terminal of wrapper.querySelectorAll('.visual-terminal')) {
                if (terminal.dataset.pinId === String(ref.pinId)) terminal.classList.toggle('hovered', hovered);
            }
        }
    }

    _setHoveredPinView(ref) {
        if (!ref) {
            this._hoveredPinView = null;
            return;
        }
        if (ref.type === 'component-pin') {
            const component = this.store.project.components.find(item => item.id === ref.componentId);
            const definition = component
                ? (componentLibrary[component.definitionId] || getPhysicalComponentDefinition(component.definitionId))
                : null;
            const role = definition?.pinMeta?.[ref.pinId] || definition?.autoWire?.[ref.pinId];
            this._hoveredPinView = {
                owner: definition?.name || component?.definitionId || 'Component pin',
                name: ref.pinId,
                detail: role ? String(role).replaceAll('_', ' ') : 'Component pin',
            };
            return;
        }
        if (ref.type === 'surface-hole') {
            const surface = this.store.project.surfaces.find(item => item.id === ref.surfaceId);
            const definition = getSurfaceDefinition(surface);
            const hole = definition?.getHole(ref.holeId);
            this._hoveredPinView = {
                owner: definition?.name || 'Breadboard',
                name: ref.holeId,
                detail: hole?.zone === 'rail'
                    ? `${hole.polarity || 'power'} rail`
                    : 'Terminal strip',
            };
        }
    }

    _installComponentInteraction(group, component) {
        let grabOffset = { x: 0, y: 0 };
        if (componentLibrary[component.definitionId]?.simulation?.kind === 'button') {
            // While code runs, pressing the button on the canvas presses it in the circuit instead of dragging it.
            const press = value => window.dispatchEvent(new CustomEvent('elera-simulation-input', { detail: { componentId: component.id, value } }));
            group.on('mousedown touchstart', () => {
                if (!this._simulation) return;
                group.draggable(false);
                press(1);
                window.addEventListener('pointerup', () => {
                    group.draggable(true);
                    press(0);
                }, { once: true });
            });
        }
        if (componentLibrary[component.definitionId]?.simulation?.kind === 'switch') {
            // While code runs, a click flips the switch.
            group.on('click tap', () => {
                if (this._simulation) window.dispatchEvent(new CustomEvent('elera-simulation-input', { detail: { componentId: component.id, toggle: true } }));
            });
        }
        group.on('mouseenter', () => { this.stage.container().style.cursor = 'move'; });
        group.on('mouseleave', () => { this.stage.container().style.cursor = ''; });
        group.on('dragstart', event => {
            this._selectComponent(component.id, {
                additive: Boolean(event.evt?.shiftKey),
                preserveGroup: true,
            });
            if (this._selectedItemCount() > 1) {
                this._beginGroupDrag(group);
                return;
            }
            const pointer = this._pointerWorld();
            grabOffset = { x: pointer.x - group.x(), y: pointer.y - group.y() };
            this.interaction.beginComponentDrag(component.id);
            const canSnap = footprintsForComponent(component.definitionId)
                .some(footprint => footprint.placementMode === 'breadboard-rigid');
            this._status = canSnap
                ? 'Move over the breadboard to find a valid set of holes.'
                : 'Release to place the component.';
            this.requestUpdate();
        });
        group.on('dragmove', event => {
            if (this._groupDrag) {
                this._updateGroupDrag(event);
                return;
            }
            const pointer = this._pointerWorld();
            const anchor = { x: pointer.x - grabOffset.x, y: pointer.y - grabOffset.y };
            const candidate = this.interaction.updateComponentDrag(anchor);
            if (candidate) {
                const preview = structuredClone(component);
                preview.placement = { type: 'surface', surfaceId: candidate.surfaceId, rotation: candidate.rotation, bindings: candidate.bindings };
                const transform = componentWorldTransform(this.store.project, preview);
                group.position({ x: transform.x, y: transform.y });
                group.rotation(transform.rotation);
                this._status = `${Object.keys(candidate.bindings).length} holes aligned. Release to place the component.`;
            } else {
                group.position(anchor);
                this._status = component.placement.type === 'surface'
                    ? 'Move over valid breadboard holes, or release to place it freely.'
                    : 'Release to place the component here.';
            }
            this._positionComponentVisual(component.id, { x: group.x(), y: group.y(), rotation: group.rotation() });
            this._previewConnectedWires(component, { x: group.x(), y: group.y(), rotation: group.rotation() });
            this.componentLayer.batchDraw();
            this.requestUpdate();
        });
        group.on('dragend', event => {
            if (this._groupDrag) {
                this._finishGroupDrag(event);
                return;
            }
            const pointer = this._pointerWorld();
            const anchor = { x: pointer.x - grabOffset.x, y: pointer.y - grabOffset.y };
            const committed = this.interaction.commitComponentDrag(anchor);
            this._status = committed
                ? (getFootprintDefinition(component.footprintId)?.placementMode === 'breadboard-rigid'
                    ? (this.store.project.components.find(item => item.id === component.id)?.placement.type === 'surface'
                        ? 'Placement snapped to breadboard holes.'
                        : 'Component detached and placed freely.')
                    : 'Component moved.')
                : 'Component position was unchanged.';
            this._renderScene();
            this.requestUpdate();
        });
        group.on('click tap', event => {
            if (!isPrimaryPointer(event)) return;
            event.cancelBubble = true;
            // A part's artwork covers the breadboard holes around its legs.
            // Clicking one of them wires that hole (or the nearest free hole in
            // its strip) instead of selecting the part; Shift-click still selects.
            if (!event.evt?.shiftKey && !this._simulation && event.target?.hasName?.('component-body')) {
                const hole = pickHole(this.store.project, this._pointerWorld(), { overPart: true });
                if (hole) {
                    this._activateTerminal(hole);
                    return;
                }
            }
            if (!event.evt?.shiftKey && this._addWireBend()) return;
            this._selectComponent(component.id, {
                additive: Boolean(event.evt?.shiftKey),
                toggle: Boolean(event.evt?.shiftKey),
                preserveGroup: true,
            });
            this._status = this._selectedItemCount() === 0
                ? 'Selection cleared.'
                : this._selectedItemCount() > 1
                ? `${this._selectedItemCount()} items selected. Drag one to move the group; hold Shift to adjust the selection.`
                : `Drag ${getPhysicalComponentDefinition(component.definitionId)?.name || component.definitionId} to move it, or press Delete to remove it.`;
            this._renderComponents();
            this.requestUpdate();
        });
    }

    _beginWireDrag(event, line, wireId) {
        this._selectWireWithOptions(wireId, {
            additive: Boolean(event.evt?.shiftKey),
            preserveGroup: true,
        });
        this._beginGroupDrag(line);
    }

    _beginGroupDrag(sourceNode) {
        const pointer = this._pointerWorld();
        this.interaction.cancel();
        for (const name of ['wire-segment-handle', 'wire-waypoint-handle', 'wire-alignment-guide']) {
            for (const node of this.wireLayer.find(`.${name}`)) node.destroy();
        }
        this.wireLayer.batchDraw();
        this._groupDrag = {
            sourceNode,
            startPointer: { ...pointer },
            componentIds: [...this._selectedComponentIds],
            wireIds: [...this._selectedWireIds],
            componentTransforms: Object.fromEntries(this.store.project.components
                .filter(component => this._selectedComponentIds.has(component.id))
                .map(component => [component.id, componentWorldTransform(this.store.project, component)])),
            routes: Object.fromEntries([...this.store.routes].map(([wireId, points]) =>
                [wireId, points.map(point => ({ ...point }))])),
            delta: { x: 0, y: 0 },
        };
        this._refreshNetFocus();
        this._status = `Moving ${this._selectedItemCount()} selected ${this._selectedItemCount() === 1 ? 'item' : 'items'}.`;
        this.requestUpdate();
    }

    _selectionPreviewRoute(wire, route, delta) {
        const selectedComponents = new Set(this._groupDrag?.componentIds || []);
        const selectedWires = new Set(this._groupDrag?.wireIds || []);
        const endpointMoves = ref => ref?.type === 'component-pin' && selectedComponents.has(ref.componentId);
        const shiftEndpoint = (point, moved) => moved
            ? { x: point.x + delta.x, y: point.y + delta.y }
            : { ...point };
        const from = shiftEndpoint(route[0], endpointMoves(wire.from));
        const to = shiftEndpoint(route.at(-1), endpointMoves(wire.to));
        return selectedWires.has(wire.id)
            ? translateWireRoute(route, { delta, from, to })
            : moveWireRouteEndpoints(route, {
                from,
                to,
                fromDirection: pinExitDirection(this.store.project, wire.from),
                toDirection: pinExitDirection(this.store.project, wire.to),
            });
    }

    _updateGroupDrag(event) {
        if (!this._groupDrag) return;
        event.cancelBubble = true;
        const pointer = this._pointerWorld();
        const delta = {
            x: pointer.x - this._groupDrag.startPointer.x,
            y: pointer.y - this._groupDrag.startPointer.y,
        };
        this._groupDrag.delta = delta;
        for (const componentId of this._groupDrag.componentIds) {
            const transform = this._groupDrag.componentTransforms[componentId];
            const node = this.componentLayer.findOne(item => item.getAttr?.('componentId') === componentId);
            if (!transform || !node) continue;
            const preview = { x: transform.x + delta.x, y: transform.y + delta.y, rotation: transform.rotation || 0 };
            node.position(preview);
            node.rotation(preview.rotation);
            this._positionComponentVisual(componentId, preview);
        }
        for (const wire of this.store.project.wires) {
            const route = this._groupDrag.routes[wire.id];
            if (!route) continue;
            const touchesSelection = [wire.from, wire.to].some(ref =>
                ref?.type === 'component-pin' && this._groupDrag.componentIds.includes(ref.componentId));
            if (!touchesSelection && !this._groupDrag.wireIds.includes(wire.id)) continue;
            const line = this.wireLayer.findOne(node => node.id?.() === `wire:${wire.id}`);
            if (!line) continue;
            line.position({ x: 0, y: 0 });
            const preview = this._selectionPreviewRoute(wire, route, delta);
            const points = preview.flatMap(point => [point.x, point.y]);
            line.points(points);
            this.wireLayer.findOne(node => node.id?.() === `wire-selection:${wire.id}`)?.points(points);
        }
        this.componentLayer.batchDraw();
        this.wireLayer.batchDraw();
        this._renderInteractionLayer();
    }

    _finishGroupDrag(event) {
        if (!this._groupDrag) return;
        event.cancelBubble = true;
        const drag = this._groupDrag;
        this._groupDrag = null;
        if (drag.sourceNode?.id?.().startsWith('wire:')) drag.sourceNode.position({ x: 0, y: 0 });
        if (Math.hypot(drag.delta.x, drag.delta.y) > 1e-6) {
            this.store.execute(moveSelectionCommand({
                componentIds: drag.componentIds,
                wireIds: drag.wireIds,
                delta: drag.delta,
                routes: drag.routes,
            }));
            this._status = `${drag.componentIds.length + drag.wireIds.length} selected ${drag.componentIds.length + drag.wireIds.length === 1 ? 'item' : 'items'} moved together.`;
        } else {
            this._renderScene();
        }
        this.requestUpdate();
    }

    _previewConnectedWires(component, transform) {
        const footprint = getFootprintDefinition(component.footprintId);
        if (!footprint) return;
        const previewPoint = ref => {
            if (ref?.type !== 'component-pin' || ref.componentId !== component.id) return null;
            const pin = footprint.pins.find(item => item.pinId === ref.pinId);
            return pin ? applyTransform(projectFootprintPoint(footprint, pin), transform) : null;
        };
        for (const wire of this.store.project.wires) {
            const from = previewPoint(wire.from), to = previewPoint(wire.to);
            if (!from && !to) continue;
            const line = this.wireLayer.findOne(node => node.id?.() === `wire:${wire.id}`);
            if (!line) continue;
            const route = this.store.routes.get(wire.id);
            const points = moveWireRouteEndpoints(route, {
                from,
                to,
                fromDirection: from ? pinExitDirection(this.store.project, wire.from) : null,
                toDirection: to ? pinExitDirection(this.store.project, wire.to) : null,
            });
            line.points(points.flatMap(point => [point.x, point.y]));
        }
        this.wireLayer.batchDraw();
    }

    _hoverNetFallbackRef() {
        if (this._hoveredTerminalRef) return this._hoveredTerminalRef;
        return this._hoveredHole ? surfaceHoleRef(this._hoveredHole.surfaceId, this._hoveredHole.holeId) : null;
    }

    _isNetFocusBusy() {
        return this.interaction?.state?.type !== 'idle' || Boolean(this._groupDrag || this._marquee?.active || this._panning);
    }

    /**
     * Track the wire, pin or hole under the pointer. Its net is only lit after
     * the pointer rests for a moment, so sweeping across a busy board stays calm
     * and skips the net walk. Leaving a terminal or holding Alt acts at once.
     */
    _setHoverNet(ref) {
        const same = ref && this._netHoverRef
            ? JSON.stringify(ref) === JSON.stringify(this._netHoverRef)
            : ref === this._netHoverRef;
        if (same) return;
        this._netHoverRef = ref;
        clearTimeout(this._netHoverTimer);
        this._netHoverTimer = null;
        if (!ref || this._altHeld) {
            this._refreshNetFocus();
            return;
        }
        this._netHoverTimer = setTimeout(() => {
            this._netHoverTimer = null;
            this._refreshNetFocus();
        }, NET_HOVER_DELAY_MS);
        // Moving along the lit net keeps it lit; anything else clears straight away.
        if (this._netFocus?.mode === 'highlight' && !this._netFocusContains(ref)) this._refreshNetFocus();
    }

    _netFocusContains(ref) {
        const net = this._netFocus;
        if (ref.type === 'component-pin') {
            return net.terminals.some(item => item.componentId === ref.componentId && item.pinId === ref.pinId);
        }
        if (ref.type === 'surface-hole') {
            return net.holes.some(item => item.surfaceId === ref.surfaceId && item.holeId === ref.holeId);
        }
        return false;
    }

    _syncNetFocusBusy() {
        if (this._isNetFocusBusy() !== this._netFocusBusy) this._refreshNetFocus();
    }

    _setSpaceHeld(held) {
        if (held === Boolean(this._spaceHeld) || !this.stage) return;
        this._spaceHeld = held;
        // While Space is down every press lands on the stage, so a drag that
        // starts on a part pans instead of moving the part.
        if (!this._panning || this._panning.pending) this._setHitTesting(!held);
        this.stage.container().style.cursor = held ? (this._panning ? 'grabbing' : 'grab') : '';
    }

    _onPinchTouch(event) {
        const rect = this.stage.container().getBoundingClientRect();
        const points = [...event.touches].slice(0, 2).map(touch => ({ x: touch.clientX - rect.left, y: touch.clientY - rect.top }));
        if (event.type === 'touchstart' && points.length === 2) {
            event.preventDefault();
            // A second finger turns whatever the first one started into a pinch.
            this.stage.find(node => node.isDragging?.()).forEach(node => node.stopDrag());
            this._panning = null;
            this._marquee = null;
            this._pinch = { camera: { ...this.camera }, from: points };
            this._setHitTesting(false);
            this._renderInteractionLayer();
            return;
        }
        if (!this._pinch) return;
        if (event.type === 'touchmove' && points.length === 2) {
            event.preventDefault();
            Object.assign(this.camera, pinchCamera(this._pinch.camera, this._pinch.from, points, CAMERA));
            this._scheduleCamera();
            return;
        }
        if (points.length < 2) {
            this._pinch = null;
            this._suppressStageClick = true;
            this._setHitTesting(true);
        }
    }

    _setAltHeld(held) {
        if (held === this._altHeld) return;
        this._altHeld = held;
        if (this._netHoverRef) {
            clearTimeout(this._netHoverTimer);
            this._netHoverTimer = null;
            this._refreshNetFocus();
        }
    }

    /**
     * Hover lightly highlights a net and dims nothing. Holding Alt over a
     * terminal, or selecting one wire, isolates its net so a beginner can trace
     * one connection in a busy circuit. Drags and placement show neither.
     */
    _refreshNetFocus() {
        // A thumbnail marks one wire; fading everything else would hide the circuit.
        if (this.preview) return;
        const busy = this._isNetFocusBusy();
        this._netFocusBusy = busy;
        const selectedWire = this._selectedWireIds.size === 1 && this._selectedComponentIds.size === 0
            ? this.store.project.wires.find(wire => wire.id === this._selectedWireId)
            : null;
        // A pending hover delay has not lit anything yet.
        const hoverRef = this._netHoverTimer ? null : this._netHoverRef;
        const focus = resolveNetFocus({ hoverRef, selectedWireRef: selectedWire?.from || null, altHeld: this._altHeld, busy });
        const key = focus ? JSON.stringify([focus.mode, focus.ref]) : null;
        if (key === this._netFocusKey && this._netFocusProject === this.store.project) return;
        this._netFocusKey = key;
        this._netFocusProject = this.store.project;
        const net = focus ? inspectNetAt(this.store.project, focus.ref) : null;
        this._netFocus = net?.connected ? { ...net, mode: focus.mode } : null;
        this._applyNetHover();
        this._renderInteractionLayer();
    }

    _applyNetHover() {
        const net = this._netFocus;
        const isolate = net?.mode === 'isolate';
        const highlight = net?.mode === 'highlight';
        const wireIds = new Set(net?.wireIds || []);
        const componentIds = new Set(net?.componentIds || []);
        const glow = highlight ? this._themeColor('--primary') : null;
        for (const node of this.wireLayer?.getChildren() || []) {
            const id = node.id?.() || '';
            const wireId = id.startsWith('wire:') ? id.slice(5) : id.startsWith('wire-selection:') ? id.slice(15) : null;
            if (wireId === null) continue;
            node.opacity(!isolate || wireIds.has(wireId) ? 1 : .16);
            if (!id.startsWith('wire:')) continue;
            const lit = highlight && wireIds.has(wireId);
            node.setAttrs(lit
                ? { strokeWidth: .92, shadowColor: glow, shadowBlur: 1.4, shadowOffsetY: 0, shadowOpacity: .95 }
                : { strokeWidth: .72, shadowColor: '#000', shadowBlur: .55, shadowOffsetY: .28, shadowOpacity: .7 });
        }
        this.wireLayer?.batchDraw();
        for (const wrapper of this.visualLayer?.children || []) {
            const member = componentIds.has(wrapper.dataset.componentId);
            wrapper.classList.toggle('net-dimmed', isolate && !member);
            wrapper.classList.toggle('net-highlight', highlight && member);
        }
    }

    _renderInteractionLayer() {
        if (!this.interactionLayer) return;
        this.interactionLayer.destroyChildren();
        const selectionColor = this._themeColor('--primary-hover');
        for (const componentId of this._selectedComponentIds) {
            const node = this.componentLayer.findOne(item => item.getAttr?.('componentId') === componentId);
            if (!node) continue;
            const bounds = node.getClientRect({ relativeTo: this.componentLayer, skipShadow: true });
            this.interactionLayer.add(new Konva.Rect({
                x: bounds.x - .8, y: bounds.y - .8, width: bounds.width + 1.6, height: bounds.height + 1.6,
                stroke: selectionColor, strokeWidth: .35 / this.camera.zoom, dash: [1.2, .7],
                cornerRadius: .6, listening: false,
            }));
        }
        if (this._marquee?.active) {
            const rect = normalizeSelectionRect(this._marquee.startWorld, this._marquee.currentWorld);
            this.interactionLayer.add(new Konva.Rect({
                x: rect.x, y: rect.y, width: rect.width, height: rect.height,
                fill: this._themeColor('--primary'), opacity: .14,
                stroke: selectionColor, strokeWidth: .42 / this.camera.zoom, dash: [1.4, .8],
                listening: false,
            }));
        }
        if (this._netFocus) {
            const netColor = this._themeColor('--primary');
            const holeOpacity = this._netFocus.mode === 'isolate' ? .42 : .3;
            for (const hole of this._netFocus.holes) {
                const surface = this.store.project.surfaces.find(item => item.id === hole.surfaceId);
                const point = surface && holeWorldPosition(surface, hole.holeId);
                if (!point) continue;
                this.interactionLayer.add(new Konva.Circle({ x: point.x, y: point.y, radius: .95, fill: netColor, opacity: holeOpacity, listening: false }));
            }
        }
        if (this._hoveredHole) {
            const surface = this.store.project.surfaces.find(item => item.id === this._hoveredHole.surfaceId);
            // The colour the Controls legend calls "Connected strip", strong enough to read on the pale board.
            const stripColor = this._themeColor('--accent-breadboards');
            for (const holeId of holesInElectricalGroup(surface, this._hoveredHole.holeId)) {
                const point = holeWorldPosition(surface, holeId);
                this.interactionLayer.add(new Konva.Circle({ x: point.x, y: point.y, radius: 1.05, fill: stripColor, opacity: .78, listening: false }));
            }
            const point = holeWorldPosition(surface, this._hoveredHole.holeId);
            this.interactionLayer.add(new Konva.Circle({ x: point.x, y: point.y, radius: 1.13, stroke: this._themeColor('--primary-hover'), strokeWidth: .34, listening: false }));
        }

        const state = this.interaction.state;
        if (state.type === 'dragging-component') {
            if (state.candidate) {
                const surface = this.store.project.surfaces.find(item => item.id === state.candidate.surfaceId);
                for (const holeId of Object.values(state.candidate.bindings)) {
                    const point = holeWorldPosition(surface, holeId);
                    this.interactionLayer.add(new Konva.Circle({
                        x: point.x, y: point.y, radius: 1.16, fill: this._themeColor('--primary'), opacity: .48,
                        stroke: this._themeColor('--text'), strokeWidth: .34, listening: false,
                    }));
                }
            }
        }

        if (state.type === 'drawing-wire') {
            const hoveredRef = this._hoveredTerminalRef || (this._hoveredHole
                ? surfaceHoleRef(this._hoveredHole.surfaceId, this._hoveredHole.holeId)
                : null);
            const hoveredPoint = hoveredRef ? resolveConnectionWorldPoint(this.store.project, hoveredRef) : null;
            const points = this.interaction.previewWire(hoveredPoint || this._lastPointerWorld, {
                targetRef: hoveredRef,
                snap: hoveredRef ? false : this.store.manualWireSnap,
                gridSize: 2.54,
            });
            if (points.length > 1) {
                this.interactionLayer.add(new Konva.Line({
                    points: points.flatMap(point => [point.x, point.y]),
                    stroke: this._themeColor('--primary-hover'), strokeWidth: .52, dash: [1.2, .8], lineJoin: 'round', listening: false,
                }));
                const target = points.at(-1);
                this.interactionLayer.add(new Konva.Circle({
                    x: target.x, y: target.y, radius: .7, fill: this._themeColor('--primary'), stroke: this._themeColor('--text'),
                    strokeWidth: .22, listening: false,
                }));
            }
        }
        this.interactionLayer.batchDraw();
    }

    _onStageMove(event) {
        // Catches Alt pressed or released while the window did not have focus.
        if (event?.evt && 'altKey' in event.evt) this._setAltHeld(Boolean(event.evt.altKey));
        const pointer = this.stage.getPointerPosition();
        if (!pointer) return;
        if (this._pinch) return;
        if (this._panning) {
            if (this._panning.pending) {
                // A touch on empty canvas stays a tap until the finger really moves.
                if (!hasMovedEnough(this._panning, pointer)) return;
                this._panning.pending = false;
                this._suppressStageClick = true;
                this._setHitTesting(false);
            }
            Object.assign(this.camera, panCamera(this._panning, this._panning, pointer));
            this._scheduleCamera();
            return;
        }
        if (this._spaceHeld) {
            this.stage.container().style.cursor = 'grab';
            return;
        }
        this._lastPointerWorld = this._pointerWorld();
        if (this._marquee) {
            this._marquee.currentWorld = { ...this._lastPointerWorld };
            this._marquee.currentScreen = { ...pointer };
            const distance = Math.hypot(pointer.x - this._marquee.startScreen.x, pointer.y - this._marquee.startScreen.y);
            if (distance >= 4) this._marquee.active = true;
            if (this._marquee.active) {
                this._applyMarqueeSelection();
                this._status = `${this._selectedItemCount()} ${this._selectedItemCount() === 1 ? 'item' : 'items'} inside selection.`;
                this.requestUpdate();
            }
            this._renderInteractionLayer();
            return;
        }
        // Over a part, only the hole itself counts, so the part can still be grabbed between holes.
        const overPart = Boolean(event?.target?.hasName?.('component-body'));
        const nextHover = pickHole(this.store.project, this._lastPointerWorld, { overPart });
        const changed = JSON.stringify(nextHover) !== JSON.stringify(this._hoveredHole);
        this._hoveredHole = nextHover;
        // The breadboard lesson asks the student to point at kinds of hole.
        if (changed && !this.preview) window.dispatchEvent(new CustomEvent('elera-hole-hover', { detail: nextHover }));
        if (changed && !this._hoveredTerminalRef) {
            this._setHoveredPinView(nextHover
                ? surfaceHoleRef(nextHover.surfaceId, nextHover.holeId)
                : null);
            this._setHoverNet(this._hoverNetFallbackRef());
        }
        if (changed || this.interaction.state.type === 'drawing-wire') this._renderInteractionLayer();
        this.stage.container().style.cursor = nextHover || this._hoveredTerminalRef ? 'crosshair' : '';
    }

    _onStageDown(event) {
        this._setHoverNet(null);
        const button = event.evt?.button;
        if (button === 1 || (this._spaceHeld && (button === undefined || button === 0))) {
            event.evt.preventDefault();
            const pointer = this.stage.getPointerPosition();
            if (!pointer) return;
            this._panning = { x: pointer.x, y: pointer.y, panX: this.camera.panX, panY: this.camera.panY };
            this._setHitTesting(false);
            this.stage.container().style.cursor = 'grabbing';
            return;
        }
        // One finger on empty canvas pans (box-select needs a mouse). It starts
        // as pending, so a tap that does not move still works as a tap.
        if (String(event.evt?.type || '').startsWith('touch') && event.target === this.stage) {
            const pointer = this.stage.getPointerPosition();
            if (!pointer || this._pinch) return;
            this._panning = { x: pointer.x, y: pointer.y, panX: this.camera.panX, panY: this.camera.panY, pending: true };
            return;
        }
        if ((button === undefined || button === 0) && event.target === this.stage &&
            !this._hoveredHole && this.interaction.state.type === 'idle') {
            const pointer = this.stage.getPointerPosition();
            if (!pointer) return;
            const additive = Boolean(event.evt?.shiftKey);
            this._marquee = {
                startWorld: this._pointerWorld(),
                currentWorld: this._pointerWorld(),
                startScreen: { ...pointer },
                currentScreen: { ...pointer },
                active: false,
                additive,
                baseComponentIds: additive ? new Set(this._selectedComponentIds) : new Set(),
                baseWireIds: additive ? new Set(this._selectedWireIds) : new Set(),
            };
        }
    }

    // Nothing under the pointer matters mid-pan, so Konva skips its hit canvases and pixel readbacks.
    _setHitTesting(enabled) {
        for (const layer of [this.lowerLayer, this.upperLayer]) {
            layer.listening(enabled);
            layer.batchDraw();
        }
    }

    _onStageUp(event) {
        if (this._panning && !this._panning.pending && !this._spaceHeld) this._setHitTesting(true);
        if (this._panning) this.stage.container().style.cursor = this._spaceHeld ? 'grab' : '';
        this._panning = null;
        if (!this._marquee) {
            this._syncNetFocusBusy();
            return;
        }
        if (this._marquee.active) {
            event.cancelBubble = true;
            this._applyMarqueeSelection();
            this._suppressStageClick = true;
            this._status = this._selectedItemCount()
                ? `${this._selectedItemCount()} ${this._selectedItemCount() === 1 ? 'item' : 'items'} selected. Drag one to move the selection; hold Shift to add more.`
                : 'Nothing was inside the selection.';
            this._marquee = null;
            this._renderComponents();
            this._refreshSelectionVisuals();
            return;
        }
        this._marquee = null;
    }

    _applyMarqueeSelection() {
        if (!this._marquee) return;
        const rect = normalizeSelectionRect(this._marquee.startWorld, this._marquee.currentWorld);
        const componentIds = new Set(this._marquee.baseComponentIds);
        const wireIds = new Set(this._marquee.baseWireIds);
        for (const component of this.store.project.components) {
            const node = this.componentLayer.findOne(item => item.getAttr?.('componentId') === component.id);
            const bounds = node?.getClientRect({ relativeTo: this.componentLayer, skipShadow: true });
            if (bounds && rectsIntersect(rect, bounds)) componentIds.add(component.id);
        }
        for (const wire of this.store.project.wires) {
            if (routeIntersectsRect(this.store.routes.get(wire.id), rect)) wireIds.add(wire.id);
        }
        this._selectedComponentIds = componentIds;
        this._selectedWireIds = wireIds;
        this._selectedComponentId = [...componentIds].at(-1) || null;
        this._selectedWireId = [...wireIds].at(-1) || null;
        this._selectedSurfaceId = null;
        this._refreshWireSelectionVisuals();
        this._syncComponentVisualSelection();
        this._refreshNetFocus();
    }

    _onStageClick(event) {
        if (!isPrimaryPointer(event)) return;
        if (this._suppressStageClick) {
            this._suppressStageClick = false;
            return;
        }
        if (event.target?.hasName?.('semantic-terminal')) return;
        this._lastPointerWorld = this._pointerWorld();
        const hole = pickHole(this.store.project, this._lastPointerWorld);
        if (hole) {
            this._activateTerminal(hole);
            return;
        }
        // While a wire is being drawn, a click anywhere that is not a pin or hole puts a bend there.
        if (this._addWireBend()) return;
        if (event.target === this.stage) {
            if (!event.evt?.shiftKey) this._clearItemSelection();
            this._selectedSurfaceId = null;
            this._status = 'Click a component pin or breadboard hole to start a wire.';
            this._renderComponents();
            this.requestUpdate();
        }
    }

    // Adds a bend to the wire being drawn, at the clicked point. False when no wire is being drawn.
    _addWireBend() {
        if (this.interaction.state.type !== 'drawing-wire') return false;
        this._lastPointerWorld = this._pointerWorld();
        this.interaction.addWireWaypoint(this._lastPointerWorld, {
            snap: this.store.manualWireSnap,
            gridSize: 2.54,
        });
        this._status = 'Bend added. Keep clicking to add bends, then click a pin to finish. Esc or right-click cancels.';
        this._renderInteractionLayer();
        this.requestUpdate();
        return true;
    }

    _cancelWireDrawing() {
        if (this.interaction.state.type !== 'drawing-wire') return false;
        this.interaction.cancel();
        this._status = 'Wire cancelled.';
        this._renderInteractionLayer();
        this.requestUpdate();
        return true;
    }

    _activateTerminal(ref) {
        this._deselectWire();
        const result = this.interaction.activateTerminal(ref);
            this._status = result === 'started'
                ? 'Click empty space to add corners, then click another pin to finish. Press Esc to cancel.'
                : result === 'completed'
                    ? 'Wire added. Drag a segment to adjust it, or use Clean to route it automatically.'
                    : result === 'blocked'
                        ? 'Every hole in that breadboard strip is already used. Pick a hole in another strip.'
                    : 'Click a pin to start another wire.';
        this.requestUpdate();
    }

    _deselectWire() {
        if (!this._selectedWireIds.size) return false;
        this._selectedWireIds.clear();
        this._selectedWireId = null;
        this._clearWireSelectionVisuals();
        this.wireLayer?.batchDraw();
        this.requestUpdate();
        return true;
    }

    _selectedNetView() {
        if (!this._selectedWireId || this._selectedWireIds.size !== 1 || this._selectedComponentIds.size) return null;
        const net = inspectWireNet(this.store.project, this._selectedWireId);
        if (!net) return null;
        const components = new Map(this.store.project.components.map(component => [component.id, component]));
        const terminals = net.terminals.map(terminal => {
            const component = components.get(terminal.componentId);
            const definition = getPhysicalComponentDefinition(terminal.definitionId) || componentLibrary[terminal.definitionId];
            return {
                ...terminal,
                componentName: definition?.name || terminal.definitionId,
                componentRef: component?.id || terminal.componentId,
            };
        }).sort((a, b) => a.componentName.localeCompare(b.componentName)
            || a.componentRef.localeCompare(b.componentRef)
            || String(a.pinId).localeCompare(String(b.pinId), undefined, { numeric: true }));
        return { label: net.label, wireCount: net.wireIds.length, terminals };
    }

    _onWheel(event) {
        event.evt.preventDefault();
        const pointer = this.stage.getPointerPosition();
        const worldBefore = screenToWorld(pointer, this.camera);
        const direction = event.evt.deltaY > 0 ? 1 / 1.12 : 1.12;
        this.camera.zoom = Math.max(CAMERA.minZoom, Math.min(CAMERA.maxZoom, this.camera.zoom * direction));
        const scale = this.camera.pixelsPerMillimetre * this.camera.zoom;
        this.camera.panX = pointer.x - worldBefore.x * scale;
        this.camera.panY = pointer.y - worldBefore.y * scale;
        this._scheduleCamera();
    }

    _zoomBy(factor) {
        const center = { x: this.stage.width() / 2, y: this.stage.height() / 2 };
        const worldBefore = screenToWorld(center, this.camera);
        this.camera.zoom = Math.max(CAMERA.minZoom, Math.min(CAMERA.maxZoom, this.camera.zoom * factor));
        const scale = this.camera.pixelsPerMillimetre * this.camera.zoom;
        this.camera.panX = center.x - worldBefore.x * scale;
        this.camera.panY = center.y - worldBefore.y * scale;
        this._applyCamera();
    }

    _resetCamera = () => {
        this.camera.zoom = 1;
        this.camera.panX = 36;
        this.camera.panY = 28;
        this._applyCamera();
    };

    _onDragOver(event) {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        if (!this._dragOver) { this._dragOver = true; this.requestUpdate(); }
    }

    _onDragLeave(event) {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        this._dragOver = false;
        this.requestUpdate();
    }

    _onDrop(event) {
        event.preventDefault();
        this._dragOver = false;
        const definitionId = event.dataTransfer.getData('text/plain');
        const rect = this.stage.container().getBoundingClientRect();
        const world = screenToWorld({ x: event.clientX - rect.left, y: event.clientY - rect.top }, this.camera);
        if (this._addBreadboardSurface(definitionId, world)) return;
        const footprint = defaultFootprintForComponent(definitionId);
        if (!footprint) {
            this._status = 'Move this item by dragging the breadboard itself.';
            this.requestUpdate();
            return;
        }
        const component = createComponentInstance({
            id: this.store.newComponentId(), definitionId, footprintId: footprint.id, x: world.x, y: world.y,
        });
        this.store.execute(addComponentCommand(component));
        // Parts that start free (resistor, header modules) still snap when dropped on a board.
        if (footprintsForComponent(definitionId).some(item => item.placementMode === 'breadboard-rigid')) {
            this.interaction.beginComponentDrag(component.id);
            this.interaction.updateComponentDrag(world);
            this.interaction.commitComponentDrag(world);
        }
        const placed = this.store.project.components.find(item => item.id === component.id);
        const mounted = placed?.placement.type === 'surface';
        this._selectComponent(component.id);
            this._status = mounted
                ? `${getPhysicalComponentDefinition(definitionId).name} snapped into ${Object.keys(placed.placement.bindings || {}).length} valid breadboard holes.`
                : `Drag ${getPhysicalComponentDefinition(definitionId).name} to move it, or place it over a breadboard to snap it in.`;
        this._renderComponentVisuals();
        this.requestUpdate();
    }

    _quickAddPhysical(definitionId) {
        if (this._addBreadboardSurface(definitionId)) return;
        // A clicked resistor lands in the breadboard like every other small part, not loose beside it.
        const footprint = (definitionId === 'resistor' && this.store.project.surfaces.length && getFootprintDefinition('axial-4')) ||
            defaultFootprintForComponent(definitionId);
        if (!footprint) {
            this._status = 'That library item cannot be placed as a movable component.';
            this.requestUpdate();
            return;
        }
        const board = this.store.project.surfaces.find(surface => getSurfaceDefinition(surface));
        const start = board
            ? { x: board.transform.x + getSurfaceDefinition(board).width + 10, y: board.transform.y + 12 }
            : { x: 35, y: 25 };
        const component = createComponentInstance({ id: this.store.newComponentId(), definitionId, footprintId: footprint.id, ...start });
        Object.assign(component.placement.position, clearFreePosition(this.store.project, component, start));
        this.store.execute(addComponentCommand(component));
        if (footprint.placementMode !== 'breadboard-rigid') {
            this._selectComponent(component.id);
                this._status = `${getPhysicalComponentDefinition(definitionId).name} added. Drag it to move, or click a pin to start wiring.`;
            this._renderComponentVisuals();
            this.requestUpdate();
            return;
        }
        // Only use strips that are still empty, so a quick-added part is never
        // connected to an earlier part through shared breadboard copper.
        const placed = this.store.project.components.find(item => item.id === component.id);
        const candidate = board ? newPartMount(this.store.project, placed, board, this.interaction.solver) : null;
        if (candidate) this.store.execute(mountComponentCommand(component.id, candidate));
        const mounted = this.store.project.components.find(item => item.id === component.id)?.placement.type === 'surface';
        this._selectComponent(component.id);
            this._status = mounted
                ? `${getPhysicalComponentDefinition(definitionId).name} snapped into the next available breadboard position.`
                : `The breadboard has no empty columns left, so ${getPhysicalComponentDefinition(definitionId).name} was placed beside it.`;
        this._renderComponentVisuals();
        this.requestUpdate();
    }

    _addBreadboardSurface(definitionId, position = null) {
        if (!['breadboard-half', 'breadboard-full'].includes(definitionId)) return false;
        // Stack quick-added boards below the existing ones instead of on top of them.
        const existing = this.store.project.surfaces.filter(surface => getSurfaceDefinition(surface));
        const lowest = existing.reduce((bottom, surface) => Math.max(bottom,
            surface.transform.y + getSurfaceDefinition(surface).height), -Infinity);
        const x = position?.x ?? (existing.length ? Math.min(...existing.map(surface => surface.transform.x)) : 22);
        const y = position?.y ?? (existing.length ? lowest + 8 : 18);
        const factory = definitionId === 'breadboard-full' ? createFullBreadboardSurface : createHalfBreadboardSurface;
        const surface = factory({ id: this.store.newSurfaceId(), x, y });
        this.store.execute(addSurfaceCommand(surface));
        this._clearItemSelection();
        this._selectedSurfaceId = surface.id;
        this._status = `${getSurfaceDefinition(surface).name} added. Drag it to move or click a hole to wire.`;
        this._renderScene();
        this.requestUpdate();
        return true;
    }

    _onKeyDown(event) {
        const target = event.composedPath?.()[0] || event.target;
        if (target?.matches?.('input, textarea, select, [contenteditable="true"]')) return;
        const modifier = event.ctrlKey || event.metaKey;
        if (modifier && event.key.toLowerCase() === 'z') {
            event.preventDefault();
            event.shiftKey ? this.store.redo() : this.store.undo();
        } else if (modifier && event.key.toLowerCase() === 'y') {
            event.preventDefault();
            this.store.redo();
        } else if (event.code === 'Space' && !modifier && spaceCanPan(target)) {
            // Hold Space and drag to pan, for a mouse or trackpad without a middle button.
            event.preventDefault();
            this._setSpaceHeld(true);
        } else if (event.key === 'Alt') {
            event.preventDefault();
            this._setAltHeld(true);
        } else if (event.key === 'Escape') {
            this.interaction.cancel();
            this._status = 'Interaction cancelled.';
            this.requestUpdate();
        } else if (event.key.toLowerCase() === 'r' && this._selectedComponentIds.size === 1 && this._selectedWireIds.size === 0) {
            const component = this.store.project.components.find(item => item.id === this._selectedComponentId);
            event.preventDefault();
            const delta = event.shiftKey ? -90 : 90;
            let rotated = false;
            if (component?.placement?.type === 'free') {
                rotated = this.store.execute(rotateFreeComponentCommand(component.id, delta));
            } else if (component?.placement?.type === 'surface' && component.definitionId === 'resistor') {
                // R turns the resistor and keeps how it sits. Standing it up or
                // laying it flat is an explicit choice in the property panel.
                const desired = ((Number(component.placement.rotation || 0) + delta) % 360 + 360) % 360;
                const candidate = planResistorMounting(this.store.project, component, this.interaction.solver,
                    { rotation: desired, turn: true });
                rotated = Boolean(candidate) && this.store.execute(mountComponentCommand(component.id, candidate));
            } else if (component?.placement?.type === 'surface') {
                const footprint = getFootprintDefinition(component.footprintId);
                const desired = ((Number(component.placement.rotation || 0) + delta) % 360 + 360) % 360;
                const variants = [footprint];
                const surface = this.store.project.surfaces.find(item => item.id === component.placement.surfaceId);
                const anchorHoleId = component.placement.bindings?.[footprint?.anchorPinId];
                const anchorWorld = surface && anchorHoleId ? holeWorldPosition(surface, anchorHoleId) : null;
                for (const variant of variants) {
                    const ordered = [...(variant?.validRotations || [])].sort((a, b) => {
                        const distance = value => Math.min(Math.abs(value - desired), 360 - Math.abs(value - desired));
                        return distance(a) - distance(b) || a - b;
                    });
                    for (const preferredRotation of ordered) {
                        const candidate = anchorWorld ? this.interaction.solver.solve({
                            project: this.store.project,
                            component,
                            pointerWorld: anchorWorld,
                            surfaceId: surface.id,
                            preferredRotation,
                            preferredFootprintId: variant.id,
                        }) : null;
                        if (!candidate || (candidate.rotation === component.placement.rotation &&
                            candidate.footprintId === component.footprintId) ||
                            !this.interaction.solver.validateCandidate(this.store.project, component, candidate)) continue;
                        rotated = this.store.execute(mountComponentCommand(component.id, candidate));
                        break;
                    }
                    if (rotated) break;
                }
            }
            this._status = rotated
                ? `${getPhysicalComponentDefinition(component.definitionId)?.name || component.definitionId} rotated ${event.shiftKey ? 'counter-clockwise' : 'clockwise'}.`
                : 'No legal rotated placement is available here.';
            this.requestUpdate();
        } else if ((event.key === 'Delete' || event.key === 'Backspace') && (this._selectedItemCount() || this._selectedSurfaceId)) {
            event.preventDefault();
            this._deleteSelected();
        }
    }

    _deleteSelected = () => {
        if (this._selectedItemCount()) {
            const count = this._selectedItemCount();
            this.store.execute(deleteSelectionCommand({
                componentIds: [...this._selectedComponentIds],
                wireIds: [...this._selectedWireIds],
            }));
            this._clearItemSelection();
            this.interaction.cancel();
            this._status = `${count} selected ${count === 1 ? 'item' : 'items'} deleted. Connected wires were removed too.`;
            this.requestUpdate();
            return;
        }
        if (this._selectedSurfaceId) {
            const surfaceId = this._selectedSurfaceId;
            this.store.execute(deleteSurfaceCommand(surfaceId));
            this._selectedSurfaceId = null;
            this._status = 'Breadboard removed. Mounted components were detached into free space; board-hole wires were removed.';
            this.requestUpdate();
            return;
        }
    };
}

customElements.define('circuit-canvas', CircuitCanvas);
