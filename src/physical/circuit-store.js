import { createHalfBreadboardSurface } from './breadboard.js';
import { routingFootprintsForProject } from './footprints.js';
import { createPhysicalProject, normalizePersistedProject, pruneOrphanReferences, resolveConnectionWorldPoint } from './model.js';
import { pinExitDirection, routeAllWires, routeWire } from './routing.js';
import { createRoutingWorkerClient } from './routing-worker-client.js';
import { moveWireRouteEndpoints } from './wire-edit.js';
import { setWireColorCommand } from './commands.js';
import { loadEditorPreferences, saveEditorPreferences } from '../core/editor-preferences.js';

const STORAGE_KEY = 'elera_physical_project_v5_empty_workspace';

function emptyProject() {
    return createPhysicalProject({
        surfaces: [createHalfBreadboardSurface()],
        components: [],
        wires: [],
        properties: { title: 'Physical breadboard workspace' },
    });
}

function defaultProject() {
    const surface = createHalfBreadboardSurface();
    return createPhysicalProject({
        surfaces: [surface],
        components: [
            {
                id: 'part-1', definitionId: 'test-ic', footprintId: 'dip8-300mil', properties: { demo: true },
                placement: {
                    type: 'surface', surfaceId: surface.id, rotation: 0,
                    bindings: { '1': 'E12', '2': 'E13', '3': 'E14', '4': 'E15', '8': 'F12', '7': 'F13', '6': 'F14', '5': 'F15' },
                },
            },
            {
                id: 'part-2', definitionId: 'led', footprintId: 'led-2.54', properties: { demo: true },
                placement: { type: 'surface', surfaceId: surface.id, rotation: 0, bindings: { C: 'C14', A: 'C15' } },
            },
        ],
        wires: [{
            id: 'wire-1',
            from: { type: 'component-pin', componentId: 'part-1', pinId: '1' },
            to: { type: 'component-pin', componentId: 'part-2', pinId: 'A' },
            route: { mode: 'auto', waypoints: [] },
            color: '#22d3ee',
        }],
        properties: { title: 'Physical breadboard workspace', sample: 'generic-dip-package-vertical-slice' },
    });
}

export class PhysicalCircuitStore extends EventTarget {
    constructor({ load = true, routingWorker = undefined } = {}) {
        super();
        // Ortho or Free is the student's choice, so it outlives a reload.
        this.manualWireMode = load ? loadEditorPreferences().manualWireMode : 'orthogonal';
        this.manualWireSnap = true;
        this.project = load ? this.#load() : defaultProject();
        this.routes = this.#routeAll();
        this.routingWorker = routingWorker === undefined ? createRoutingWorkerClient() : routingWorker;
        this.routingInProgress = false;
        this.routingRevision = 0;
        this.routingPromise = Promise.resolve(this.routes);
        this.history = [structuredClone(this.project)];
        this.historyIndex = 0;
        this.nextComponentId = this.#nextSuffix('part');
        this.nextWireId = this.#nextSuffix('wire');
        this.nextSurfaceId = this.#nextSuffix('breadboard');
    }

