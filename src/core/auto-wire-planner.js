import { PIN, getComponentDef } from '../component-library.js';
import { canonicalLedColor, recommendedLedResistorOhms } from './led-resistor.js';
import { PIN_CAPABILITY, requiredControllerCapabilities, supplyPinVoltage } from './pin-capabilities.js';

const clone = value => typeof structuredClone === 'function'
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));

function touches(connection, componentId, pinNames = null) {
    return [connection.from, connection.to].some(endpoint =>
        (endpoint.componentId ?? endpoint.instanceId) === componentId &&
        (!pinNames || pinNames.has(endpoint.pinId ?? endpoint.pinName))
    );
}

function endpoint(componentId, pinId) {
    return { componentId, pinId };
}

function connectionId(ownerId, pinId, suffix) {
    return `generated-wire:${ownerId}:${pinId}:${suffix}`;
}

function stableCompare(a, b) {
    return String(a).localeCompare(String(b), undefined, { numeric: true });
}

function controllerDefinition(component) {
    const definition = getComponentDef(component?.componentId);
    return definition?.autoWirePins ? definition : null;
}

function pinRoleIsShared(type) {
    return type === PIN.VCC || type === PIN.GND;
}

function hasI2cRole(component) {
    return Object.values(getComponentDef(component.componentId)?.autoWire || {})
        .some(type => type === PIN.I2C_SDA || type === PIN.I2C_SCL);
}

function boardPinFor(type, used, i2cUsed, avoided, sourcePosition, boardId, pinPositionFor, pins, supplyRange = null) {
    const i2cPins = Object.values(pins.i2c || {}).filter(Boolean);
    const withoutReservedI2c = candidates => (candidates || []).filter(pin => !i2cUsed || !i2cPins.includes(pin));
    const avoid = new Set(avoided || []);
    // Pins with board constraints (serial, boot strapping, input-only) are used
    // only when no unconstrained pin of the same role is free.
    const constraintRank = pin => {
        const constraints = pins.constraints?.[pin] || [];
        if (!constraints.length) return 0;
        return constraints.some(constraint => constraint.severity === 'error') ? 2 : 1;
    };
    const closestFree = candidates => {
        const available = (candidates || []).filter(pin => !used.has(pin) && !avoid.has(pin));
        if (!available.length) return null;
        const bestRank = Math.min(...available.map(constraintRank));
        const preferred = available.filter(pin => constraintRank(pin) === bestRank);
        if (!sourcePosition || !pinPositionFor) return preferred[0];
        return preferred
            .map(pin => ({ pin, position: pinPositionFor(boardId, pin) }))
            .sort((a, b) => {
                const distance = item => item.position
                    ? Math.hypot(item.position.x - sourcePosition.x, item.position.y - sourcePosition.y)
                    : Number.POSITIVE_INFINITY;
                return distance(a) - distance(b) || stableCompare(a.pin, b.pin);
            })[0].pin;
    };
    if (type === PIN.VCC) {
        // Prefer a supply rail inside the part's operating range (a 5 V sensor
        // on a board whose first rail is 3.3 V).
        // A part that sends signals back to the board stays at the board's
        // logic level, so its outputs cannot exceed what the pins accept.
        const fitting = supplyRange && (pins.power || []).find(pin => {
            const voltage = supplyPinVoltage(pin, pins.logicVoltage);
            if (voltage === null || voltage < supplyRange.min || voltage > supplyRange.max) return false;
            return !supplyRange.drivesController || voltage <= Number(pins.logicVoltage || 5) + 0.5;
        });
        return fitting || pins.power?.[0] || null;
    }
    if (type === PIN.GND) return closestFree(pins.ground) || pins.ground?.[0] || null;
    if (type === PIN.I2C_SDA) return pins.i2c?.sda || null;
    if (type === PIN.I2C_SCL) return pins.i2c?.scl || null;
    if (type === PIN.PWM) return closestFree(withoutReservedI2c(pins.pwm));
    if (type === PIN.ANALOG) return closestFree(withoutReservedI2c(pins.analog));
    return closestFree(withoutReservedI2c(pins.digital));
}

