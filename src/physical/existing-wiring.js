import { getComponentDef, PIN } from '../component-library.js';
import { ConnectivityResolver } from './connectivity.js';
import { componentPinRef, connectionRefKey } from './model.js';

// What the student has already built, read from the real connections on the
// canvas, so Auto Wire can finish a half-wired circuit instead of starting it
// again next to the student's own work.

// Common LED resistors. Anything far outside this is there for another job.
const LED_RESISTOR_MIN = 100;
const LED_RESISTOR_MAX = 1500;

function stableCompare(a, b) {
    return String(a).localeCompare(String(b), undefined, { numeric: true });
}

function isGenerated(component) {
    return component.properties?.provenance?.kind === 'generated';
}

/** The two sides of a two-legged switch such as a push button, or null. */
function switchSides(definition) {
    return definition?.switchContacts?.length === 1 ? definition.switchContacts[0] : null;
}

function isSupply(type) {
    return type === PIN.VCC || type === PIN.GND;
}

export function resistorOhms(component) {
    const value = component.properties?.value ?? getComponentDef(component.definitionId)?.attrs?.value;
    const match = /^\s*([\d.]+)\s*([kKmM]?)/.exec(String(value ?? ''));
    if (!match) return null;
    return Number(match[1]) * ({ k: 1e3, m: 1e6 }[match[2].toLowerCase()] || 1);
}

/** The wires a student drew: everything that Auto Wire did not make itself. */
export function handWiredProject(project) {
    return { ...project, wires: (project.wires || []).filter(wire => !wire.properties?.generated) };
}

/**
 * Per component: `wiredPins` are the pins that need nothing more, `seriesParts`
 * the resistor that already belongs (or will belong) in front of a pin, and
 * `pinHints` the board pins Auto Wire gave it last time, so a second run does
 * not change the pin numbers a sketch relies on.
 */