    // Automatic wires take the shape the Ortho/Free switch asks for.
    #routeAll() {
        return routeAllWires(this.project, { wireMode: this.manualWireMode });
    }

    #nextSuffix(prefix) {
        const ids = [
            ...(this.project.surfaces || []).map(item => item.id),
            ...(this.project.components || []).map(item => item.id),
            ...(this.project.wires || []).map(item => item.id),
        ];
        return Math.max(0, ...ids.map(id => Number(new RegExp(`^${prefix}-(\\d+)$`).exec(id)?.[1] || 0))) + 1;
    }

    #load() {
        if (typeof localStorage === 'undefined') return defaultProject();
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            return raw ? normalizePersistedProject(JSON.parse(raw)) : emptyProject();
        } catch (error) {
            console.warn('[Elera] Physical project could not be loaded; using a new semantic project.', error);
            return emptyProject();
        }
    }

    #changed({ persist = true, rerouteWireIds = null } = {}) {
        if (rerouteWireIds && this.routingWorker && this.routingInProgress) {
            if (persist) this.save();
            this.dispatchEvent(new CustomEvent('change', {
                detail: { project: this.project, routingPending: true },
            }));
            this.#queueWorkerRouting();
            return;
        }
        if (rerouteWireIds) {
            const affected = new Set(rerouteWireIds);
            const nextRoutes = new Map();
            for (const wire of this.project.wires) {
                if (!affected.has(wire.id) && this.routes.has(wire.id)) nextRoutes.set(wire.id, this.routes.get(wire.id));
            }
            const wiresById = new Map(this.project.wires.map(wire => [wire.id, wire]));
            const usedRoutes = [...nextRoutes].map(([wireId, points]) => ({ points, wire: wiresById.get(wireId) }));
            for (const wire of this.project.wires) {
                if (!affected.has(wire.id) && nextRoutes.has(wire.id)) continue;
                const points = routeWire(this.project, wire, { existingRoutes: usedRoutes, wireMode: this.manualWireMode });
                if (!points) continue;
                nextRoutes.set(wire.id, points);
                usedRoutes.push({ points, wire });
            }
            this.routes = nextRoutes;
            this.routingRevision++;
            this.routingInProgress = false;
            this.routingPromise = Promise.resolve(this.routes);
        } else if (this.routingWorker) {
            if (persist) this.save();
            this.dispatchEvent(new CustomEvent('change', {
                detail: { project: this.project, routingPending: true },
            }));
            this.#queueWorkerRouting();
            return;
        } else {
            this.routes = this.#routeAll();
        }
        if (persist) this.save();
        this.dispatchEvent(new CustomEvent('change', { detail: { project: this.project } }));
    }

    #queueWorkerRouting() {
        const revision = ++this.routingRevision;
        const project = structuredClone(this.project);
        const footprints = structuredClone(routingFootprintsForProject(this.project));
        this.routingInProgress = true;
        this.dispatchEvent(new CustomEvent('routing-change', { detail: { active: true, revision } }));
        this.routingPromise = this.routingWorker.route(project, footprints, this.manualWireMode)
            .then(routes => {
                if (revision !== this.routingRevision) return this.routes;
                this.routes = routes;
                this.dispatchEvent(new CustomEvent('change', {
                    detail: { project: this.project, routesOnly: true },
                }));
                return this.routes;
            })
            .catch(error => {
                if (revision !== this.routingRevision) return this.routes;
                console.warn('[Elera] Worker routing failed; retrying on the main thread.', error);
                this.routes = this.#routeAll();
                this.dispatchEvent(new CustomEvent('change', {
                    detail: { project: this.project, routesOnly: true },
                }));
                return this.routes;
            })
            .finally(() => {
                if (revision !== this.routingRevision) return;
                this.routingInProgress = false;
                this.dispatchEvent(new CustomEvent('routing-change', { detail: { active: false, revision } }));
            });
        return this.routingPromise;
    }

    execute(command) {
        const next = structuredClone(this.project);
        command.apply(next);
        // No command may leave a wire attached to a part or breadboard that is gone.
        pruneOrphanReferences(next);
        let rerouteWireIds = command.wireIds ? new Set(command.wireIds) : null;
        if (command.type === 'move-selection' && command.componentIds) {
            rerouteWireIds ||= new Set();
            const movedIds = new Set(command.componentIds);
            for (const wire of next.wires) {
                if ([wire.from, wire.to].some(ref => ref?.type === 'component-pin' && movedIds.has(ref.componentId))) {
                    rerouteWireIds.add(wire.id);
                }
            }
        }
        if (['move-component', 'mount-component', 'rotate-component'].includes(command.type) && command.componentId) {
            rerouteWireIds = new Set(next.wires.filter(wire => [wire.from, wire.to].some(ref =>
                ref?.type === 'component-pin' && ref.componentId === command.componentId)).map(wire => wire.id));
        }
        if (command.type === 'move-surface' && command.surfaceId) {
            const mountedIds = new Set(next.components.filter(component =>
                component.placement?.type === 'surface' && component.placement.surfaceId === command.surfaceId).map(component => component.id));
            rerouteWireIds = new Set(next.wires.filter(wire => [wire.from, wire.to].some(ref =>
                (ref?.type === 'surface-hole' && ref.surfaceId === command.surfaceId) ||
                (ref?.type === 'component-pin' && mountedIds.has(ref.componentId)))).map(wire => wire.id));
        }
        if (rerouteWireIds && ['move-component', 'mount-component', 'move-surface'].includes(command.type)) {
            for (const wire of next.wires.filter(item => rerouteWireIds.has(item.id))) {
                const previous = this.routes.get(wire.id);
                if (!previous?.length) continue;
                // A straight wire simply follows its part.
                if (this.manualWireMode === 'freestyle' && wire.route?.mode !== 'manual') continue;
                const nextFrom = resolveConnectionWorldPoint(next, wire.from);
                const nextTo = resolveConnectionWorldPoint(next, wire.to);
                const fromMoved = nextFrom && Math.hypot(previous[0].x - nextFrom.x, previous[0].y - nextFrom.y) > 1e-6;
                const toMoved = nextTo && Math.hypot(previous.at(-1).x - nextTo.x, previous.at(-1).y - nextTo.y) > 1e-6;
                const preserved = moveWireRouteEndpoints(previous, {
                    from: fromMoved ? nextFrom : null,
                    to: toMoved ? nextTo : null,
                    fromDirection: fromMoved ? pinExitDirection(next, wire.from) : null,
                    toDirection: toMoved ? pinExitDirection(next, wire.to) : null,
                });
                wire.route = { mode: 'manual', waypoints: preserved.slice(1, -1), preservedFromMove: true };
            }
        }
        this.project = next;
        this.history = this.history.slice(0, this.historyIndex + 1);
        this.history.push(structuredClone(next));
        if (this.history.length > 80) this.history.shift();
        this.historyIndex = this.history.length - 1;
        // Listeners (the activity log) see the new project before the change event.
        this.dispatchEvent(new CustomEvent('command', { detail: { type: command.type } }));
        this.#changed({ rerouteWireIds });
        return true;
    }

    transaction(type, mutate) {
        return this.execute({ type, apply: mutate });
    }

    undo() {
        if (this.historyIndex <= 0) return false;
        this.project = structuredClone(this.history[--this.historyIndex]);
        this.#changed();
        return true;
    }

    redo() {
        if (this.historyIndex >= this.history.length - 1) return false;
        this.project = structuredClone(this.history[++this.historyIndex]);
        this.#changed();
        return true;
    }

    save() {
        if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(this.project));
    }

    // The Arduino sketch travels with the project but sits outside undo history,
    // so undoing a wire never rewinds the code. Pass null to remove it.
    setSketch(code) {
        for (const project of [this.project, ...this.history]) {
            project.properties ||= {};
            if (code == null) delete project.properties.sketch;
            else project.properties.sketch = code;
        }
        this.save();
        // The code panel listens, so code written elsewhere (the AI, an Undo) shows in the editor.
        this.dispatchEvent(new CustomEvent('sketch-change', { detail: { sketch: code } }));
    }

    exportProject() {
        return JSON.stringify(this.project, null, 2);
    }

    importProject(value) {
        const parsed = typeof value === 'string' ? JSON.parse(value) : value;
        this.project = normalizePersistedProject(parsed);
        this.history = [structuredClone(this.project)];
        this.historyIndex = 0;
        this.nextComponentId = this.#nextSuffix('part');
        this.nextWireId = this.#nextSuffix('wire');
        this.nextSurfaceId = this.#nextSuffix('breadboard');
        this.#changed();
    }

    clear() {
        this.project = emptyProject();
        this.history = [structuredClone(this.project)];
        this.historyIndex = 0;
        this.nextComponentId = 1;
        this.nextWireId = 1;
        this.nextSurfaceId = this.#nextSuffix('breadboard');
        this.#changed();
    }

    newComponentId() {
        return `part-${this.nextComponentId++}`;
    }

    newWireId() {
        return `wire-${this.nextWireId++}`;
    }

    newSurfaceId() {
        return `breadboard-${this.nextSurfaceId++}`;
    }

    recomputeRoutes() {
        if (this.routingWorker) return this.#queueWorkerRouting();
        this.routes = this.#routeAll();
        this.dispatchEvent(new CustomEvent('change', { detail: { project: this.project, routesOnly: true } }));
        return this.routes;
    }

    whenRoutesSettled() {
        return this.routingPromise;
    }

    setManualRoute(wireId, waypoints) {
        this.execute({
            type: 'edit-wire-route', wireIds: [wireId],
            apply(project) {
                const wire = project.wires.find(item => item.id === wireId);
                if (!wire) throw new Error(`Unknown wire ${wireId}.`);
                wire.route = { mode: 'manual', waypoints: structuredClone(waypoints) };
            },
        });
    }

    setWireColor(wireIds, color) {
        const ids = [].concat(wireIds).filter(id => this.project.wires.some(wire => wire.id === id && wire.color !== color));
        if (!ids.length) return false;
        return this.execute(setWireColorCommand(ids, color));
    }

    toggleManualWireMode() {
        this.manualWireMode = this.manualWireMode === 'orthogonal' ? 'freestyle' : 'orthogonal';
        saveEditorPreferences({ ...loadEditorPreferences(), manualWireMode: this.manualWireMode });
        if (this.project.wires.some(wire => wire.route?.mode !== 'manual')) this.recomputeRoutes();
        this.dispatchEvent(new CustomEvent('settings-change'));
        return this.manualWireMode;
    }

    toggleManualWireSnap() {
        this.manualWireSnap = !this.manualWireSnap;
        this.dispatchEvent(new CustomEvent('settings-change'));
        return this.manualWireSnap;
    }
}

export const physicalCircuitStore = new PhysicalCircuitStore();
export { STORAGE_KEY as PHYSICAL_PROJECT_STORAGE_KEY };
