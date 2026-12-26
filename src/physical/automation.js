import { getComponentDef, PIN } from '../component-library.js';
import { planAutoWire } from '../core/auto-wire-planner.js';
import { loadEditorPreferences } from '../core/editor-preferences.js';
import { applyTransform, normalizeDegrees, rotatePoint } from './geometry.js';
import { createComponentInstance, componentPinRef, componentWorldTransform, resolveConnectionWorldPoint } from './model.js';
import { defaultFootprintForComponent, footprintsForComponent, getFootprintDefinition, projectFootprintPoint } from './footprints.js';
import { getSurfaceDefinition, holeWorldPosition } from './breadboard.js';
import { BreadboardSnapSolver } from './placement.js';
import { layoutDirectClusterV2 } from './direct-layout-v2.js';
import {
    componentRoutingObstacles, pinExitDirection, routeAllWires, ROUTING_COMPONENT_MARGIN, ROUTING_WIRE_SEPARATION,
} from './routing.js';
import { realizeAutoWireConnections } from './breadboard-auto-wire.js';
import { approachX, arrangeBreadboardParts, boardAlignment, circuitSignature, componentPinNets } from './breadboard-layout.js';
import { readExistingWiring } from './existing-wiring.js';
import { validatePhysicalProject } from './validation.js';
import { SIGNAL_WIRE_COLORS } from './wire-colors.js';

const SIGNAL_COLORS = SIGNAL_WIRE_COLORS;
const COMPONENT_GAP = 12;
const ROW_GAP = 24;
const CLUSTER_GAP = 42;
const BOARD_GAP = 26;
const HELPER_OWNER_GAP = 6;

function stableCompare(a, b) {
    return String(a).localeCompare(String(b), undefined, { numeric: true });
}