function existingControllerOwner(component, controllers, components, connections) {
    const byId = new Map(controllers.map(controller => [controller.id, controller]));
    if (byId.has(component.controllerId)) return byId.get(component.controllerId);
    if (byId.has(component.properties?.controllerId)) return byId.get(component.properties.controllerId);

    const relatedIds = new Set([component.id]);
    for (const candidate of components) {
        if (candidate.provenance?.kind === 'generated' && candidate.provenance.ownerId === component.id) relatedIds.add(candidate.id);
    }
    const candidates = new Set();
    for (const connection of connections) {
        const fromId = connection.from.componentId ?? connection.from.instanceId;
        const toId = connection.to.componentId ?? connection.to.instanceId;
        if (relatedIds.has(fromId) && byId.has(toId)) candidates.add(toId);
        if (relatedIds.has(toId) && byId.has(fromId)) candidates.add(fromId);
    }
    const selected = [...candidates].sort(stableCompare)[0];
    return selected ? byId.get(selected) : null;
}

function initialControllerState(controllers, connections, reservedPins = []) {
    const states = new Map(controllers.map(controller => [controller.id, {
        controller,
        pins: controllerDefinition(controller).autoWirePins,
        used: new Set(),
        i2cUsed: false,
    }]));
    for (const connection of connections) {
        for (const end of [connection.from, connection.to]) {
            const componentId = end.componentId ?? end.instanceId;
            const state = states.get(componentId);
            if (!state) continue;
            const pinId = end.pinId ?? end.pinName;
            state.used.add(pinId);
            if (Object.values(state.pins.i2c || {}).includes(pinId)) state.i2cUsed = true;
        }
    }
    for (const { controllerId, pinId } of reservedPins) states.get(controllerId)?.used.add(pinId);
    return states;
}

function positionDistance(component, controller, pinId, boardPin, pinPositionFor) {
    const source = pinPositionFor?.(component.id, pinId) ||
        (Number.isFinite(component.x) && Number.isFinite(component.y) ? { x: component.x, y: component.y } : null);
    const target = pinPositionFor?.(controller.id, boardPin) ||
        (Number.isFinite(controller.x) && Number.isFinite(controller.y) ? { x: controller.x, y: controller.y } : null);
    return source && target ? Math.hypot(source.x - target.x, source.y - target.y) : 0;
}

function remainingCapacity(state) {
    const dedicated = [
        ...(state.pins.digital || []), ...(state.pins.pwm || []), ...(state.pins.analog || []),
    ];
    return new Set(dedicated.filter(pin => !state.used.has(pin))).size;
}

function supplyRangeFor(component, definition) {
    if (!definition.supplyVoltage) return null;
    const probe = { definitionId: component.componentId };
    const drivesController = Object.entries(definition.autoWire || {}).some(([pinId, type]) =>
        type === PIN.I2C_SDA || type === PIN.I2C_SCL ||
        requiredControllerCapabilities(probe, pinId).some(capability =>
            capability === PIN_CAPABILITY.DIGITAL_INPUT || capability === PIN_CAPABILITY.ANALOG));
    return { ...definition.supplyVoltage, drivesController };
}

/** The pins of a part that still need a wire. Pins the student wired are left alone. */
function openPins(component) {
    return Object.entries(getComponentDef(component.componentId)?.autoWire || {})
        .filter(([pinId]) => !component.wiredPins?.[pinId]);
}

