// Colours for wires the student draws by hand, picked the way people wire a real
// breadboard: black for ground, red for power, and a fresh colour for each signal.
import { getSurfaceDefinition } from './breadboard.js';
import { inspectNetAt } from './net-inspector.js';

export const GROUND_WIRE_COLOR = '#111111';
export const POWER_WIRE_COLOR = '#ef4444';
// Twelve, so a circuit with up to twelve signal wires gives each its own colour (AW-08).
export const SIGNAL_WIRE_COLORS = Object.freeze(['#22d3ee', '#a78bfa', '#f59e0b', '#10b981', '#f472b6', '#60a5fa',
    '#84cc16', '#fb923c', '#2dd4bf', '#e879f9', '#facc15', '#94a3b8']);

// The choices the wire colour picker offers, with names a beginner knows.
export const WIRE_COLOR_CHOICES = Object.freeze([
    { value: GROUND_WIRE_COLOR, label: 'Black (ground)' },
    { value: POWER_WIRE_COLOR, label: 'Red (power)' },
    { value: '#22d3ee', label: 'Cyan' },
    { value: '#a78bfa', label: 'Purple' },
    { value: '#f59e0b', label: 'Orange' },
    { value: '#10b981', label: 'Green' },
    { value: '#f472b6', label: 'Pink' },
    { value: '#60a5fa', label: 'Blue' },
    { value: '#facc15', label: 'Yellow' },
    { value: '#f8fafc', label: 'White' },
].map(choice => Object.freeze(choice)));

export function pinDomain(pinId) {
    const pin = `.${String(pinId || '').toUpperCase()}.`;
    if (/[._-](GND|VSS|DGND|AGND)[._-]/.test(pin)) return 'ground';
    if (/[._-](5V|3V3|3\.3V|VCC|VDD|VIN|IOREF)[._-]/.test(pin)) return 'power';
    return null;
}

function railDomain(project, ref) {
    if (ref?.type !== 'surface-hole') return null;
    const surface = (project.surfaces || []).find(item => item.id === ref.surfaceId);
    const polarity = getSurfaceDefinition(surface)?.getHole(ref.holeId)?.polarity;
    return polarity === 'ground' || polarity === 'power' ? polarity : null;
}

function netInfo(project, ref) {
    const net = inspectNetAt(project, ref);
    const own = ref?.type === 'component-pin' ? pinDomain(ref.pinId) : null;
    const domains = new Set([own, ...(net?.terminals || []).map(terminal => pinDomain(terminal.pinId))].filter(Boolean));
    const domain = domains.has('ground') ? 'ground'
        : domains.has('power') ? 'power'
            : railDomain(project, ref)
                || (net?.holes || []).map(hole => railDomain(project, { type: 'surface-hole', ...hole })).find(Boolean)
                || null;
    return { domain, wireIds: net?.wireIds || [] };
}

// Colour for a new wire between two connection refs in `project` (before it is added):
// black for ground, red for power, the colour the net's other wires already have, or
// else a signal colour no wire uses yet, so each signal stands out (AW-08).
export function autoWireColor(project, from, to) {
    const ends = [netInfo(project, from), netInfo(project, to)];
    const domains = ends.map(end => end.domain);
    if (domains.includes('ground')) return GROUND_WIRE_COLOR;
    if (domains.includes('power')) return POWER_WIRE_COLOR;
    const wires = new Map((project.wires || []).map(wire => [wire.id, wire]));
    const netColor = ends.flatMap(end => end.wireIds).map(id => wires.get(id)?.color).find(Boolean);
    if (netColor) return netColor;
    const used = new Set((project.wires || []).map(wire => String(wire.color || '').toLowerCase()));
    const fresh = SIGNAL_WIRE_COLORS.find(color => !used.has(color));
    if (fresh) return fresh;
    const signalCount = (project.wires || []).filter(wire => SIGNAL_WIRE_COLORS.includes(String(wire.color || '').toLowerCase())).length;
    return SIGNAL_WIRE_COLORS[signalCount % SIGNAL_WIRE_COLORS.length];
}
