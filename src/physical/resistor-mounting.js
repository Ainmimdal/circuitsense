import { holeWorldPosition } from './breadboard.js';
import { footprintsForComponent, getFootprintDefinition } from './footprints.js';

/**
 * A resistor has one look but three ways to sit, and students need to know
 * which one they are looking at:
 *   loose   - off the breadboard, legs straight out (six pitches long).
 *   flat    - plugged in lying down; the legs bend to reach 3 to 8 holes apart
 *             (4 by default). The body never changes size, only the legs.
 *   upright - plugged in standing on one leg with the other bent over the top,
 *             so it fits two neighbouring holes. Only chosen on purpose, or by
 *             Auto Wire as a last resort when nothing flat fits.
 */
export const RESISTOR_MOUNTINGS = Object.freeze(['flat', 'upright']);

export function resistorMountingKind(footprint) {
    if (!footprint || footprint.placementMode !== 'breadboard-rigid') return 'loose';
    return footprint.visualVariant === 'upright' ? 'upright' : 'flat';
}

/** Short words for the property panel, written for someone who has never used a breadboard. */
export function describeResistorMounting(footprint) {
    const kind = resistorMountingKind(footprint);
    if (kind === 'upright') {
        return {
            kind,
            title: 'Standing up',
            detail: 'One leg is bent over the top, so it fits in two holes side by side. Handy when space is tight.',
        };
    }
    if (kind === 'flat') {
        const span = Number(footprint.leadSpan || 4);
        return {
            kind,
            title: 'Lying flat',
            detail: span === 4
                ? 'Its legs go into holes 4 apart, the usual way to plug in a resistor.'
                : `Its legs are bent to reach holes ${span} apart, so it fits around the parts next to it.`,
        };
    }
    return { kind, title: 'Not plugged in', detail: 'Drag it onto the breadboard to plug it in.' };
}

function rotationDistance(a, b) {
    const delta = Math.abs((((a - b) % 360) + 360) % 360);
    return Math.min(delta, 360 - delta);
}

/**
 * The best legal placement of a plugged-in resistor in the given mounting,
 * anchored on the hole its first leg already uses. `rotation` is the wanted
 * angle; the nearest legal one wins. Returns null when nothing fits, or when
 * the only fit is the placement it already has. With `turn`, the angle must
 * change too (the R key), so a blocked turn never quietly becomes a new span.
 */
export function planResistorMounting(project, component, solver, { kind, rotation, turn = false } = {}) {
    if (component?.definitionId !== 'resistor' || component.placement?.type !== 'surface') return null;
    const current = getFootprintDefinition(component.footprintId);
    if (!current) return null;
    const wantedKind = kind || resistorMountingKind(current);
    const surface = (project.surfaces || []).find(item => item.id === component.placement.surfaceId);
    const anchorHoleId = component.placement.bindings?.[current.anchorPinId];
    if (!surface || !anchorHoleId) return null;
    const desired = rotation ?? Number(component.placement.rotation || 0);
    const variants = footprintsForComponent('resistor')
        .filter(footprint => resistorMountingKind(footprint) === wantedKind)
        .sort((left, right) =>
            Number(right.id === current.id) - Number(left.id === current.id) ||
            Number(Boolean(right.preferred)) - Number(Boolean(left.preferred)) ||
            Math.abs(Number(left.leadSpan || 4) - 4) - Math.abs(Number(right.leadSpan || 4) - 4));
    const pointerWorld = holeWorldPosition(surface, anchorHoleId);
    for (const variant of variants) {
        const rotations = [...variant.validRotations]
            .sort((a, b) => rotationDistance(a, desired) - rotationDistance(b, desired) || a - b);
        for (const preferredRotation of rotations) {
            if (turn && preferredRotation === Number(component.placement.rotation || 0)) continue;
            const candidate = solver.solveAll({
                project, component, pointerWorld, surfaceId: surface.id, preferredRotation, preferredFootprintId: variant.id,
            }).find(item => item.footprintId === variant.id && item.rotation === preferredRotation &&
                item.anchorHoleId === anchorHoleId);
            if (!candidate) continue;
            if (candidate.footprintId === component.footprintId && candidate.rotation === component.placement.rotation) continue;
            if (!solver.validateCandidate(project, component, candidate)) continue;
            return candidate;
        }
    }
    return null;
}