/** The board pin this part had last time, when it is still free and still does the job. */
function hintedPin(component, pinId, type, state, used, i2cUsed) {
    const hint = component.pinHints?.[pinId];
    if (!hint || hint.controllerId !== state.controller.id || used.has(hint.boardPin)) return null;
    const role = { [PIN.PWM]: 'pwm', [PIN.ANALOG]: 'analog' }[type] || 'digital';
    if (i2cUsed && Object.values(state.pins.i2c || {}).includes(hint.boardPin)) return null;
    // A part that only prefers PWM (an LED) keeps any plain pin it was given, analog pins included.
    const plain = role === 'digital' || (role === 'pwm' && getComponentDef(component.componentId)?.pwmOptional);
    const allowed = [...(state.pins[role] || []), ...(plain ? [...(state.pins.digital || []), ...(state.pins.gpio || [])] : [])];
    return allowed.includes(hint.boardPin) ? hint.boardPin : null;
}

/**
 * The board pin someone asked for by name ("an LED on pin 9"), as
 * `requestedPins: { A: { controllerId, boardPin } }` on the component. It is
 * used as asked: whoever sets it has checked that the pin is free and suitable.
 */
function requestedPin(component, pinId) {
    return component.requestedPins?.[pinId] || null;
}

function simulateComponentAssignment(component, state, pinPositionFor) {
    const definition = getComponentDef(component.componentId);
    const used = new Set(state.used);
    // Pins other parts already have are the last to be handed out again.
    const kept = new Set([...used, ...(state.hinted || [])]);
    const assignments = [];
    let distance = 0;
    let i2cUsed = state.i2cUsed || hasI2cRole(component);
    for (const [pinId, type] of openPins(component)) {
        const asked = requestedPin(component, pinId);
        if (asked) {
            if (asked.controllerId !== state.controller.id) return null;
            assignments.push({ pinId, type, boardPin: asked.boardPin, fresh: false });
            if (!pinRoleIsShared(type)) { used.add(asked.boardPin); kept.add(asked.boardPin); }
            distance += positionDistance(component, state.controller, pinId, asked.boardPin, pinPositionFor);
            continue;
        }
        const sourcePosition = pinPositionFor?.(component.id, pinId) || null;
        const pick = (role, taken) => boardPinFor(role, taken, i2cUsed, definition.avoidPins || [], sourcePosition,
            state.controller.id, pinPositionFor, state.pins, supplyRangeFor(component, definition));
        // A part that only works better on PWM (an LED can dim) takes a plain pin once the PWM pins run out.
        const choose = taken => pick(type, taken) || (type === PIN.PWM && definition.pwmOptional ? pick(PIN.DIGITAL, taken) : null);
        const hinted = pinRoleIsShared(type) ? null : hintedPin(component, pinId, type, state, used, i2cUsed);
        const boardPin = hinted || (pinRoleIsShared(type) ? choose(used) : choose(kept) || choose(used));
        if (!boardPin) return null;
        const onPlainPin = type === PIN.PWM && definition.pwmOptional && !(state.pins.pwm || []).includes(boardPin);
        assignments.push({ pinId, type: onPlainPin ? PIN.DIGITAL : type, boardPin, fresh: !hinted });
        if (!pinRoleIsShared(type)) { used.add(boardPin); kept.add(boardPin); }
        if (type === PIN.I2C_SDA || type === PIN.I2C_SCL) i2cUsed = true;
        distance += positionDistance(component, state.controller, pinId, boardPin, pinPositionFor);
    }
    return { assignments, used, i2cUsed, distance };
}

function componentConstraintRank(component) {
    const roles = Object.values(getComponentDef(component.componentId)?.autoWire || {});
    const constrained = roles.filter(type => [PIN.I2C_SDA, PIN.I2C_SCL, PIN.PWM, PIN.ANALOG].includes(type)).length;
    return constrained * 100 + roles.length;
}

function chooseController(component, states, preservedOwner, pinPositionFor) {
    const candidates = preservedOwner ? [states.get(preservedOwner.id)].filter(Boolean) : [...states.values()];
    return candidates
        .map(state => ({ state, plan: simulateComponentAssignment(component, state, pinPositionFor) }))
        .filter(candidate => candidate.plan)
        .sort((a, b) => a.plan.distance - b.plan.distance ||
            remainingCapacity(b.state) - remainingCapacity(a.state) ||
            stableCompare(a.state.controller.id, b.state.controller.id))[0] || null;
}

