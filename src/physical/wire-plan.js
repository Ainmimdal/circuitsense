import { getComponentDef } from '../component-library.js';
import { ConnectivityResolver } from './connectivity.js';
import { getFootprintDefinition } from './footprints.js';
import { componentPinRef } from './model.js';

/*
 * Keeps the wiring plan that Auto Wire saves (`properties.netlistIntent`)
 * and its shared wires in step with what the user does by hand.
 */

function isController(project, componentId) {
    const component = (project.components || []).find(item => item.id === componentId);
    return Boolean(getComponentDef(component?.definitionId)?.autoWirePins);
}

/** Whether `ref` is a pin of an Arduino or other controller. */
export function isControllerPin(project, ref) {
    return ref?.type === 'component-pin' && isController(project, ref.componentId);
}

/**
 * Delete parts and the wires that only served them. A wire Auto Wire made for
 * a shared net (5V, GND) lists every pin on that net in `logicalTerminals`, so
 * it stays while the pins that are left still need it to stay joined.
 */
export function removeComponents(project, componentIds) {
    const gone = new Set(componentIds);
    const onGonePart = ref => ref?.type === 'component-pin' && gone.has(ref.componentId);
    project.components = project.components.filter(component => !gone.has(component.id));
    project.wires = project.wires.filter(wire => !onGonePart(wire.from) && !onGonePart(wire.to));
    if (Array.isArray(project.properties?.netlistIntent)) {
        project.properties.netlistIntent = project.properties.netlistIntent.filter(edge =>
            !onGonePart(edge.from) && !onGonePart(edge.to));
    }

    const shared = project.wires.filter(wire => (wire.properties?.logicalTerminals || []).some(onGonePart));
    for (const wire of shared) {
        wire.properties.logicalTerminals = wire.properties.logicalTerminals.filter(ref => !onGonePart(ref));
    }
    for (const wire of shared) {
        const left = wire.properties.logicalTerminals;
        const without = project.wires.filter(item => item !== wire);
        if (left.length < 2) {
            project.wires = without;
            continue;
        }
        const resolver = new ConnectivityResolver({ ...project, wires: without });
        if (left.slice(1).every(ref => resolver.areConnected(left[0], ref))) project.wires = without;
    }
}

/**
 * When the user rewires a part pin to another pin of the same Arduino (for
 * example the servo from pin 11 to pin 10), the plan follows the user instead
 * of reporting the old pin as missing. Whether the new pin suits the part is
 * checked by electrical validation, as for any hand-drawn wire.
 */
export function followHandWiring(project) {
    const intent = project.properties?.netlistIntent;
    if (!Array.isArray(intent) || !intent.length) return;
    const resolver = new ConnectivityResolver(project);
    for (const edge of intent) {
        for (const [boardSide, partSide] of [['from', 'to'], ['to', 'from']]) {
            const planned = edge[boardSide];
            const part = edge[partSide];
            if (!isControllerPin(project, planned) || isControllerPin(project, part)) continue;
            if (resolver.areConnected(part, planned)) continue;
            const controller = project.components.find(item => item.id === planned.componentId);
            const pins = getFootprintDefinition(controller.footprintId)?.pins || [];
            const now = pins.map(pin => componentPinRef(controller.id, pin.pinId))
                .find(ref => resolver.areConnected(part, ref));
            if (now) edge[boardSide] = now;
        }
    }
}