function componentConnections(project) {
    const intent = Array.isArray(project.properties?.netlistIntent) ? project.properties.netlistIntent : [];
    const source = [
        ...intent,
        ...project.wires.filter(wire => !wire.properties?.generated &&
            wire.from?.type === 'component-pin' && wire.to?.type === 'component-pin'),
    ];
    const seen = new Set();
    return source
        .filter(wire => wire.from?.type === 'component-pin' && wire.to?.type === 'component-pin')
        .filter(wire => {
            const key = `${wire.from.componentId}:${wire.from.pinId}>${wire.to.componentId}:${wire.to.pinId}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        })
        .map(wire => ({
            id: wire.id,
            from: componentPinRef(wire.from.componentId, wire.from.pinId),
            to: componentPinRef(wire.to.componentId, wire.to.pinId),
            generated: Boolean(wire.generated || wire.properties?.generated),
        }));
}

function plannerComponents(project, wiring, requestedPins = null) {
    return project.components.map(component => {
        const transform = componentWorldTransform(project, component);
        const asked = requestedPins?.get(component.id);
        return {
            ...wiring.get(component.id),
            ...(asked ? { requestedPins: asked } : {}),
            id: component.id,
            componentId: component.definitionId,
            controllerId: (asked && Object.values(asked)[0]?.controllerId) ||
                component.properties?.controllerId || component.properties?.provenance?.controllerId,
            x: transform.x,
            y: transform.y,
            rotation: component.placement?.rotation || 0,
            provenance: component.properties?.provenance,
            properties: { ...(component.properties || {}) },
        };
    });
}

function pinPositionFor(project, componentId, pinId) {
    const component = project.components.find(item => item.id === componentId);
    const footprint = getFootprintDefinition(component?.footprintId);
    const pin = footprint?.pins.find(item => item.pinId === pinId);
    return component && pin
        ? applyTransform(projectFootprintPoint(footprint, pin), componentWorldTransform(project, component))
        : null;
}

function colorForConnection(connection, index) {
    const ends = [connection.from.pinId, connection.to.pinId].map(value => String(value).toUpperCase());
    if (ends.some(pin => pin.includes('GND') || pin === 'VSS')) return '#111111';
    if (ends.some(pin => /^(?:5V|VCC|VDD|VIN|3V3|3\.3V)/.test(pin))) return '#ef4444';
    return SIGNAL_COLORS[index % SIGNAL_COLORS.length];
}

function buildAutoWirePlan(project, componentIds = null, preferences = loadEditorPreferences(), requestedPins = null) {
    const eligible = project.components.filter(component => {
        const definition = getComponentDef(component.definitionId);
        return (!componentIds || componentIds.includes(component.id)) && definition?.autoWire && !definition.isBoard;
    });
    const existing = readExistingWiring(project);
    const result = planAutoWire({
        components: plannerComponents(project, existing.wiring, requestedPins),
        reservedPins: existing.reservedPins,
        connections: componentConnections(project),
        componentIds,
        addLedResistors: preferences.autoWireLedResistors,
        pinPositionFor: (componentId, pinId) => pinPositionFor(project, componentId, pinId),
    });
    return { result, eligible };
}

function applyAutoWireResult(project, result) {
    const plannedById = new Map(result.components.map(component => [component.id, component]));
    project.components = project.components.filter(component =>
        component.properties?.provenance?.kind !== 'generated' || plannedById.has(component.id));

    for (const component of project.components) {
        const planned = plannedById.get(component.id);
        if (!planned) continue;
        component.properties ||= {};
        if (planned.controllerId) component.properties.controllerId = planned.controllerId;
        if (planned.properties) Object.assign(component.properties, planned.properties);
    }
    const alreadyThere = new Set(project.components.map(component => component.id));

    for (const planned of result.components) {
        if (project.components.some(component => component.id === planned.id)) continue;
        const footprint = defaultFootprintForComponent(planned.componentId);
        if (!footprint) continue;
        project.components.push(createComponentInstance({
            id: planned.id,
            definitionId: planned.componentId,
            footprintId: footprint.id,
            x: Number(planned.x || 0),
            y: Number(planned.y || 0),
            properties: {
                ...(planned.properties || {}),
                controllerId: planned.controllerId,
                provenance: planned.provenance || { kind: 'generated', controllerId: planned.controllerId },
            },
        }));
    }

    // A resistor Auto Wire adds for a part in the breadboard is plugged in beside
    // it, instead of being left loose on top. Nothing that was there moves.
    project.properties ||= {};
    const previousIntent = project.properties.netlistIntent;
    project.properties.netlistIntent = result.connections.map(connection => ({
        id: connection.id,
        from: componentPinRef(connection.from.componentId, connection.from.pinId),
        to: componentPinRef(connection.to.componentId, connection.to.pinId),
    }));
    for (const helper of project.components.filter(component => !alreadyThere.has(component.id))) {
        mountGeneratedHelper(project, helper);
    }
    project.properties.netlistIntent = previousIntent;

    const realization = realizeAutoWireConnections(project, result.connections, colorForConnection);
    if (realization.status !== 'success') return realization;
    project.properties.netlistIntent = realization.intent;
    project.wires = [...realization.preservedWires, ...realization.wires];
    return realization;
}

/** Breadboard mistakes that are in `next` and were not there before. */
function introducedBreadboardErrors(project, next) {
    const previousErrors = new Set(validatePhysicalProject(project).errors.map(item => item.id));
    const postconditionIds = /^(?:occupied:|invalid-placement:|invalid-wire-hole:|incomplete-net:|breadboard-net-conflict:)/;
    return validatePhysicalProject(next).errors
        .filter(item => postconditionIds.test(item.id) && !previousErrors.has(item.id))
        .map(item => ({ code: 'breadboard-postcondition-failed', issueId: item.id }));
}

function preparedAutoWireProject(project, result) {
    const prepared = structuredClone(project);
    const realization = applyAutoWireResult(prepared, result);
    if (realization.status === 'success') {
        const introduced = introducedBreadboardErrors(project, prepared);
        if (introduced.length) {
            return { prepared, realization: { status: 'failure', wires: [], preservedWires: project.wires,
                intent: [], diagnostics: introduced } };
        }
    }
    return { prepared, realization };
}

function publicWireResult(result, eligible) {
    return {
        ...result,
        total: eligible.length,
        success: result.status === 'success' ? result.connections.length : 0,
        errors: result.diagnostics.map(item => item.code),
    };
}

/** Why Auto Wire or Auto Layout stopped, in words a student can act on. */
export function describeAutomationFailure(result) {
    const codes = result?.errors || [];
    const count = code => codes.filter(item => item === code).length;
    if (codes.includes('NO_ARDUINO')) return 'Add an Arduino or another controller board first.';
    if (count('NO_COMPATIBLE_CONTROLLER_CAPACITY')) {
        const parts = count('NO_COMPATIBLE_CONTROLLER_CAPACITY');
        return `The board has no suitable free pins left for ${parts} ${parts === 1 ? 'part' : 'parts'}. Remove some parts, or add a second board such as an Arduino Mega.`;
    }
    if (codes.includes('breadboard-no-free-hole')) {
        return 'A breadboard strip that needs a wire has no free hole left. Move a part or a wire out of that strip, or use a full-size breadboard.';
    }
    if (codes.includes('breadboard-postcondition-failed')) {
        return 'The wires would not fit on the breadboard as the parts sit now. Spread the parts out and try again.';
    }
    return 'Check the circuit for errors in the bar below, then try again.';
}

/** Apply metadata-driven Auto Wire to the active physical project without moving anything. */
export function autoWirePhysicalStore(store, { componentIds = null, preferences = loadEditorPreferences() } = {}) {
    const { project: wired, ...result } = planWiredProject(store.project, { componentIds, preferences });
    if (result.status === 'success') store.transaction('auto-wire', project => Object.assign(project, wired));
    return result;
}

function isController(component) {
    return Boolean(getComponentDef(component?.definitionId)?.autoWirePins);
}

function isPowerPin(pinId) {
    return /(GND|VSS|DGND|AGND|VCC|VDD|VIN|5V|3\.3V|3V3|V\+|PWR|POWER)/i.test(String(pinId || ''));
}

function median(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function componentBounds(project, component) {
    const bounds = getFootprintDefinition(component.footprintId)?.routingBounds;
    const transform = componentWorldTransform(project, component);
    if (!bounds || !transform) return { left: transform?.x || 0, top: transform?.y || 0, right: (transform?.x || 0) + 20, bottom: (transform?.y || 0) + 15 };
    const corners = [
        applyTransform({ x: bounds.x, y: bounds.y }, transform),
        applyTransform({ x: bounds.x + bounds.width, y: bounds.y }, transform),
        applyTransform({ x: bounds.x, y: bounds.y + bounds.height }, transform),
        applyTransform({ x: bounds.x + bounds.width, y: bounds.y + bounds.height }, transform),
    ];
    return {
        left: Math.min(...corners.map(point => point.x)), right: Math.max(...corners.map(point => point.x)),
        top: Math.min(...corners.map(point => point.y)), bottom: Math.max(...corners.map(point => point.y)),
    };
}

function boundsSize(bounds) {
    return { width: bounds.right - bounds.left, height: bounds.bottom - bounds.top };
}

function setFreePosition(component, x, y, rotation = component.placement?.rotation || 0) {
    if (component.placement?.type !== 'free') return;
    component.placement.position = { x, y };
    component.placement.rotation = rotation;
}

function endpointFor(wire, componentId) {
    if (wire.from?.type === 'component-pin' && wire.from.componentId === componentId) return wire.from;
    if (wire.to?.type === 'component-pin' && wire.to.componentId === componentId) return wire.to;
    return null;
}

function otherEndpoint(wire, componentId) {
    if (wire.from?.type === 'component-pin' && wire.from.componentId === componentId) return wire.to;
    if (wire.to?.type === 'component-pin' && wire.to.componentId === componentId) return wire.from;
    return null;
}

function wiresBetween(project, firstId, secondId) {
    // Layout follows stable logical terminals. A breadboard-aware realization
    // deliberately replaces a mounted component pin with a free socket in its
    // strip, so the routed wire collection alone cannot recover ownership.
    return componentConnections(project).filter(wire => endpointFor(wire, firstId) && endpointFor(wire, secondId));
}

function helpersFor(project, ownerId) {
    return project.components.filter(component => component.properties?.provenance?.kind === 'generated' &&
        component.properties.provenance.ownerId === ownerId);
}

function controllerConnections(project, controller, owner) {
    const candidates = [];
    for (const wire of wiresBetween(project, controller.id, owner.id)) {
        candidates.push({ wire, controllerRef: endpointFor(wire, controller.id), ownerRef: endpointFor(wire, owner.id), helper: null });
    }
    for (const helper of helpersFor(project, owner.id)) {
        for (const controllerWire of wiresBetween(project, controller.id, helper.id)) {
            const ownerWire = wiresBetween(project, helper.id, owner.id)[0];
            if (!ownerWire) continue;
            candidates.push({
                wire: controllerWire,
                controllerRef: endpointFor(controllerWire, controller.id),
                ownerRef: endpointFor(ownerWire, owner.id),
                helper,
                helperControllerRef: endpointFor(controllerWire, helper.id),
                helperOwnerRef: endpointFor(ownerWire, helper.id),
            });
        }
    }
    return candidates;
}

function primaryConnection(project, controller, owner) {
    return controllerConnections(project, controller, owner)
        .sort((a, b) => Number(isPowerPin(a.controllerRef.pinId)) - Number(isPowerPin(b.controllerRef.pinId)) ||
            stableCompare(a.controllerRef.pinId, b.controllerRef.pinId))[0] || null;
}

function directLayoutConnection(project, controller, owner) {
    const connections = controllerConnections(project, controller, owner);
    const primary = primaryConnection(project, controller, owner);
    if (!connections.length) return { link: null, direction: 'right' };
    const directionOrder = ['up', 'down', 'left', 'right'];
    const counts = new Map(directionOrder.map(direction => [direction, 0]));
    for (const connection of connections) {
        const direction = pinExitDirection(project, connection.controllerRef);
        // Shared supply conductors collapse onto one bus, so they should
        // influence placement without outweighing every independent signal.
        const weight = isPowerPin(connection.controllerRef.pinId) ? 0.35 : 1;
        if (counts.has(direction)) counts.set(direction, counts.get(direction) + weight);
    }
    const primaryDirection = primary ? pinExitDirection(project, primary.controllerRef) : null;
    const direction = directionOrder.sort((a, b) => counts.get(b) - counts.get(a) ||
        Number(b === primaryDirection) - Number(a === primaryDirection) || stableCompare(a, b))[0];
    const link = connections.filter(connection => pinExitDirection(project, connection.controllerRef) === direction)
        .sort((a, b) => Number(isPowerPin(a.controllerRef.pinId)) - Number(isPowerPin(b.controllerRef.pinId)) ||
            stableCompare(a.controllerRef.pinId, b.controllerRef.pinId))[0] || primary;
    return { link, direction };
}

function inferredControllerId(project, component, controllers) {
    const valid = new Set(controllers.map(controller => controller.id));
    const stored = component.properties?.controllerId || component.properties?.provenance?.controllerId;
    if (valid.has(stored)) return stored;
    const candidates = new Set();
    for (const wire of componentConnections(project)) {
        const other = otherEndpoint(wire, component.id);
        if (other?.type === 'component-pin' && valid.has(other.componentId)) candidates.add(other.componentId);
    }
    for (const helper of helpersFor(project, component.id)) {
        for (const wire of componentConnections(project)) {
            const other = otherEndpoint(wire, helper.id);
            if (other?.type === 'component-pin' && valid.has(other.componentId)) candidates.add(other.componentId);
        }
    }
    if (candidates.size) return [...candidates].sort(stableCompare)[0];
    const point = componentWorldTransform(project, component);
    return [...controllers].sort((a, b) => {
        const distance = controller => {
            const target = componentWorldTransform(project, controller);
            return Math.hypot(point.x - target.x, point.y - target.y);
        };
        return distance(a) - distance(b) || stableCompare(a.id, b.id);
    })[0]?.id || null;
}

function buildOwnership(project, controllers) {
    const ownership = new Map();
    for (const controller of controllers) ownership.set(controller.id, controller.id);
    for (const component of project.components) {
        if (isController(component)) continue;
        ownership.set(component.id, inferredControllerId(project, component, controllers));
    }
    return ownership;
}

function surfaceOwnership(project, ownership) {
    const result = new Map();
    for (const surface of project.surfaces) {
        // An Arduino Nano plugged into a breadboard moves with that breadboard.
        const seated = project.components.filter(component => isController(component) &&
            component.placement?.type === 'surface' && component.placement.surfaceId === surface.id)
            .sort((a, b) => stableCompare(a.id, b.id))[0];
        if (seated) {
            result.set(surface.id, seated.id);
            continue;
        }
        const counts = new Map();
        for (const component of project.components.filter(item => item.placement?.type === 'surface' && item.placement.surfaceId === surface.id)) {
            const owner = ownership.get(component.id);
            if (owner) counts.set(owner, (counts.get(owner) || 0) + 1);
        }
        for (const wire of project.wires) {
            const touchesSurface = [wire.from, wire.to].some(ref => ref?.type === 'surface-hole' && ref.surfaceId === surface.id);
            if (!touchesSurface) continue;
            const componentRef = [wire.from, wire.to].find(ref => ref?.type === 'component-pin');
            const owner = componentRef && ownership.get(componentRef.componentId);
            if (owner) counts.set(owner, (counts.get(owner) || 0) + 1);
        }
        const selected = [...counts].sort((a, b) => b[1] - a[1] || stableCompare(a[0], b[0]))[0]?.[0];
        if (selected) result.set(surface.id, selected);
    }
    return result;
}

function pinOffset(component, pinId) {
    const footprint = getFootprintDefinition(component.footprintId);
    const pin = footprint?.pins.find(item => item.pinId === pinId);
    return pin ? rotatePoint(projectFootprintPoint(footprint, pin), component.placement?.rotation || 0) : { x: 0, y: 0 };
}

function helperRotation(helper, link, direction) {
    const footprint = getFootprintDefinition(helper.footprintId);
    const controllerPin = footprint?.pins.find(pin => pin.pinId === link.helperControllerRef.pinId);
    const ownerPin = footprint?.pins.find(pin => pin.pinId === link.helperOwnerRef.pinId);
    if (!controllerPin || !ownerPin) return helper.placement?.rotation || 0;
    const from = projectFootprintPoint(footprint, controllerPin);
    const to = projectFootprintPoint(footprint, ownerPin);
    const nativeAngle = Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI;
    const desiredAngle = { right: 0, down: 90, left: 180, up: 270 }[direction] ?? nativeAngle;
    const target = normalizeDegrees(desiredAngle - nativeAngle);
    const rotations = footprint.validRotations?.length ? footprint.validRotations : [0, 90, 180, 270];
    const angularDistance = value => {
        const delta = Math.abs(normalizeDegrees(value) - target);
        return Math.min(delta, 360 - delta);
    };
    return [...rotations].sort((a, b) => angularDistance(a) - angularDistance(b) || a - b)[0];
}

function helperOwnerClearance(helper, link, direction, rotation) {
    const footprint = getFootprintDefinition(helper.footprintId);
    const bounds = footprint?.routingBounds;
    const pin = footprint?.pins.find(item => item.pinId === link.helperOwnerRef.pinId);
    const vector = {
        up: { x: 0, y: -1 }, down: { x: 0, y: 1 },
        left: { x: -1, y: 0 }, right: { x: 1, y: 0 },
    }[direction];
    if (!bounds || !pin || !vector) return HELPER_OWNER_GAP;
    const pinPoint = rotatePoint(projectFootprintPoint(footprint, pin), rotation);
    const corners = [
        { x: bounds.x, y: bounds.y },
        { x: bounds.x + bounds.width, y: bounds.y },
        { x: bounds.x, y: bounds.y + bounds.height },
        { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    ].map(point => rotatePoint(point, rotation));
    const forwardExtent = Math.max(0, ...corners.map(point =>
        (point.x - pinPoint.x) * vector.x + (point.y - pinPoint.y) * vector.y));
    return forwardExtent + ROUTING_COMPONENT_MARGIN + HELPER_OWNER_GAP;
}

function placeHelper(project, controller, owner, link, direction) {
    const helper = link?.helper;
    if (!helper || helper.placement?.type !== 'free') return;
    const controllerPoint = resolveConnectionWorldPoint(project, link.controllerRef);
    const ownerPoint = resolveConnectionWorldPoint(project, link.ownerRef);
    if (!controllerPoint || !ownerPoint) return;
    const rotation = helperRotation(helper, link, direction);
    helper.placement.rotation = rotation;
    const ownerOffset = pinOffset(helper, link.helperOwnerRef.pinId);
    const vector = {
        up: { x: 0, y: -1 }, down: { x: 0, y: 1 },
        left: { x: -1, y: 0 }, right: { x: 1, y: 0 },
    }[direction] || { x: 1, y: 0 };
    // Anchor the owner-facing helper pin a real distance before the owner's
    // terminal. This prevents the helper body clearance from extending beyond
    // the destination pin and forcing an out-and-back route.
    const clearance = helperOwnerClearance(helper, link, direction, rotation);
    const x = ownerPoint.x - vector.x * clearance - ownerOffset.x;
    const y = ownerPoint.y - vector.y * clearance - ownerOffset.y;
    setFreePosition(helper, x, y, rotation);
}

function keepDirectHelperOutsideController(project, owner, link, direction) {
    const helper = link?.helper;
    if (!helper || helper.placement?.type !== 'free' || owner.placement?.type !== 'free') return;
    const controllerPoint = resolveConnectionWorldPoint(project, link.controllerRef);
    const helperPoint = resolveConnectionWorldPoint(project, link.helperControllerRef);
    const vector = {
        up: { x: 0, y: -1 }, down: { x: 0, y: 1 },
        left: { x: -1, y: 0 }, right: { x: 1, y: 0 },
    }[direction];
    if (!controllerPoint || !helperPoint || !vector) return;
    const progress = (helperPoint.x - controllerPoint.x) * vector.x +
        (helperPoint.y - controllerPoint.y) * vector.y;
    const minimum = ROUTING_COMPONENT_MARGIN + HELPER_OWNER_GAP;
    if (progress >= minimum) return;
    const shift = minimum - progress;
    for (const component of [owner, helper]) {
        component.placement.position.x += vector.x * shift;
        component.placement.position.y += vector.y * shift;
    }
}

function supplyLaneKind(pinId) {
    const pin = String(pinId || '').toUpperCase();
    if (/(GND|VSS|DGND|AGND)/.test(pin)) return 'gnd';
    if (/^(?:3V3|3\.3V)$/.test(pin)) return '3v3';
    if (/^5V$/.test(pin)) return '5v';
    if (/^(?:VIN|VCC|VDD|V\+|PWR|POWER)$/.test(pin)) return pin.toLowerCase();
    return null;
}

function controllerSideLaneCounts(project, controller) {
    const lanes = new Map(['up', 'down', 'left', 'right'].map(direction => [direction, new Set()]));
    for (const wire of project.wires) {
        const ref = endpointFor(wire, controller.id);
        if (!ref) continue;
        const direction = pinExitDirection(project, ref);
        if (!lanes.has(direction)) continue;
        const supply = supplyLaneKind(ref.pinId);
        lanes.get(direction).add(supply ? `supply:${supply}` : `wire:${wire.id}`);
    }
    return new Map([...lanes].map(([direction, values]) => [direction, values.size]));
}

function orientOwnerTowardController(project, owner, link, direction) {
    if (!link?.ownerRef || owner.placement?.type !== 'free') return;
    const footprint = getFootprintDefinition(owner.footprintId);
    const rotations = footprint?.validRotations?.length ? footprint.validRotations : [owner.placement.rotation || 0];
    const desired = { up: 'down', down: 'up', left: 'right', right: 'left' }[direction];
    if (!desired) return;
    const original = owner.placement.rotation || 0;
    const axis = value => ['up', 'down'].includes(value) ? 'v' : ['left', 'right'].includes(value) ? 'h' : null;
    const rotationDistance = value => {
        const delta = Math.abs(normalizeDegrees(value) - normalizeDegrees(original));
        return Math.min(delta, 360 - delta);
    };
    const ranked = rotations.map(rotation => {
        owner.placement.rotation = rotation;
        const exit = pinExitDirection(project, link.ownerRef);
        const penalty = exit === desired ? 0 : axis(exit) === axis(desired) ? 1 : 2;
        return { rotation, penalty, distance: rotationDistance(rotation) };
    }).sort((a, b) => a.penalty - b.penalty || a.distance - b.distance || a.rotation - b.rotation);
    owner.placement.rotation = ranked[0]?.rotation ?? original;
}

function localSurfacePoint(project, surface, ref) {
    const definition = getSurfaceDefinition(surface);
    if (!definition) return null;
    if (ref?.type === 'surface-hole' && ref.surfaceId === surface.id) return definition.getHole(ref.holeId);
    if (ref?.type !== 'component-pin') return null;
    const component = project.components.find(item => item.id === ref.componentId);
    if (component?.placement?.type !== 'surface' || component.placement.surfaceId !== surface.id) return null;
    return definition.getHole(component.placement.bindings?.[ref.pinId]);
}

/** Prefer incoming wire -> helper -> owner -> outgoing wire without folding back. */
function seriesChainPlacementPenalty(project, owner, link, helperInputPoint) {
    const junctionPoint = resolveConnectionWorldPoint(project, link.ownerRef);
    const outerOwnerPoint = componentConnections(project)
        .map(wire => endpointFor(wire, owner.id))
        .filter(ref => ref && ref.pinId !== link.ownerRef.pinId)
        .sort((a, b) => stableCompare(a.pinId, b.pinId))
        .map(ref => resolveConnectionWorldPoint(project, ref))
        .find(Boolean);
    if (!junctionPoint || !outerOwnerPoint || !helperInputPoint) return 0;

    const chain = {
        x: junctionPoint.x - outerOwnerPoint.x,
        y: junctionPoint.y - outerOwnerPoint.y,
    };
    const chainLength = Math.hypot(chain.x, chain.y);
    if (chainLength < .01) return 0;
    const input = {
        x: helperInputPoint.x - junctionPoint.x,
        y: helperInputPoint.y - junctionPoint.y,
    };
    const forward = (input.x * chain.x + input.y * chain.y) / chainLength;
    const lateral = Math.abs(input.x * chain.y - input.y * chain.x) / chainLength;
    return (forward <= 0 ? 160 + Math.abs(forward) * 8 : 0) + lateral * 4;
}

function mountGeneratedHelperBesideOwner(project, controller, surface, owner, link) {
    const helper = link?.helper;
    if (!helper || helper.properties?.provenance?.kind !== 'generated' || helper.placement?.type !== 'free') return false;
    if (!link.helperOwnerRef?.pinId || !link.helperControllerRef?.pinId) return false;
    const definition = getSurfaceDefinition(surface);
    const ownerHoleId = owner.placement?.bindings?.[link.ownerRef?.pinId];
    const targetGroup = definition?.getHole(ownerHoleId)?.electricalGroup;
    if (!definition || !targetGroup) return false;

    // Old generated endpoints are only one possible realization of the same
    // netlist intent. Do not let those temporary reservations prevent Layout
    // from finding the final package mount; manual endpoints remain occupied.
    const planningProject = {
        ...project,
        wires: project.wires.filter(wire => !wire.properties?.generated),
    };
    const solver = new BreadboardSnapSolver({ acquisitionRadius: .05 });
    const occupiedBodies = project.components
        .filter(component => component.id !== helper.id && component.placement?.type === 'surface' &&
            component.placement.surfaceId === surface.id)
        .map(component => componentBounds(project, component));
    const ownerPoint = holeWorldPosition(surface, ownerHoleId);
    const controllerPoint = resolveConnectionWorldPoint(project, link.controllerRef);
    // A physical mount would be unroutable when the off-board source terminal
    // has no calibrated position. Keep the helper free rather than creating a
    // breadboard island with no legal geometric endpoint.
    if (!controllerPoint) return false;
    const candidates = new Map();
    // A helper lead must not land in a strip another part already uses, or the
    // two nets would be shorted by the breadboard's own copper.
    const foreignGroups = new Set(project.components
        .filter(component => component.id !== helper.id && component.placement?.type === 'surface' &&
            component.placement.surfaceId === surface.id)
        .flatMap(component => Object.values(component.placement.bindings || {}))
        .map(holeId => definition.getHole(holeId)?.electricalGroup)
        .filter(group => group && group !== targetGroup));

    const ownerHole = definition.getHole(ownerHoleId);
    const helperFootprints = footprintsForComponent(helper.definitionId)
        .filter(footprint => footprint.placementMode === 'breadboard-rigid');
    const maxReach = Math.max(...helperFootprints.map(footprint => Number(footprint.leadSpan || 1))) * definition.pitch + .01;
    for (const anchorHole of definition.holes) {
        if (anchorHole.zone !== 'terminal' || !anchorHole.canOccupy) continue;
        // One lead must share the owner's strip, so far-away anchors cannot work.
        if (Math.abs(anchorHole.x - ownerHole.x) > maxReach) continue;
        // Ask the generic solver for each legal orientation and lead span.
        // Filtering by the owner strip (or by other parts' strips) after a
        // single solve would otherwise hide the alternatives, such as a shorter
        // span that fits between two neighbouring LEDs.
        const anchorCandidates = solver.solveAll({
            project: planningProject,
            component: helper,
            pointerWorld: holeWorldPosition(surface, anchorHole.id),
            surfaceId: surface.id,
            preferredRotation: 0,
            preferredFootprintId: 'axial-4',
        });
        for (const candidate of anchorCandidates) {
            const ownerFacingHole = definition.getHole(candidate.bindings?.[link.helperOwnerRef.pinId]);
            if (ownerFacingHole?.electricalGroup !== targetGroup) continue;
            if (Object.values(candidate.bindings).some(holeId =>
                foreignGroups.has(definition.getHole(holeId)?.electricalGroup))) continue;
            const key = `${candidate.footprintId}:${candidate.rotation}:${JSON.stringify(candidate.bindings)}`;
            if (candidates.has(key)) continue;
            const placed = {
                ...helper,
                footprintId: candidate.footprintId,
                placement: {
                    type: 'surface', surfaceId: surface.id, rotation: candidate.rotation,
                    bindings: structuredClone(candidate.bindings),
                },
            };
            const body = componentBounds(planningProject, placed);
            if (occupiedBodies.some(bounds => rectanglesOverlap(body, bounds, .4))) continue;
            const helperOwnerPoint = holeWorldPosition(surface, ownerFacingHole.id);
            const inputPoint = holeWorldPosition(surface, candidate.bindings[link.helperControllerRef.pinId]);
            const ownerDistance = ownerPoint && helperOwnerPoint
                ? Math.hypot(ownerPoint.x - helperOwnerPoint.x, ownerPoint.y - helperOwnerPoint.y) : 0;
            const controllerDistance = controllerPoint && inputPoint
                ? Math.hypot(controllerPoint.x - inputPoint.x, controllerPoint.y - inputPoint.y) : 0;
            const candidateFootprint = getFootprintDefinition(candidate.footprintId);
            const uprightFallbackPenalty = candidateFootprint?.visualVariant === 'upright' ? 100 : 0;
            const spanPenalty = candidateFootprint?.visualVariant === 'compact'
                ? Math.abs(Number(candidateFootprint.leadSpan || 4) - 4) * 20 : 0;
            const chainPenalty = seriesChainPlacementPenalty(project, owner, link, inputPoint);
            candidates.set(key, { candidate,
                score: ownerDistance + controllerDistance * .02 + candidate.score + uprightFallbackPenalty + spanPenalty + chainPenalty });
        }
    }

    const selected = [...candidates.values()].sort((left, right) => left.score - right.score ||
        stableCompare(left.candidate.anchorHoleId, right.candidate.anchorHoleId))[0]?.candidate;
    if (!selected || !solver.validateCandidate(planningProject, helper, selected)) return false;
    helper.footprintId = selected.footprintId;
    helper.placement = {
        type: 'surface', surfaceId: surface.id, rotation: selected.rotation,
        bindings: structuredClone(selected.bindings),
    };
    return true;
}

/** Plug a generated helper in beside the mounted part it belongs to. */
function mountGeneratedHelper(project, helper) {
    const { ownerId, controllerId } = helper.properties?.provenance || {};
    const owner = project.components.find(component => component.id === ownerId);
    const controller = project.components.find(component => component.id === controllerId);
    const surface = project.surfaces.find(item => item.id === owner?.placement?.surfaceId);
    if (!controller || !surface) return false;
    const link = controllerConnections(project, controller, owner).find(item => item.helper?.id === helper.id);
    return mountGeneratedHelperBesideOwner(project, controller, surface, owner, link);
}

function placeOwnedSurface(project, controller, surface, ownership, { mountGeneratedHelpers = false, facing = null, nets = null } = {}) {
    const definition = getSurfaceDefinition(surface);
    if (!definition) return;
    const mountedOwners = project.components.filter(component => component.placement?.type === 'surface' &&
        component.placement.surfaceId === surface.id && ownership.get(component.id) === controller.id);
    const links = mountedOwners.map(owner => ({ owner, link: primaryConnection(project, controller, owner) })).filter(item => item.link);
    const signalLinks = links.filter(item => !isPowerPin(item.link.controllerRef.pinId));
    const active = signalLinks.length ? signalLinks : links;
    const directions = active.map(item => pinExitDirection(project, item.link.controllerRef)).filter(Boolean);
    const count = direction => directions.filter(item => item === direction).length;
    let direction = ['up', 'down', 'left', 'right'].sort((a, b) => count(b) - count(a))[0] || 'up';
    if (direction === 'left' || direction === 'right') direction = 'up';
    if (facing) direction = facing;
    const controllerBounds = componentBounds(project, controller);
    surface.transform = { ...surface.transform, rotation: 0 };
    const xCandidates = [];
    for (const { link } of active) {
        const controllerPoint = resolveConnectionWorldPoint(project, link.controllerRef);
        const local = localSurfacePoint(project, surface, link.ownerRef);
        if (controllerPoint && local) xCandidates.push(controllerPoint.x - local.x);
    }
    const aligned = nets && boardAlignment(project, surface, controller, direction === 'up' ? 'down' : 'up', nets);
    const x = aligned ?? median(xCandidates) ?? (controllerBounds.left + controllerBounds.right - definition.width) / 2;
    const y = direction === 'up'
        ? controllerBounds.top - BOARD_GAP - definition.height
        : controllerBounds.bottom + BOARD_GAP;
    surface.transform = { x, y, rotation: 0 };
    for (const { owner } of links) for (const link of controllerConnections(project, controller, owner)) {
        const mounted = mountGeneratedHelpers && mountGeneratedHelperBesideOwner(project, controller, surface, owner, link);
        if (!mounted) placeHelper(project, controller, owner, link, direction);
    }
}

function placeDirectOwners(project, controller, members) {
    const helpers = new Set(members.filter(component => component.properties?.provenance?.kind === 'generated').map(component => component.id));
    const owners = members.filter(component => component.placement?.type === 'free' && !helpers.has(component.id));
    const controllerBounds = componentBounds(project, controller);
    const laneCounts = controllerSideLaneCounts(project, controller);
    const sideGap = direction => ROW_GAP + Math.max(0, (laneCounts.get(direction) || 1) - 1) * ROUTING_WIRE_SEPARATION;
    const groups = { up: [], down: [], left: [], right: [] };
    for (const owner of owners) {
        const { link, direction } = directLayoutConnection(project, controller, owner);
        const target = link ? resolveConnectionWorldPoint(project, link.controllerRef) : null;
        groups[direction || 'right'].push({ owner, link, target });
    }
    for (const values of Object.values(groups)) values.sort((a, b) =>
        (a.target?.x || a.target?.y || 0) - (b.target?.x || b.target?.y || 0) || stableCompare(a.owner.id, b.owner.id));

    const placeHorizontalRow = (items, direction) => {
        let edge = Number.NEGATIVE_INFINITY;
        for (const item of items) {
            orientOwnerTowardController(project, item.owner, item.link, direction);
            const offset = item.link ? pinOffset(item.owner, item.link.ownerRef.pinId) : { x: 0, y: 0 };
            const size = boundsSize(componentBounds(project, item.owner));
            const desiredX = (item.target?.x ?? controllerBounds.left) - offset.x;
            const x = Math.max(desiredX, edge + COMPONENT_GAP);
            const gap = sideGap(direction);
            const y = direction === 'up' ? controllerBounds.top - gap - size.height : controllerBounds.bottom + gap;
            setFreePosition(item.owner, x, y);
            placeHelper(project, controller, item.owner, item.link, direction);
            keepDirectHelperOutsideController(project, item.owner, item.link, direction);
            edge = componentBounds(project, item.owner).right;
        }
    };
    placeHorizontalRow(groups.up, 'up');
    placeHorizontalRow(groups.down, 'down');

    const placeVerticalColumn = (items, direction) => {
        let edge = Number.NEGATIVE_INFINITY;
        for (const item of items) {
            orientOwnerTowardController(project, item.owner, item.link, direction);
            const offset = item.link ? pinOffset(item.owner, item.link.ownerRef.pinId) : { x: 0, y: 0 };
            const size = boundsSize(componentBounds(project, item.owner));
            const desiredY = (item.target?.y ?? controllerBounds.top) - offset.y;
            const y = Math.max(desiredY, edge + COMPONENT_GAP);
            const gap = sideGap(direction);
            const x = direction === 'left' ? controllerBounds.left - gap - size.width : controllerBounds.right + gap;
            setFreePosition(item.owner, x, y);
            placeHelper(project, controller, item.owner, item.link, direction);
            keepDirectHelperOutsideController(project, item.owner, item.link, direction);
            edge = componentBounds(project, item.owner).bottom;
        }
    };
    placeVerticalColumn(groups.left, 'left');
    placeVerticalColumn(groups.right, 'right');
}

function rectanglesOverlap(a, b, margin = 0) {
    return a.left < b.right + margin && a.right > b.left - margin &&
        a.top < b.bottom + margin && a.bottom > b.top - margin;
}

/** Keep direct-wired/free components outside the physical breadboard body. */
function separateFreeComponentsFromSurfaces(project, members, surfaces) {
    if (!surfaces.length) return;
    const boardBounds = surfaces.map(surface => {
        const definition = getSurfaceDefinition(surface);
        return definition && {
            left: surface.transform.x,
            top: surface.transform.y,
            right: surface.transform.x + definition.width,
            bottom: surface.transform.y + definition.height,
        };
    }).filter(Boolean);
    const candidates = members.filter(component => component.placement?.type === 'free')
        .sort((a, b) => stableCompare(a.id, b.id));
    let rightCursor = Math.max(...boardBounds.map(bounds => bounds.right)) + COMPONENT_GAP;
    for (const component of candidates) {
        let bounds = componentBounds(project, component);
        if (!boardBounds.some(board => rectanglesOverlap(bounds, board, COMPONENT_GAP))) continue;
        const dx = rightCursor - bounds.left;
        component.placement.position.x += dx;
        bounds = componentBounds(project, component);
        rightCursor = bounds.right + COMPONENT_GAP;
    }
}

function clusterBounds(project, componentIds, surfaces) {
    const bounds = [];
    for (const component of project.components.filter(item => componentIds.has(item.id))) bounds.push(componentBounds(project, component));
    for (const surface of surfaces) {
        const definition = getSurfaceDefinition(surface);
        if (!definition) continue;
        bounds.push({ left: surface.transform.x, top: surface.transform.y,
            right: surface.transform.x + definition.width, bottom: surface.transform.y + definition.height });
    }
    return {
        left: Math.min(...bounds.map(item => item.left)), right: Math.max(...bounds.map(item => item.right)),
        top: Math.min(...bounds.map(item => item.top)), bottom: Math.max(...bounds.map(item => item.bottom)),
    };
}

function translateCluster(project, componentIds, surfaces, dx, dy) {
    for (const component of project.components.filter(item => componentIds.has(item.id) && item.placement?.type === 'free')) {
        component.placement.position.x += dx;
        component.placement.position.y += dy;
    }
    for (const surface of surfaces) {
        surface.transform.x += dx;
        surface.transform.y += dy;
    }
}

/** Loose modules in a column on the right, upright, where their labels stay readable. */
function placeOwnersBeside(project, controller, members, surfaces) {
    const owners = members.filter(component => component.placement?.type === 'free' &&
        component.properties?.provenance?.kind !== 'generated');
    const boards = surfaces.map(surface => ({ ...surface.transform, definition: getSurfaceDefinition(surface) })).filter(item => item.definition);
    const controllerBounds = componentBounds(project, controller);
    const left = Math.max(controllerBounds.right, ...boards.map(board => board.x + board.definition.width)) + ROW_GAP;
    let top = Math.min(controllerBounds.top, ...boards.map(board => board.y));
    const signalX = owner => {
        const refs = controllerConnections(project, controller, owner).map(item => item.controllerRef).filter(ref => !isPowerPin(ref.pinId));
        const down = refs.some(ref => pinExitDirection(project, ref) === 'down');
        return refs.length ? (down ? 1e4 : 0) - resolveConnectionWorldPoint(project, refs[0]).x : 2e4;
    };
    for (const owner of owners.sort((a, b) => signalX(a) - signalX(b) || stableCompare(a.id, b.id))) {
        const rotations = getFootprintDefinition(owner.footprintId)?.validRotations || [0];
        setFreePosition(owner, 0, 0, rotations.includes(0) ? 0 : rotations[0]);
        const bounds = componentBounds(project, owner);
        setFreePosition(owner, left - bounds.left, top - bounds.top);
        top += boundsSize(bounds).height + COMPONENT_GAP;
    }
}

function surfaceBounds(surface) {
    const definition = getSurfaceDefinition(surface);
    const { x, y } = surface.transform;
    return definition ? { left: x, top: y, right: x + definition.width, bottom: y + definition.height } : null;
}

/** A second breadboard for the same Arduino goes behind the first instead of on top of it. */
function stackSurface(project, controller, surface, placed) {
    const above = surface.transform.y < componentBounds(project, controller).top;
    for (const other of placed.map(surfaceBounds).filter(Boolean)) {
        const own = surfaceBounds(surface);
        if (!own || !rectanglesOverlap(own, other)) continue;
        surface.transform.y = above ? other.top - COMPONENT_GAP - (own.bottom - own.top) : other.bottom + COMPONENT_GAP;
    }
}

/**
 * A resistor the student placed themselves, wired only between a controller
 * pin and one part (the usual LED resistor), is laid out exactly like the one
 * Auto Wire would add: in line with that part's leg. It is treated as that
 * part's helper for the duration of the layout only, and keeps its own
 * properties afterwards. Returns the function that hands them back.
 */
function adoptSeriesResistors(project, controller, members) {
    const adopted = [], owners = new Set();
    const connections = componentConnections(project);
    for (const resistor of members) {
        if (resistor.definitionId !== 'resistor' || resistor.placement?.type !== 'free' ||
            resistor.properties?.provenance || resistor.properties?.locked) continue;
        // A wire the student drew from the LED to the resistor is also in the
        // planned connections the other way round: count it once.
        const pairKey = wire => [`${wire.from.componentId}:${wire.from.pinId}`, `${wire.to.componentId}:${wire.to.pinId}`].sort().join('|');
        const wires = connections.filter(wire => endpointFor(wire, resistor.id))
            .filter((wire, index, list) => list.findIndex(other => pairKey(other) === pairKey(wire)) === index);
        if (wires.length !== 2) continue;
        if (new Set(wires.map(wire => endpointFor(wire, resistor.id).pinId)).size !== 2) continue;
        const others = wires.map(wire => otherEndpoint(wire, resistor.id));
        const controllerSide = others.findIndex(ref => ref.componentId === controller.id && !isPowerPin(ref.pinId));
        const ownerSide = others.findIndex(ref => ref.componentId !== controller.id && ref.componentId !== resistor.id);
        if (controllerSide < 0 || ownerSide < 0 || controllerSide === ownerSide) continue;
        const owner = members.find(component => component.id === others[ownerSide].componentId);
        if (!owner || owner.definitionId === 'resistor' || owner.placement?.type !== 'free' ||
            owner.properties?.provenance?.kind === 'generated' || owners.has(owner.id) ||
            helpersFor(project, owner.id).length) continue;
        owners.add(owner.id);
        adopted.push({ component: resistor, properties: resistor.properties });
        resistor.properties = { ...resistor.properties, provenance: { kind: 'generated', ownerId: owner.id, controllerId: controller.id } };
    }
    return () => adopted.forEach(({ component, properties }) => { component.properties = properties; });
}

function layoutProject(project, { mountGeneratedHelpers = false, facing = null, nets = null, modules = 'pins' } = {}) {
    const controllers = project.components.filter(isController).sort((a, b) => stableCompare(a.id, b.id));
    if (!controllers.length) return { clusters: [] };
    const ownership = buildOwnership(project, controllers);
    const surfaceOwners = surfaceOwnership(project, ownership);
    const reports = [];
    let cursorX = 28;
    for (const controller of controllers) {
        // Layout is expressed in world-space pin exit directions, so retaining
        // the user's controller rotation produces the same topology on every MCU.
        setFreePosition(controller, 0, 80);
        const members = project.components.filter(component => !isController(component) && ownership.get(component.id) === controller.id);
        const surfaces = project.surfaces.filter(surface => surfaceOwners.get(surface.id) === controller.id);
        surfaces.forEach((surface, index) => {
            placeOwnedSurface(project, controller, surface, ownership, { mountGeneratedHelpers, facing, nets });
            stackSurface(project, controller, surface, surfaces.slice(0, index));
        });
        const releaseSeriesResistors = surfaces.length ? () => {} : adoptSeriesResistors(project, controller, members);
        if (modules === 'beside' && surfaces.length) placeOwnersBeside(project, controller, members, surfaces);
        else placeDirectOwners(project, controller, members);
        separateFreeComponentsFromSurfaces(project, members, surfaces);
        const directReport = surfaces.length ? null : layoutDirectClusterV2(
            project,
            controller.id,
            members.map(component => component.id),
        );
        releaseSeriesResistors();

        const componentIds = new Set([controller.id, ...members.map(component => component.id)]);
        const before = clusterBounds(project, componentIds, surfaces);
        const dx = cursorX - before.left;
        const dy = 28 - before.top;
        translateCluster(project, componentIds, surfaces, dx, dy);
        const after = clusterBounds(project, componentIds, surfaces);
        cursorX = after.right + CLUSTER_GAP;
        reports.push({ controllerId: controller.id, mode: surfaces.length ? 'breadboard' : 'direct-v2', ...directReport });
    }
    // Beside a breadboard in use, an empty spare one goes underneath, out of the way.
    const spare = !surfaceOwners.size ? [] : project.surfaces.filter(surface => !surfaceOwners.has(surface.id) && getSurfaceDefinition(surface));
    for (const surface of spare) {
        const others = project.surfaces.filter(item => item !== surface);
        const taken = [...project.components.filter(component => component.placement?.type === 'free')
            .map(component => componentBounds(project, component)), ...others.map(surfaceBounds).filter(Boolean)];
        if (!taken.some(bounds => rectanglesOverlap(surfaceBounds(surface), bounds, COMPONENT_GAP))) continue;
        surface.transform.y = Math.max(...taken.map(bounds => bounds.bottom)) + BOARD_GAP;
    }
    return { clusters: reports };
}

function resetAutomaticRouteIntent(project) {
    for (const wire of project.wires) wire.route = { mode: 'auto', waypoints: [] };
}

function alignGeneratedGroundBusPinsToLayout(project) {
    const componentsById = new Map(project.components.map(component => [component.id, component]));
    const buses = new Map();
    for (const wire of project.wires) {
        if (!wire.properties?.generated) continue;
        const controllerIndex = [wire.from, wire.to].findIndex(ref =>
            ref?.type === 'component-pin' && isController(componentsById.get(ref.componentId)));
        if (controllerIndex < 0) continue;
        const controllerRef = controllerIndex === 0 ? wire.from : wire.to;
        const componentRef = controllerIndex === 0 ? wire.to : wire.from;
        const controller = componentsById.get(controllerRef.componentId);
        const groundPins = getComponentDef(controller?.definitionId)?.autoWirePins?.ground || [];
        if (!groundPins.includes(controllerRef.pinId) || componentRef?.type !== 'component-pin') continue;
        const componentPoint = resolveConnectionWorldPoint(project, componentRef);
        if (!componentPoint) continue;
        if (!buses.has(controller.id)) buses.set(controller.id, { controller, groundPins, connections: [] });
        buses.get(controller.id).connections.push({ wireId: wire.id, controllerRef, componentPoint });
    }
    for (const { controller, groundPins, connections } of buses.values()) {
        const bounds = componentBounds(project, controller);
        const center = { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 };
        const vectors = {
            up: { x: 0, y: -1 }, down: { x: 0, y: 1 },
            left: { x: -1, y: 0 }, right: { x: 1, y: 0 },
        };
        const candidates = groundPins.map(pinId => ({
            pinId,
            point: resolveConnectionWorldPoint(project, componentPinRef(controller.id, pinId)),
            direction: pinExitDirection(project, componentPinRef(controller.id, pinId)),
        })).filter(candidate => candidate.point && vectors[candidate.direction]);
        const directions = [...new Set(candidates.map(candidate => candidate.direction))];
        const sideGroups = new Map();
        for (const connection of connections) {
            const delta = {
                x: connection.componentPoint.x - center.x,
                y: connection.componentPoint.y - center.y,
            };
            const side = directions.sort((a, b) =>
                delta.x * vectors[b].x + delta.y * vectors[b].y -
                (delta.x * vectors[a].x + delta.y * vectors[a].y) || stableCompare(a, b))[0];
            if (!sideGroups.has(side)) sideGroups.set(side, []);
            sideGroups.get(side).push(connection);
        }
        for (const [side, sideConnections] of sideGroups) {
            const totalDistance = candidate => sideConnections.reduce((total, connection) =>
                total + Math.hypot(connection.componentPoint.x - candidate.point.x,
                    connection.componentPoint.y - candidate.point.y), 0);
            const sharedPin = candidates.filter(candidate => candidate.direction === side)
                .sort((a, b) => totalDistance(a) - totalDistance(b) || stableCompare(a.pinId, b.pinId))[0]?.pinId;
            if (!sharedPin) continue;
            for (const connection of sideConnections) {
                const previousPin = connection.controllerRef.pinId;
                connection.controllerRef.pinId = sharedPin;
                // Header-bus alignment is a physical pin assignment decision,
                // so keep this wire's logical intent in sync with that choice.
                // Match by wire id: matching by pin would also rewrite other
                // wires' intents that share the old pin but sit on another side.
                const intent = (project.properties?.netlistIntent || []).find(item => item.id === connection.wireId);
                for (const ref of [intent?.from, intent?.to]) {
                    if (ref?.type === 'component-pin' && ref.componentId === controller.id && ref.pinId === previousPin) {
                        ref.pinId = sharedPin;
                    }
                }
            }
        }
    }
}

/** Arrange component and surface positions without changing semantic connectivity or route intent. */
export function arrangePhysicalStore(store) {
    let layout = null;
    store.transaction('arrange-components', project => { layout = layoutProject(project); });
    return { status: 'success', layout };
}

/** Route existing wires without changing semantic connectivity or placement. */
export function routePhysicalStore(store) {
    const routedWireIds = store.project.wires.map(wire => wire.id);
    store.transaction('route-wires', project => resetAutomaticRouteIntent(project));
    return { status: 'success', routedWireIds };
}

// Moving parts has to be worth it: a tidy circuit the student built is left as
// it is. Parts on top of each other or hanging off the board are not tidy.
const HAND_WIRED_BENEFIT = .7;
// Auto Layout keeps the parts where they are only when they already read at
// least as well as its own arrangement, so pressing it again changes nothing,
// but any tidier arrangement it finds is used.
const WORTH_MOVING = 1;
const LOOSE_RESISTOR_COST = 60;
const UNTIDY_PARTS_COST = 15;

/** How hard a finished circuit is to read: long, bent, crossing wires and stacked parts cost most. */
function readingCost(project) {
    const routes = [...routeAllWires(project)].map(([id, points]) => ({ wire: project.wires.find(wire => wire.id === id), points }));
    const bodies = componentRoutingObstacles(project, { margin: 0 });
    const segments = routes.map(({ points }) => points.slice(1).map((point, index) => ({ a: points[index], b: point })));
    const box = ({ a, b }, by = 0) => ({ left: Math.min(a.x, b.x) - by, right: Math.max(a.x, b.x) + by,
        top: Math.min(a.y, b.y) - by, bottom: Math.max(a.y, b.y) + by });
    let cost = 0;
    routes.forEach(({ wire }, index) => {
        const ends = new Set([wire?.from?.componentId, wire?.to?.componentId]);
        cost += 10 + Math.max(0, segments[index].length - 1) * 8;
        for (const segment of segments[index]) {
            cost += Math.hypot(segment.a.x - segment.b.x, segment.a.y - segment.b.y);
            cost += bodies.filter(body => !ends.has(body.id) && rectanglesOverlap(box(segment), body, -.2)).length * 25;
        }
        for (let other = index + 1; other < routes.length; other++) for (const a of segments[index]) for (const b of segments[other]) {
            const vertical = Math.abs(a.a.x - a.b.x) < 1e-6;
            const shared = vertical === Math.abs(b.a.x - b.b.x) < 1e-6;
            const first = box(a), second = box(b);
            if (!shared) cost += rectanglesOverlap(first, second, -1e-6) ? 14 : 0;
            else {
                const apart = vertical ? Math.abs(a.a.x - b.a.x) : Math.abs(a.a.y - b.a.y);
                const along = vertical ? Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top)
                    : Math.min(first.right, second.right) - Math.max(first.left, second.left);
                if (apart < .9 && along > 0) cost += 6 + along * 1.5;
            }
        }
    });
    // Text on a module that lies on its side is hard to read.
    for (const component of project.components) {
        if (component.placement?.type === 'free' && component.definitionId !== 'resistor' &&
            normalizeDegrees(component.placement.rotation || 0) !== 0) {
            cost += getComponentDef(component.definitionId)?.readsUpright ? 1000 : 30;
        }
    }
    const wireCost = cost;
    for (let index = 0; index < bodies.length; index++) for (const other of bodies.slice(index + 1)) {
        const width = Math.min(bodies[index].right, other.right) - Math.max(bodies[index].left, other.left);
        const height = Math.min(bodies[index].bottom, other.bottom) - Math.max(bodies[index].top, other.top);
        if (width > .3 && height > .3 && width * height > 12) cost += 20 + width * height * 2;
    }
    // A part hanging over the edge of its breadboard looks misplaced.
    for (const component of project.components.filter(item => item.placement?.type === 'surface')) {
        const surface = project.surfaces.find(item => item.id === component.placement.surfaceId);
        const definition = getSurfaceDefinition(surface);
        const body = bodies.find(item => item.id === component.id);
        if (!definition || !body || surface.transform.rotation) continue;
        cost += 4 * (Math.max(0, surface.transform.x - body.left) + Math.max(0, body.right - surface.transform.x - definition.width) +
            Math.max(0, surface.transform.y - body.top) + Math.max(0, body.bottom - surface.transform.y - definition.height));
    }
    const plugged = project.components.some(component => component.placement?.type === 'surface');
    const loose = project.components.filter(component => component.placement?.type === 'free' && component.definitionId === 'resistor');
    cost += plugged ? loose.length * LOOSE_RESISTOR_COST : 0;
    return { total: cost, parts: cost - wireCost };
}

/** Whether every plugged-in part has a leg in the half of the breadboard nearest its Arduino. */
function legsFaceController(project, surfaceOwners) {
    return project.components.every(component => {
        if (component.placement?.type !== 'surface' || isController(component)) return true;
        const surface = project.surfaces.find(item => item.id === component.placement.surfaceId);
        const controller = project.components.find(item => item.id === surfaceOwners.get(surface?.id));
        const definition = getSurfaceDefinition(surface);
        if (!definition || !controller || controller.placement?.type === 'surface') return true;
        const bank = surface.transform.y < componentBounds(project, controller).top ? 'lower' : 'upper';
        return Object.values(component.placement.bindings).some(holeId => definition.getHole(holeId)?.bank === bank);
    });
}

/** Lay out and wire one candidate. Returns null or diagnostics when it is not the same, legal circuit. */
function finishArrangement(source, candidate, connections, { facing, nets, signature, modules }) {
    const layout = layoutProject(candidate, { mountGeneratedHelpers: true, facing, nets, modules });
    // Mounting a generated series helper changes physical connectivity. Run
    // realization again so same-strip copper replaces the now-redundant
    // helper-to-owner jumper and only the remaining jumper is reserved.
    const realization = realizeAutoWireConnections(candidate, connections, colorForConnection);
    if (realization.status !== 'success') return { diagnostics: realization.diagnostics };
    candidate.properties ||= {};
    candidate.properties.netlistIntent = realization.intent;
    candidate.wires = [...realization.preservedWires, ...realization.wires];
    alignGeneratedGroundBusPinsToLayout(candidate);
    const introduced = introducedBreadboardErrors(source, candidate);
    if (introduced.length) return { diagnostics: introduced };
    if (circuitSignature(candidate) !== signature) return { diagnostics: [{ code: 'breadboard-postcondition-failed', issueId: 'circuit-changed' }] };
    resetAutomaticRouteIntent(candidate);
    return { project: candidate, layout, cost: readingCost(candidate) };
}

/**
 * Trade the board pins picked in this run so wires leave the Arduino in the
 * same order as they reach the parts. Returns null when they already do.
 */
function untangleFreshPins(result, project) {
    const swaps = new Map();
    for (const controllerId of new Set((result.freshPins || []).map(item => item.controllerId))) {
        const controller = project.components.find(component => component.id === controllerId);
        const surface = project.surfaces.find(item => getSurfaceDefinition(item));
        const bounds = componentBounds(project, controller);
        const facing = surface && surface.transform.y > bounds.top ? 'up' : 'down';
        const capable = getComponentDef(controller.definitionId).autoWirePins;
        const roles = { [PIN.PWM]: 'pwm', [PIN.ANALOG]: 'analog', [PIN.DIGITAL]: 'digital' };
        const wires = result.freshPins.filter(item => item.controllerId === controllerId).map(item => {
            const source = result.connections.find(connection => connection.id === `generated-wire:${item.componentId}:${item.pinId}:source` ||
                connection.id === `generated-wire:${item.componentId}:${item.pinId}:direct`);
            const end = source.from.componentId === controllerId ? source.to : source.from;
            return { ...item, source, x: resolveConnectionWorldPoint(project, componentPinRef(end.componentId, end.pinId))?.x ?? 0,
                pinX: approachX(project, controller, bounds, item.boardPin, facing)?.x ?? 0 };
        });
        const fits = (wire, pin) => (capable[roles[wire.type]] || []).includes(pin) && !wire.avoidPins.includes(pin);
        const trade = group => {
            const pins = [...group].sort((a, b) => a.pinX - b.pinX || stableCompare(a.boardPin, b.boardPin)).map(item => item.boardPin);
            const order = [...group].sort((a, b) => a.x - b.x || stableCompare(a.source.id, b.source.id));
            if (!order.every((wire, index) => fits(wire, pins[index]))) return false;
            order.forEach((wire, index) => { if (wire.boardPin !== pins[index]) swaps.set(wire.source.id, { controllerId, pin: pins[index] }); });
            return true;
        };
        const digital = wires.filter(wire => wire.type !== PIN.ANALOG);
        if (!trade(digital)) for (const type of [PIN.PWM, PIN.DIGITAL]) trade(digital.filter(wire => wire.type === type));
        trade(wires.filter(wire => wire.type === PIN.ANALOG));
    }
    if (!swaps.size) return null;
    return { ...result, connections: result.connections.map(connection => {
        const swap = swaps.get(connection.id);
        const moved = end => (swap && end.componentId === swap.controllerId ? { ...end, pinId: swap.pin } : end);
        return swap ? { ...connection, from: moved(connection.from), to: moved(connection.to) } : connection;
    }) };
}

/**
 * Try the parts where they are and in a few tidy arrangements on the
 * breadboard, wire each one, and keep the one that is easiest to read.
 */
function bestArrangement(source, wired, connections) {
    const nets = componentPinNets(wired);
    const signature = circuitSignature(wired);
    // Loose modules go near their pins or in a column on the right, whichever reads better.
    const hasModules = wired.components.some(component => component.placement?.type === 'free' && !isController(component) &&
        component.properties?.provenance?.kind !== 'generated');
    const finish = (candidate, links, facing) => {
        const results = (hasModules && !wired.components.some(component => component.placement?.type === 'free' &&
            component.properties?.provenance?.kind === 'generated') ? ['pins', 'beside'] : ['pins'])
            .map(modules => finishArrangement(source, structuredClone(candidate), links, { facing, nets, signature, modules }));
        return results.filter(result => result.project).sort((a, b) => a.cost.total - b.cost.total)[0] || results[0];
    };
    // The breadboard goes above the board, as in the lessons, unless everything
    // is wired to the pins along the bottom.
    const usesTopPins = nets.some(net => net.some(ref => isController(wired.components.find(item => item.id === ref.componentId)) &&
        !isPowerPin(ref.pinId) && pinExitDirection(wired, ref) !== 'down'));
    const current = finish(wired, connections, usesTopPins ? 'up' : null);
    const controllers = wired.components.filter(isController).sort((a, b) => stableCompare(a.id, b.id));
    const surfaceOwners = surfaceOwnership(wired, buildOwnership(wired, controllers));
    const arrangements = [];
    const attempt = (facing, options) => {
        const candidate = structuredClone(wired);
        const links = [];
        let moved = false;
        for (const surface of candidate.surfaces) {
            const controller = candidate.components.find(component => component.id === surfaceOwners.get(surface.id));
            if (!controller) continue;
            const rewired = arrangeBreadboardParts(candidate, surface, { controller, nets, facing: facing === 'up' ? 'down' : 'up', ...options });
            if (!rewired) return false;
            links.push(...rewired);
            moved = true;
        }
        if (!moved) return false;
        const result = finish(candidate, [...connections, ...links], facing);
        if (result.project) arrangements.push(result);
        return Boolean(result.project);
    };
    // Parts apart if they fit, then closer together, then as close as it takes.
    const spacings = [{ gap: 1 }, { gap: 0 }, { gap: 0, reverse: true }, { gap: 0, tolerance: 60 }, { gap: 0, tolerance: 60, reverse: true }];
    for (const facing of usesTopPins ? ['up'] : ['up', 'down']) for (const options of spacings) if (attempt(facing, options)) break;

    const tidiest = arrangements.sort((a, b) => a.cost.total - b.cost.total)[0];
    const tidy = current.project && current.cost.parts < UNTIDY_PARTS_COST && legsFaceController(current.project, surfaceOwners);
    const handWired = source.wires.some(wire => !wire.properties?.generated);
    const benefit = tidy && handWired ? HAND_WIRED_BENEFIT : 1;
    if (!current.project) return tidiest ? { best: tidiest } : { best: null, failure: current.diagnostics };
    return { best: tidiest && tidiest.cost.total < current.cost.total * benefit ? tidiest : current };
}

/** Auto Wire a copy of the project, arrange it and return the tidiest result, without touching the store. */
function wiredArrangement(project, componentIds, { preferences, requestedPins = null } = {}) {
    const plan = buildAutoWirePlan(project, componentIds, preferences, requestedPins);
    const wireResult = publicWireResult(plan.result, plan.eligible);
    const failed = diagnostics => ({ failure: { ...wireResult, status: 'failure', success: 0,
        diagnostics, errors: diagnostics.map(item => item.code) } });
    if (plan.result.status !== 'success') return { failure: wireResult };
    const prepared = preparedAutoWireProject(project, plan.result);
    if (prepared.realization.status !== 'success') return failed(prepared.realization.diagnostics);
    const arranged = bestArrangement(project, prepared.prepared, plan.result.connections);
    let { best } = arranged;
    if (!best) return failed(arranged.failure);
    const untangled = untangleFreshPins(plan.result, best.project);
    if (untangled) {
        const again = preparedAutoWireProject(project, untangled);
        const better = again.realization.status === 'success' &&
            bestArrangement(project, again.prepared, untangled.connections).best;
        if (better && better.cost.total < best.cost.total) best = better;
    }
    return { best, wireResult };
}

/** The project with fresh routes, when it already reads as well as the best arrangement found, else null. */
function alreadyTidy(project, best) {
    if (project.components.length !== best.project.components.length || project.wires.length !== best.project.wires.length ||
        circuitSignature(project) !== circuitSignature(best.project)) return null;
    const boards = project.surfaces.map(surfaceBounds).filter(Boolean);
    const loose = project.components.filter(component => component.placement?.type === 'free').map(component => componentBounds(project, component));
    if (boards.some((board, index) => boards.slice(index + 1).some(other => rectanglesOverlap(board, other)))) return null;
    if (loose.some(bounds => boards.some(board => rectanglesOverlap(bounds, board)))) return null;
    const kept = structuredClone(project);
    resetAutomaticRouteIntent(kept);
    return readingCost(kept).total <= best.cost.total * WORTH_MOVING ? kept : null;
}

/**
 * Wire (and, with `arrange`, also lay out) a copy of a project, using the board
 * pins someone asked for: `requestedPins` is a Map of component id to
 * `{ partPin: { controllerId, boardPin } }`. Returns `{ status, project }` or the
 * failure; the project passed in is never changed. The AI assistant plans with it.
 */
export function planWiredProject(project, { componentIds = null, requestedPins = null, arrange = false, preferences = loadEditorPreferences() } = {}) {
    if (arrange) {
        const { best: first, wireResult, failure } = wiredArrangement(project, componentIds, { preferences, requestedPins });
        if (failure) return failure;
        // Starting again from the tidy result can still find a better order.
        const second = wiredArrangement(first.project, componentIds, { preferences, requestedPins }).best;
        const best = second && second.cost.total < first.cost.total ? second : first;
        // Arranging twice should not shuffle a circuit that is tidy already.
        const kept = alreadyTidy(project, best);
        return { ...wireResult, project: kept || best.project, layout: best.layout, keptInPlace: Boolean(kept) };
    }
    const { result, eligible } = buildAutoWirePlan(project, componentIds, preferences, requestedPins);
    if (result.status !== 'success') return publicWireResult(result, eligible);
    const { prepared, realization } = preparedAutoWireProject(project, result);
    if (realization.status !== 'success') {
        return { ...publicWireResult(result, eligible), status: 'failure', success: 0,
            diagnostics: realization.diagnostics, errors: realization.diagnostics.map(item => item.code) };
    }
    return { ...publicWireResult(result, eligible), project: prepared };
}

/** Preserve the user-facing convenience pipeline: Auto Wire -> Layout -> Route. */
export function autoLayoutPhysicalStore(store, { wire = true, componentIds = null } = {}) {
    if (!wire) {
        const arranged = structuredClone(store.project);
        const layout = layoutProject(arranged);
        resetAutomaticRouteIntent(arranged);
        store.transaction('auto-layout', project => Object.assign(project, arranged));
        return { status: 'success', wireResult: null, layout };
    }
    const { project: arranged, layout, keptInPlace, ...wireResult } = planWiredProject(store.project, { componentIds, arrange: true });
    if (!arranged) return wireResult;
    store.transaction('auto-layout', project => Object.assign(project, arranged));
    return { status: 'success', wireResult, layout, keptInPlace };
}