export function planAutoWire({
    components = [], connections = [], componentIds = null, pinPositionFor = null,
    addLedResistors = true, reservedPins = [],
} = {}) {
    const sourceComponents = clone(components);
    const sourceConnections = clone(connections);
    let nextComponents = clone(components);
    let nextConnections = clone(connections);
    const diagnostics = [];
    const addedComponents = [];
    // Board pins chosen in this run. No sketch can rely on them yet, so Auto
    // Layout may still trade them between parts to untangle the wires.
    const freshPins = [];
    const controllerAssignments = {};
    const controllers = nextComponents.filter(controllerDefinition).sort((a, b) => stableCompare(a.id, b.id));
    if (!controllers.length) {
        return { status: 'failure', components: sourceComponents, connections: sourceConnections,
            diagnostics: [{ code: 'NO_ARDUINO' }], addedComponents, controllerAssignments };
    }

    const scope = componentIds ? new Set(componentIds) : null;
    const eligible = nextComponents.filter(component => {
        const definition = getComponentDef(component.componentId);
        return (!scope || scope.has(component.id)) && !component.planningDisabled && definition?.autoWire && !definition.isBoard;
    });
    const eligibleIds = new Set(eligible.map(component => component.id));
    const preservedOwners = new Map(eligible.map(component => [component.id,
        existingControllerOwner(component, controllers, nextComponents, nextConnections)]));

    const generatedIds = new Set(nextComponents
        .filter(component => component.provenance?.kind === 'generated' && eligibleIds.has(component.provenance.ownerId) &&
            !eligible.some(owner => owner.keepHelpers?.includes(component.id)))
        .map(component => component.id));
    nextComponents = nextComponents.filter(component => !generatedIds.has(component.id));
    nextConnections = nextConnections.filter(connection =>
        !generatedIds.has(connection.from.componentId ?? connection.from.instanceId) &&
        !generatedIds.has(connection.to.componentId ?? connection.to.instanceId));
    for (const component of eligible) {
        const definition = getComponentDef(component.componentId);
        const open = new Set(openPins(component).map(([pinId]) => pinId));
        // A helper that stays keeps its link to the part, never its old board pin.
        const planned = new Set(Object.keys(definition.autoWire).flatMap(pinId => ['source', 'direct',
            ...(component.keepHelpers?.length ? [] : ['load'])].map(suffix => connectionId(component.id, pinId, suffix))));
        nextConnections = nextConnections.filter(connection =>
            !planned.has(connection.id) && !touches(connection, component.id, open));
    }

    const states = initialControllerState(controllers, nextConnections, reservedPins);
    for (const component of eligible) for (const hint of Object.values(component.pinHints || {})) {
        const state = states.get(hint.controllerId);
        if (state) (state.hinted ||= new Set()).add(hint.boardPin);
    }
    // Requested pins are taken before any part gets to choose. Supply pins can be shared.
    for (const component of eligible) for (const asked of Object.values(component.requestedPins || {})) {
        const state = states.get(asked.controllerId);
        if (state && !state.pins.power?.includes(asked.boardPin) && !state.pins.ground?.includes(asked.boardPin)) state.used.add(asked.boardPin);
    }
    const orderedEligible = [...eligible].sort((a, b) =>
        Number(Boolean(preservedOwners.get(b.id))) - Number(Boolean(preservedOwners.get(a.id))) ||
        componentConstraintRank(b) - componentConstraintRank(a) || stableCompare(a.id, b.id));
    const plans = new Map();
    for (const component of orderedEligible) {
        const selected = chooseController(component, states, preservedOwners.get(component.id), pinPositionFor);
        if (!selected) {
            diagnostics.push({
                code: 'NO_COMPATIBLE_CONTROLLER_CAPACITY', componentId: component.id,
                controllerId: preservedOwners.get(component.id)?.id || null,
            });
            continue;
        }
        selected.state.used = selected.plan.used;
        selected.state.i2cUsed = selected.plan.i2cUsed;
        controllerAssignments[component.id] = selected.state.controller.id;
        plans.set(component.id, { controller: selected.state.controller, assignments: selected.plan.assignments });
    }

    if (diagnostics.length) {
        return { status: 'failure', components: sourceComponents, connections: sourceConnections,
            diagnostics, addedComponents: [], controllerAssignments: {} };
    }

    for (const component of eligible) {
        const plannedComponent = nextComponents.find(item => item.id === component.id);
        const plan = plans.get(component.id);
        if (!plannedComponent || !plan) continue;
        plannedComponent.controllerId = plan.controller.id;
        const definition = getComponentDef(component.componentId);
        for (const { pinId, type, boardPin, fresh } of plan.assignments) {
            if (fresh && [PIN.DIGITAL, PIN.PWM, PIN.ANALOG].includes(type)) freshPins.push({
                componentId: component.id, pinId, type, controllerId: plan.controller.id, boardPin,
                avoidPins: definition.avoidPins || [],
            });
            const series = component.seriesParts?.[pinId];
            if (series && (addLedResistors || series.joined || series.fedBy)) {
                // The student's own resistor does the job of a generated one.
                // When they already wired it to a board pin, that wire stays the only one.
                if (!series.fedBy) nextConnections.push(
                    { id: connectionId(component.id, pinId, 'source'), from: endpoint(plan.controller.id, boardPin), to: endpoint(series.componentId, series.farPin), generated: true });
                const loadId = connectionId(component.id, pinId, 'load');
                nextConnections = nextConnections.filter(connection => connection.id !== loadId);
                nextConnections.push(
                    { id: loadId, from: endpoint(series.componentId, series.nearPin), to: endpoint(component.id, pinId), generated: true },
                );
            } else if (addLedResistors && definition.needsResistor && [PIN.DIGITAL, PIN.PWM, PIN.SIGNAL].includes(type)) {
                // One resistor per driven leg: an RGB LED gets three.
                const firstId = `generated-resistor:${component.id}`;
                const resistorId = nextComponents.some(item => item.id === firstId) ? `${firstId}:${pinId}` : firstId;
                const ledColor = canonicalLedColor(component.properties?.color);
                const supplyVoltage = getComponentDef(plan.controller.componentId)?.autoWirePins?.logicVoltage || 5;
                const resistorValue = recommendedLedResistorOhms(ledColor, supplyVoltage);
                nextComponents.push({
                    id: resistorId, componentId: 'resistor', controllerId: plan.controller.id,
                    x: Number(component.x) || 0, y: Number(component.y) || 0, rotation: 0,
                    properties: { value: resistorValue, recommendedFor: { ledColor, supplyVoltage } },
                    provenance: { kind: 'generated', ownerId: component.id, controllerId: plan.controller.id,
                        ruleId: 'current-limiting-resistor' },
                });
                addedComponents.push(resistorId);
                nextConnections.push(
                    { id: connectionId(component.id, pinId, 'source'), from: endpoint(plan.controller.id, boardPin), to: endpoint(resistorId, '1'), generated: true },
                    { id: connectionId(component.id, pinId, 'load'), from: endpoint(resistorId, '2'), to: endpoint(component.id, pinId), generated: true },
                );
            } else {
                nextConnections.push({
                    id: connectionId(component.id, pinId, 'direct'),
                    from: endpoint(plan.controller.id, boardPin), to: endpoint(component.id, pinId), generated: true,
                });
            }
        }
    }
    return { status: 'success', components: nextComponents, connections: nextConnections,
        diagnostics, addedComponents, controllerAssignments, freshPins };
}
