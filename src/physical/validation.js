import { getComponentDef, powerSourceVoltage } from '../component-library.js';
import { componentPinRef, connectionRefKey, resolveConnectionWorldPoint } from './model.js';
import { BreadboardSnapSolver, buildBreadboardHoleStates, HOLE_OCCUPANCY } from './placement.js';
import { getFootprintDefinition } from './footprints.js';
import { ConnectivityResolver } from './connectivity.js';
import { validateElectrical } from './electrical-validation.js';
import { isControllerPin } from './wire-plan.js';

export const PHYSICAL_SEVERITY = Object.freeze({ ERROR: 'error', WARNING: 'warning', INFO: 'info' });

function issue(id, severity, message, componentId = null, icon = null, extra = {}) {
    return { id, severity, message, instanceId: componentId, icon, ...extra };
}

function partName(project, componentId) {
    const component = (project.components || []).find(item => item.id === componentId);
    if (!component) return null;
    return getComponentDef(component.definitionId)?.name || component.definitionId;
}

/** Plain-language name for one end of a wire, e.g. "Arduino Nano pin 5V". */
export function describeConnectionRef(project, ref) {
    if (ref?.type === 'component-pin') {
        const name = partName(project, ref.componentId);
        return name ? `${name} pin ${ref.pinId}` : `pin ${ref.pinId} of a deleted part`;
    }
    if (ref?.type === 'surface-hole') {
        const surface = (project.surfaces || []).find(item => item.id === ref.surfaceId);
        return surface ? `breadboard hole ${ref.holeId}` : `hole ${ref.holeId} of a deleted breadboard`;
    }
    return 'an unknown point';
}

function wireOwner(project, wire) {
    for (const ref of [wire.from, wire.to]) {
        if (ref?.type === 'component-pin' && partName(project, ref.componentId)) return ref.componentId;
    }
    return null;
}

