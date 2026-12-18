// Camera maths for moving around the canvas by hand: dragging to pan and
// pinching to zoom. Pure, so it runs under Node; circuit-canvas.js feeds it
// screen points in pixels relative to the canvas.

// A finger has to travel this far (in pixels) before a touch on empty canvas
// counts as a pan, so a tap still starts a wire, adds a bend or clears the
// selection.
export const TOUCH_PAN_THRESHOLD = 8;

export function hasMovedEnough(start, current, threshold = TOUCH_PAN_THRESHOLD) {
    return Math.hypot(current.x - start.x, current.y - start.y) >= threshold;
}

// The pan that keeps the point grabbed at `start` under the pointer at `current`.
export function panCamera(startCamera, start, current) {
    return {
        panX: startCamera.panX + current.x - start.x,
        panY: startCamera.panY + current.y - start.y,
    };
}

// Two fingers that started at `from` ([a, b]) and are now at `to`: the zoom
// follows the change in distance between them, and the point of the circuit
// that was midway between the fingers stays midway between them, so the
// circuit also moves with both fingers.
export function pinchCamera(startCamera, from, to, { pixelsPerMillimetre, minZoom, maxZoom }) {
    const startDistance = distance(from[0], from[1]);
    const nowDistance = distance(to[0], to[1]);
    const ratio = startDistance > 0 && nowDistance > 0 ? nowDistance / startDistance : 1;
    const zoom = Math.min(maxZoom, Math.max(minZoom, startCamera.zoom * ratio));
    const startMid = midpoint(from[0], from[1]);
    const nowMid = midpoint(to[0], to[1]);
    const startScale = pixelsPerMillimetre * startCamera.zoom;
    const world = { x: (startMid.x - startCamera.panX) / startScale, y: (startMid.y - startCamera.panY) / startScale };
    const scale = pixelsPerMillimetre * zoom;
    return { zoom, panX: nowMid.x - world.x * scale, panY: nowMid.y - world.y * scale };
}

// Space pans only when it would not otherwise press a focused control or type.
export function spaceCanPan(target) {
    return !target?.matches?.('input, textarea, select, button, summary, a[href], [contenteditable="true"], [role="button"], [role="radio"], [role="checkbox"]');
}

function distance(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
}

function midpoint(a, b) {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