export function readExistingWiring(project) {
    const byHand = handWiredProject(project);
    const connectivity = new ConnectivityResolver(byHand);
    const components = [...(project.components || [])].sort((a, b) => stableCompare(a.id, b.id));
    const byId = new Map(components.map(component => [component.id, component]));
    const boards = new Set(components.filter(component => getComponentDef(component.definitionId)?.autoWirePins)
        .map(component => component.id));
    const rootOf = ref => connectivity.graph.find(connectionRefKey(ref));

    const pinsByNet = new Map();
    for (const ref of connectivity.refs.values()) {
        if (ref.type !== 'component-pin' || !byId.has(ref.componentId)) continue;
        const root = rootOf(ref);
        if (!pinsByNet.has(root)) pinsByNet.set(root, []);
        pinsByNet.get(root).push(ref);
    }
    const wiredNets = new Set(byHand.wires.map(wire => rootOf(wire.from)));
    const pinsWith = (componentId, pinId) => pinsByNet.get(rootOf(componentPinRef(componentId, pinId))) || [];
    const boardPinOn = refs => {
        const ref = refs.find(item => boards.has(item.componentId));
        return ref ? { controllerId: ref.componentId, boardPin: ref.pinId } : null;
    };

    const isPowerPin = ref => getComponentDef(byId.get(ref.componentId).definitionId).autoWirePins.power?.includes(ref.pinId);
    const isGroundPin = ref => getComponentDef(byId.get(ref.componentId).definitionId).autoWirePins.ground?.includes(ref.pinId);
    // The other pins reached from a pin, looking through resistors.
    const reach = (componentId, pinId) => {
        const near = pinsWith(componentId, pinId).filter(ref => ref.componentId !== componentId);
        return near.flatMap(ref => (byId.get(ref.componentId).definitionId === 'resistor'
            ? [ref, ...pinsWith(ref.componentId, ref.pinId === '1' ? '2' : '1').filter(far => far.componentId !== ref.componentId && far.componentId !== componentId)]
            : [ref]));
    };
    const sideOf = (component, pinId) => {
        const definition = getComponentDef(component.definitionId);
        const group = definition.pinGroups?.find(pins => pins.includes(pinId)) || [pinId];
        const sides = switchSides(definition);
        return sides && { here: sides.find(side => group.includes(side)), across: sides.find(side => !group.includes(side)) };
    };
    /**
     * A pin the student already uses in another circuit than Auto Wire's own: a
     * switch in line with a part, or a part driven by a transistor or a sensor.
     * Auto Wire must not ground that switch (it would short the supply when it
     * closes) or give the part a second board pin that works against the first.
     */
    const isInSeries = (component, pinId, type) => {
        const own = switchSides(getComponentDef(component.definitionId)) && sideOf(component, pinId);
        if (own) {
            if (type !== PIN.GND) return false;
            if (boards.size && pinsWith(component.id, own.across).some(ref => boards.has(ref.componentId) && isPowerPin(ref))) return true;
            return reach(component.id, pinId).some(ref => {
                const role = getComponentDef(byId.get(ref.componentId).definitionId)?.autoWire?.[ref.pinId];
                return role && !isSupply(role);
            });
        }
        const legs = Object.keys(getComponentDef(component.definitionId).autoWire).length;
        if (isSupply(type) && legs > 2) return false;
        const isOutput = ['output', 'actuator'].includes(getComponentDef(component.definitionId).category);
        return reach(component.id, pinId).some(ref => {
            const part = byId.get(ref.componentId);
            const other = getComponentDef(part.definitionId);
            if (other.simulation?.kind === 'transistor') return true;
            if (isSupply(type)) return false;
            if (isOutput && other.category === 'sensor' && other.autoWire?.[ref.pinId] && !isSupply(other.autoWire[ref.pinId])) return true;
            const side = switchSides(getComponentDef(part.definitionId)) && sideOf(part, ref.pinId);
            return side && pinsWith(part.id, side.across).some(far => boards.has(far.componentId) && !isGroundPin(far));
        });
    };

    const reservedPins = [];
    for (const refs of pinsByNet.values()) {
        if (refs.length < 2) continue;
        for (const ref of refs) if (boards.has(ref.componentId)) reservedPins.push({ controllerId: ref.componentId, pinId: ref.pinId });
    }

    const resistors = components.filter(component => component.definitionId === 'resistor');
    const taken = new Set();
    const spare = resistors.filter(component => !isGenerated(component) &&
        resistorOhms(component) >= LED_RESISTOR_MIN && resistorOhms(component) <= LED_RESISTOR_MAX &&
        ['1', '2'].every(pinId => pinsWith(component.id, pinId).every(ref => ref.componentId === component.id) &&
            !wiredNets.has(rootOf(componentPinRef(component.id, pinId)))));

    const intent = Array.isArray(project.properties?.netlistIntent) ? project.properties.netlistIntent : [];
    const intentById = new Map(intent.map(edge => [edge.id, edge]));
    const wiring = new Map();
    const signalNets = new Set();
    for (const component of components) {
        const definition = getComponentDef(component.definitionId);
        if (!definition?.autoWire || definition.isBoard) continue;
        const record = { wiredPins: {}, seriesParts: {}, pinHints: {}, keepHelpers: [] };
        wiring.set(component.id, record);
        for (const [pinId, type] of Object.entries(definition.autoWire)) {
            const net = pinsWith(component.id, pinId);
            const direct = boardPinOn(net);
            if (direct) {
                record.wiredPins[pinId] = direct;
                continue;
            }
            if (isInSeries(component, pinId, type)) {
                record.wiredPins[pinId] = {};
                continue;
            }
            if (isSupply(type)) continue;

            // A resistor with one leg on this pin: look at where its other leg goes.
            const series = resistors.filter(resistor => !taken.has(resistor.id)).flatMap(resistor =>
                net.filter(ref => ref.componentId === resistor.id).map(ref => ({
                    componentId: resistor.id, nearPin: ref.pinId, farPin: ref.pinId === '1' ? '2' : '1',
                    generated: isGenerated(resistor),
                }))).map(part => ({ ...part, far: pinsWith(part.componentId, part.farPin) }));
            const fed = series.find(part => boardPinOn(part.far));
            if (fed) {
                record.wiredPins[pinId] = boardPinOn(fed.far);
                if (fed.generated) record.keepHelpers.push(fed.componentId);
                taken.add(fed.componentId);
                continue;
            }

            // Two parts already joined on one node must not be given two board pins.
            const root = rootOf(componentPinRef(component.id, pinId));
            if (net.some(ref => ref.componentId !== component.id && !resistors.some(item => item.id === ref.componentId))) {
                if (signalNets.has(root)) {
                    record.wiredPins[pinId] = {};
                    continue;
                }
                signalNets.add(root);
            }

            if (definition.needsResistor) {
                const loose = series.find(part => !part.generated &&
                    part.far.every(ref => ref.componentId === part.componentId));
                if (loose) {
                    record.seriesParts[pinId] = { componentId: loose.componentId, nearPin: loose.nearPin, farPin: loose.farPin, joined: true };
                    taken.add(loose.componentId);
                }
            }
            const previous = intentById.get(`generated-wire:${component.id}:${pinId}:direct`) ||
                intentById.get(`generated-wire:${component.id}:${pinId}:source`);
            const hint = [previous?.from, previous?.to].find(ref => boards.has(ref?.componentId));
            if (hint) record.pinHints[pinId] = { controllerId: hint.componentId, boardPin: hint.pinId };
        }
    }

    // A resistor the student already wired from a board pin, with its other leg
    // still free, is the one meant for an LED that still needs one. Auto Wire
    // only joins that free leg to the LED and keeps the student's board pin.
    const signalPinOf = ref => boards.has(ref.componentId) && !isPowerPin(ref) && !isGroundPin(ref);
    // The same goes for the resistor Auto Wire added last time, when the
    // student has since moved its board wire to a pin of their own.
    const generatedLoad = component => (project.wires || []).filter(wire => wire.properties?.generated)
        .flatMap(wire => [[wire.from, wire.to], [wire.to, wire.from]])
        .find(([near, far]) => near.componentId === component.id && far.componentId === component.properties.provenance.ownerId);
    const fed = resistors.filter(component => resistorOhms(component) >= LED_RESISTOR_MIN && resistorOhms(component) <= LED_RESISTOR_MAX)
        .flatMap(component => ['1', '2'].map(pinId => {
            const freePin = pinId === '1' ? '2' : '1';
            const near = pinsWith(component.id, pinId).filter(ref => ref.componentId !== component.id);
            const loose = pinsWith(component.id, freePin).every(ref => ref.componentId === component.id);
            if (near.length !== 1 || !signalPinOf(near[0]) || !loose) return null;
            const load = isGenerated(component) ? generatedLoad(component) : null;
            if (isGenerated(component) && load?.[0].pinId !== freePin) return null;
            return { componentId: component.id, nearPin: freePin, farPin: pinId,
                fedBy: { controllerId: near[0].componentId, boardPin: near[0].pinId },
                ...(load ? { helperFor: { componentId: load[1].componentId, pinId: load[1].pinId } } : {}) };
        })).filter(Boolean);
    for (const [componentId, record] of wiring) {
        const definition = getComponentDef(byId.get(componentId).definitionId);
        if (!definition.needsResistor) continue;
        for (const [pinId, type] of Object.entries(definition.autoWire)) {
            if (isSupply(type) || record.wiredPins[pinId] || record.seriesParts[pinId]) continue;
            const free = fed.filter(item => !taken.has(item.componentId));
            const part = free.find(item => item.helperFor?.componentId === componentId && item.helperFor.pinId === pinId) ||
                free.find(item => !item.helperFor);
            if (!part) continue;
            taken.add(part.componentId);
            const { helperFor, ...series } = part;
            record.seriesParts[pinId] = { ...series, joined: false };
            record.requestedPins = { ...record.requestedPins, [pinId]: part.fedBy };
            if (helperFor) record.keepHelpers.push(part.componentId);
        }
    }

    // A resistor the student added but has not connected yet goes in front of
    // an LED that still needs one, instead of a second one being added.
    for (const [componentId, record] of wiring) {
        const definition = getComponentDef(byId.get(componentId).definitionId);
        if (!definition.needsResistor) continue;
        for (const [pinId, type] of Object.entries(definition.autoWire)) {
            if (isSupply(type) || record.wiredPins[pinId] || record.seriesParts[pinId]) continue;
            const used = intentById.get(`generated-wire:${componentId}:${pinId}:load`);
            const free = spare.filter(resistor => !taken.has(resistor.id));
            const resistor = free.find(item => item.id === used?.from?.componentId) || free[0];
            if (!resistor) break;
            taken.add(resistor.id);
            record.seriesParts[pinId] = { componentId: resistor.id, nearPin: '2', farPin: '1', joined: false };
        }
    }
    return { wiring, reservedPins };
}