export function validatePhysicalProject(project) {
    const all = [];
    const solver = new BreadboardSnapSolver();
    const holeStates = buildBreadboardHoleStates(project, { includeMountedPinWireEndpoints: true });
    const connectivity = new ConnectivityResolver(project);

    for (const component of project.components || []) {
        const footprint = getFootprintDefinition(component.footprintId);
        if (!footprint) {
            all.push(issue(`missing-footprint:${component.id}`, PHYSICAL_SEVERITY.ERROR,
                `${component.definitionId} has no physical footprint.`, component.id, 'circleXmark'));
            continue;
        }
        if (component.placement?.type !== 'surface') continue;
        const candidate = {
            valid: true,
            surfaceId: component.placement.surfaceId,
            rotation: component.placement.rotation,
            bindings: component.placement.bindings,
        };
        if (!solver.validateCandidate(project, component, candidate)) {
            all.push(issue(`invalid-placement:${component.id}`, PHYSICAL_SEVERITY.ERROR,
                `${getComponentDef(component.definitionId)?.name || component.definitionId} is not aligned to a complete legal footprint.`,
                component.id, 'triangleExclamation'));
        }
    }

    for (const state of holeStates.values()) {
        if (state.occupants.length < 2) continue;
        const pins = state.occupants.filter(item => item.type === HOLE_OCCUPANCY.COMPONENT_PIN);
        const endpoints = state.occupants.filter(item => item.type === HOLE_OCCUPANCY.WIRE_ENDPOINT);
        const hole = `Breadboard hole ${state.holeId}`;
        let message = `${hole} has two things plugged into it. Move one to a free hole.`;
        if (pins.length > 1) message = `${hole} has legs from two parts in it. Move one part so each leg has its own hole.`;
        else if (pins.length && endpoints.length) message = `${hole} has both a part leg and a wire in it. Move the wire to another hole in the same row.`;
        else if (endpoints.length > 1) message = `${hole} has two wires in it. Move one wire to another hole in the same row.`;
        all.push(issue(`occupied:${state.key}`, PHYSICAL_SEVERITY.ERROR, message,
            pins[0]?.componentId || null, 'circleXmark'));
    }

    for (const wire of project.wires || []) {
        const from = resolveConnectionWorldPoint(project, wire.from);
        const to = resolveConnectionWorldPoint(project, wire.to);
        const owner = wireOwner(project, wire);
        if (!from || !to) {
            const [good, bad] = from ? [wire.from, wire.to] : [wire.to, wire.from];
            const message = from || to
                ? `The wire from ${describeConnectionRef(project, good)} is not connected to anything at the other end (${describeConnectionRef(project, bad)}). Delete it or reconnect it.`
                : `A wire is not connected at either end. Delete it.`;
            all.push(issue(`broken-wire:${wire.id}`, PHYSICAL_SEVERITY.ERROR, message, owner, 'circleXmark', { wireId: wire.id }));
        } else if (wire.from?.type === wire.to?.type && JSON.stringify(wire.from) === JSON.stringify(wire.to)) {
            all.push(issue(`loop-wire:${wire.id}`, PHYSICAL_SEVERITY.WARNING,
                `A wire at ${describeConnectionRef(project, wire.from)} loops back to the same spot. Delete it.`,
                owner, 'triangleExclamation', { wireId: wire.id }));
        }
    }

    // Validate socket identity without relying on coordinates or visual overlap.
    for (const wire of project.wires || []) for (const ref of [wire.from, wire.to]) {
        if (ref?.type !== 'surface-hole') continue;
        const state = holeStates.get(`${ref.surfaceId}:${ref.holeId}`);
        if (!state) all.push(issue(`invalid-wire-hole:${wire.id}:${ref.surfaceId}:${ref.holeId}`,
            PHYSICAL_SEVERITY.ERROR, `A wire from ${describeConnectionRef(project, ref === wire.from ? wire.to : wire.from)} ends outside the breadboard holes. Drag its end onto a hole.`,
            wireOwner(project, wire), 'circleXmark', { wireId: wire.id }));
    }

    const intent = Array.isArray(project.properties?.netlistIntent) ? project.properties.netlistIntent : [];
    // Pins an incomplete-net error already names, so the same pin is not reported twice.
    const coveredPins = new Set();
    if (intent.length) {
        const intentGraph = new Map();
        const refByKey = new Map();
        const add = ref => {
            const key = connectionRefKey(ref);
            if (!intentGraph.has(key)) intentGraph.set(key, new Set([key]));
            if (!refByKey.has(key)) refByKey.set(key, ref);
            return key;
        };
        const merge = (a, b) => {
            const left = intentGraph.get(a), right = intentGraph.get(b);
            if (left === right) return;
            const joined = new Set([...left, ...right]);
            for (const key of joined) intentGraph.set(key, joined);
        };
        for (const edge of intent) merge(add(edge.from), add(edge.to));
        const uniqueNets = [...new Set(intentGraph.values())];
        const netIdByRef = new Map();
        uniqueNets.forEach((refs, index) => refs.forEach(ref => netIdByRef.set(ref, `intent-${index + 1}`)));

        for (const refs of uniqueNets) {
            const members = [...refs].map(key => refByKey.get(key));
            if (members.length < 2) continue;
            // Measure from the Arduino pin when there is one, and name the part
            // pins that lost their wire, not the first pin the plan happens to list.
            const anchor = members.find(ref => isControllerPin(project, ref)) || members[0];
            const lost = members.filter(ref => ref !== anchor && !connectivity.areConnected(anchor, ref));
            if (!lost.length) continue;
            const partPins = lost.filter(ref => !isControllerPin(project, ref));
            const named = partPins.length ? partPins : lost;
            const names = named.slice(0, 2).map(ref => describeConnectionRef(project, ref));
            if (named.length > 2) names.push(`${named.length - 2} more`);
            const one = named.length === 1;
            for (const ref of named) if (ref.type === 'component-pin') coveredPins.add(`${ref.componentId}:${ref.pinId}`);
            const owner = named.find(ref => ref.type === 'component-pin') || (anchor.type === 'component-pin' ? anchor : null);
            all.push(issue(`incomplete-net:${[...refs].sort()[0]}`, PHYSICAL_SEVERITY.ERROR,
                `${names.join(' and ')} ${one ? 'is' : 'are'} no longer connected to ${describeConnectionRef(project, anchor)}. Run Auto Wire or reconnect ${one ? 'it' : 'them'}.`,
                owner?.componentId || null, 'circleXmark', owner && owner !== anchor ? { pinName: owner.pinId } : {}));
        }

        const groupNets = new Map();
        for (const component of project.components || []) {
            if (component.placement?.type !== 'surface') continue;
            for (const [pinId, holeId] of Object.entries(component.placement.bindings || {})) {
                const netId = netIdByRef.get(connectionRefKey(componentPinRef(component.id, pinId)));
                const state = holeStates.get(`${component.placement.surfaceId}:${holeId}`);
                if (!netId || !state) continue;
                const groupKey = `${state.surfaceId}:${state.electricalGroup}`;
                if (!groupNets.has(groupKey)) groupNets.set(groupKey, new Set());
                groupNets.get(groupKey).add(netId);
            }
        }
        for (const [groupKey, nets] of groupNets) if (nets.size > 1) {
            all.push(issue(`breadboard-net-conflict:${groupKey}`, PHYSICAL_SEVERITY.ERROR,
                'Incompatible circuit nets share one internally connected breadboard group.', null, 'circleXmark'));
        }
    }

    for (const wire of project.wires || []) {
        if (!wire.properties?.generated) continue;
        const without = { ...project, wires: project.wires.filter(item => item.id !== wire.id) };
        if (new ConnectivityResolver(without).areConnected(wire.from, wire.to)) {
            all.push(issue(`redundant-wire:${wire.id}`, PHYSICAL_SEVERITY.WARNING,
                `The wire from ${describeConnectionRef(project, wire.from)} to ${describeConnectionRef(project, wire.to)} is not needed: they are already connected through the breadboard.`,
                wireOwner(project, wire), 'triangleExclamation', { wireId: wire.id }));
        }
    }

    all.push(...validateElectrical(project, connectivity).filter(item => {
        const pin = /^(?:floating-pin|missing-vcc|missing-gnd):(.+)$/.exec(item.id)?.[1];
        return !pin || !coveredPins.has(pin);
    }));

    const hasController = project.components.some(component => getComponentDef(component.definitionId)?.autoWirePins);
    const needsController = project.components.some(component => getComponentDef(component.definitionId)?.autoWire);
    // A battery-powered circuit (an amplifier, a torch) is complete without a board.
    const hasPowerSource = project.components.some(component => powerSourceVoltage(getComponentDef(component.definitionId)) !== null);
    if (needsController && !hasController && !hasPowerSource) {
        all.push(issue('no-controller', PHYSICAL_SEVERITY.WARNING,
            'Add an Arduino or supported controller to power and auto-wire this circuit.', null, 'triangleExclamation'));
    }
    if (!(project.components || []).length) {
        all.push(issue('empty-project', PHYSICAL_SEVERITY.INFO, 'Add a component to begin building.', null, 'circleInfo'));
    }

    return {
        errors: all.filter(item => item.severity === PHYSICAL_SEVERITY.ERROR),
        warnings: all.filter(item => item.severity === PHYSICAL_SEVERITY.WARNING),
        info: all.filter(item => item.severity === PHYSICAL_SEVERITY.INFO),
        all,
    };
}
