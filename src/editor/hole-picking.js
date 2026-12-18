/**
 * Which breadboard hole a click or tap lands on. Decided from the point that
 * was clicked, not from the last mouse hover, so a tap on a tablet behaves
 * like a click with a mouse.
 */
import { nearestHole } from '../physical/breadboard.js';
import { surfaceHoleRef } from '../physical/model.js';

/** How close (mm) a click on open board must be to a hole to wire it. */
export const HOLE_PICK_DISTANCE = 1.18;
/**
 * Over a part's artwork only the hole itself counts, so the part can still be
 * selected by clicking it between holes.
 */
export const HOLE_UNDER_PART_DISTANCE = .9;

/**
 * @param {object} project schema-4 project
 * @param {{x:number,y:number}} world the clicked point in millimetres
 * @param {{ overPart?: boolean }} options overPart: the click landed on a part's artwork
 * @returns {{type:'surface-hole', surfaceId:string, holeId:string}|null}
 */
export function pickHole(project, world, { overPart = false } = {}) {
    if (!world) return null;
    const maxDistance = overPart ? HOLE_UNDER_PART_DISTANCE : HOLE_PICK_DISTANCE;
    // Later surfaces are drawn on top, so they win the click like they win snapping.
    for (const surface of [...(project?.surfaces || [])].reverse()) {
        const nearest = nearestHole(surface, world, { maxDistance });
        if (nearest) return surfaceHoleRef(surface.id, nearest.hole.id);
    }
    return null;
}
