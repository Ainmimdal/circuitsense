import { ConnectivityResolver } from './connectivity.js';
import { componentPinRef, componentWorldTransform, resolveConnectionWorldPoint, surfaceHoleRef } from './model.js';
import { getSurfaceDefinition } from './breadboard.js';
import { getFootprintDefinition } from './footprints.js';
import { applyTransform } from './geometry.js';
import { getComponentDef } from '../component-library.js';

// Step-by-step build guide generated from a finished schema-4 project:
// breadboards, then boards, then parts, then power, ground and signal wires.

const WIRE_ORDER = { power: 0, ground: 1, signal: 2 };
const RAILS = { TP: 'top red + rail', TN: 'top blue − rail', BP: 'bottom red + rail', BN: 'bottom blue − rail' };
const PIN_NAMES = {
    led: { A: 'long leg', C: 'short leg' },
    'rgb-led': { COM: 'longest leg (common −)', R: 'red leg', G: 'green leg', B: 'blue leg' },
    buzzer: { 1: '+ leg', 2: '− leg' },
    potentiometer: { GND: 'left leg', SIG: 'middle leg', VCC: 'right leg' },
};

function componentById(project, componentId) {
    return project.components.find(item => item.id === componentId);
}

function partName(project, componentId) {
    const component = componentById(project, componentId);
    const definition = getComponentDef(component?.definitionId);
    const name = definition?.isBoard ? definition.name : String(definition?.name || componentId).split(' ')
        .map(word => (/^[A-Z0-9-]+$/.test(word) ? word : word.toLowerCase())).join(' ');
    const color = component?.definitionId === 'led' ? component.properties?.color : null;
    return color ? `${color} ${name}` : name;
}

function pinName(project, componentId, pinId) {
    const component = componentById(project, componentId);
    return PIN_NAMES[component?.definitionId]?.[pinId] || null;
}

function holeLabel(project, ref) {
    const prefix = String(ref.holeId).replace(/\d+$/, '');
    if (RAILS[prefix]) return `the ${RAILS[prefix]}`;
    const column = String(ref.holeId).replace(/^\D+/, '');
    const surface = project.surfaces.find(item => item.id === ref.surfaceId);
    const group = getSurfaceDefinition(surface)?.getHole(ref.holeId)?.electricalGroup;
    const occupant = project.components.find(component => component.placement?.type === 'surface'
        && component.placement.surfaceId === ref.surfaceId
        && Object.values(component.placement.bindings || {}).some(holeId =>
            getSurfaceDefinition(surface)?.getHole(holeId)?.electricalGroup === group));
    if (!occupant) return `column ${column}`;
    const occupantPin = Object.entries(occupant.placement.bindings)
        .find(([, holeId]) => getSurfaceDefinition(surface).getHole(holeId).electricalGroup === group)[0];
    const leg = pinName(project, occupant.id, occupantPin);
    return `column ${column} (the ${partName(project, occupant.id)}${leg ? `'s ${leg}` : ''})`;
}

function refLabel(project, ref) {
    if (ref?.type === 'surface-hole') return holeLabel(project, ref);
    const component = componentById(project, ref?.componentId);
    const pin = String(ref?.pinId).replace(/\.\d+$/, '');
    if (getComponentDef(component?.definitionId)?.isBoard) return `Arduino ${/^\d+$|^A\d$/.test(pin) ? 'pin ' : ''}${pin}`;
    // Either end of a resistor will do, so the title does not pick one.
    if (EITHER_WAY.has(component?.definitionId)) return `the ${partName(project, ref?.componentId)}`;
    const leg = pinName(project, ref?.componentId, ref?.pinId);
    return `the ${partName(project, ref?.componentId)}'s ${leg || `${pin} pin`}`;
}

function wireKind(resolver, wire) {
    const pins = resolver.netFor(wire.from)
        .filter(ref => ref.type === 'component-pin')
        .map(ref => String(ref.pinId).toUpperCase());
    if (pins.some(pin => /(^|[._-])(GND|VSS|DGND|AGND)($|[._-])/.test(pin))) return 'ground';
    if (pins.some(pin => /(^|[._-])(5V|3V3|3\.3V|VCC|VIN)($|[._-])/.test(pin))) return 'power';
    return 'signal';
}

// Explore steps: something to find on the real canvas (a breadboard hole of
// a kind) rather than something to build. A lesson lists them in `explore`;
// they come straight after the breadboard is on the canvas.
export function lessonSteps(target, lesson = null) {
    const steps = buildLessonSteps(target);
    const explore = (lesson?.explore || []).map(task => ({
        kind: 'explore', id: task.id, title: task.title, find: { ...task.find },
    }));
    if (!explore.length) return steps;
    const after = steps.findLastIndex(step => step.kind === 'surface') + 1;
    return [...steps.slice(0, after), ...explore, ...steps.slice(after)];
}

// Whether a hole the student pointed at is what an explore step asks for.
// `hole` is the surface definition's hole: zone, bank, row, polarity and so on.
export function exploreStepFound(step, hole) {
    if (step?.kind !== 'explore' || !hole) return false;
    return Object.entries(step.find || {}).every(([key, value]) => hole[key] === value);
}

export function buildLessonSteps(project) {
    const resolver = new ConnectivityResolver(project);
    const surfaces = (project.surfaces || []).map(surface => ({
        kind: 'surface', id: surface.id, title: 'Place the breadboard',
    }));
    const components = (project.components || []).map(component => ({
        kind: 'component',
        id: component.id,
        isBoard: Boolean(getComponentDef(component.definitionId)?.isBoard),
        title: `Place the ${partName(project, component.id)}`,
    }));
    const wires = (project.wires || []).map((wire, index) => ({
        kind: 'wire',
        id: wire.id,
        wireKind: wireKind(resolver, wire),
        index,
        color: wire.color,
        title: `Wire ${refLabel(project, wire.from)} to ${refLabel(project, wire.to)}`,
    }));
    components.sort((a, b) => Number(b.isBoard) - Number(a.isBoard));
    wires.sort((a, b) => WIRE_ORDER[a.wireKind] - WIRE_ORDER[b.wireKind] || a.index - b.index);
    return [...surfaces, ...components, ...wires].map(({ index, ...step }) => step);
}

function holeGroup(project, surfaceId, holeId) {
    const surface = project.surfaces.find(item => item.id === surfaceId);
    return getSurfaceDefinition(surface)?.getHole(holeId)?.electricalGroup ?? null;
}

// Pair each target item with an unclaimed current item of the same definition,
// first among those that pass `prefer`, so ids never need to match.
function pairByDefinition(wanted, available, prefer) {
    const pairs = new Map(), claimed = new Set();
    for (const strict of [true, false]) {
        for (const want of wanted) {
            if (pairs.has(want.id)) continue;
            const have = available.find(item => !claimed.has(item.id)
                && item.definitionId === want.definitionId && (!strict || prefer(want, item)));
            if (!have) continue;
            pairs.set(want.id, have);
            claimed.add(have.id);
        }
    }
    return pairs;
}

// Parts whose two legs are the same, so either way round is right.
const EITHER_WAY = new Set(['resistor', 'photoresistor', 'capacitor-ceramic']);

// The student's leg that stands in for the target's `pinId`: the other leg when a two-legged part is turned round.
function legFor(want, pinId, flipped) {
    if (!flipped) return pinId;
    const legs = want.placement?.bindings ? Object.keys(want.placement.bindings)
        : (getFootprintDefinition(want.footprintId)?.pins || []).map(item => item.pinId);
    return legs.find(id => id !== pinId);
}

// The target's [pinId, holeId] pairs whose leg is not in the right strip.
function misplacedLegs(target, current, surface, want, have, flipped = false) {
    return Object.entries(want.placement.bindings || {}).filter(([pinId, holeId]) => {
        const wantGroup = holeGroup(target, want.placement.surfaceId, holeId);
        return wantGroup === null || wantGroup !== holeGroup(current, surface?.id, have.placement.bindings?.[legFor(want, pinId, flipped)]);
    });
}

function isTurnedRound(target, current, surfaces, want, have) {
    const surface = surfaces.get(want.placement?.surfaceId);
    return EITHER_WAY.has(want.definitionId) && want.placement?.type === 'surface' && have.placement?.type === 'surface'
        && Boolean(surface) && misplacedLegs(target, current, surface, want, have, true).length === 0;
}

function stripKey(surfaceId, group) {
    return `${surfaceId}|${group}`;
}

// Whether any leg of a part other than `exceptId` sits in this strip.
function partLegIn(project, surfaceId, group, exceptId) {
    return (project.components || []).some(component => component.id !== exceptId
        && component.placement?.type === 'surface' && component.placement.surfaceId === surfaceId
        && Object.values(component.placement.bindings || {}).some(holeId => holeGroup(project, surfaceId, holeId) === group));
}

function wireEndIn(project, surfaceId, group) {
    return (project.wires || []).some(wire => [wire.from, wire.to].some(ref => ref?.type === 'surface-hole'
        && ref.surfaceId === surfaceId && holeGroup(project, surfaceId, ref.holeId) === group));
}

function rotationOf(placement) {
    return (((Number(placement?.rotation) || 0) % 360) + 360) % 360;
}

// A part mounted at another angle than the target (an LED pointing up rather
// than down) still counts when it is electrically the same: at least one leg
// stays in its own strip, legs share a strip only where the target's do, and
// each leg that moved left a strip no other part uses for a terminal strip the
// lesson leaves empty, so the wires the lesson adds there can follow it.
// Returns the moved strips (target strip key to the student's strip), or null.
function movedStrips(target, current, surfaces, want, have) {
    if (want.placement?.type !== 'surface' || have.placement?.type !== 'surface') return null;
    if (rotationOf(want.placement) === rotationOf(have.placement)) return null;
    const surface = surfaces.get(want.placement.surfaceId);
    if (!surface || have.placement.surfaceId !== surface.id) return null;
    const wantSurface = target.surfaces.find(item => item.id === want.placement.surfaceId);
    const legs = Object.entries(want.placement.bindings || {}).map(([pinId, holeId]) => ({
        want: getSurfaceDefinition(wantSurface)?.getHole(holeId),
        have: getSurfaceDefinition(surface)?.getHole(have.placement.bindings?.[pinId]),
    }));
    if (!legs.length || legs.some(leg => !leg.want || !leg.have)) return null;
    const sameStrip = (a, b, side) => a[side].electricalGroup === b[side].electricalGroup;
    if (legs.some(a => legs.some(b => sameStrip(a, b, 'want') !== sameStrip(a, b, 'have')))) return null;
    const moved = legs.filter(leg => leg.want.electricalGroup !== leg.have.electricalGroup);
    if (moved.length === legs.length) return null;
    const fits = moved.every(leg => leg.want.zone === 'terminal' && leg.have.zone === 'terminal'
        && !partLegIn(target, wantSurface.id, leg.want.electricalGroup, want.id)
        && !partLegIn(target, wantSurface.id, leg.have.electricalGroup, null)
        && !wireEndIn(target, wantSurface.id, leg.have.electricalGroup)
        && !partLegIn(current, surface.id, leg.have.electricalGroup, have.id));
    if (!fits) return null;
    return new Map(moved.map(leg => [stripKey(wantSurface.id, leg.want.electricalGroup), leg.have.electricalGroup]));
}

// A part counts when it sits in the same breadboard strips as the target,
// so any hole of the right strip is accepted. A part turned to another angle
// counts too when its legs still connect the same way (see movedStrips).
function inRightStrips(target, current, surfaces, want, have) {
    if (want.placement?.type !== 'surface') return true;
    const surface = surfaces.get(want.placement.surfaceId);
    if (!surface || have.placement?.type !== 'surface' || have.placement.surfaceId !== surface.id) return false;
    return misplacedLegs(target, current, surface, want, have).length === 0 || isTurnedRound(target, current, surfaces, want, have)
        || movedStrips(target, current, surfaces, want, have) !== null;
}

// Works on any build: the student's parts and breadboards are matched to the
// target by definition, not by id.
export function matchLessonBuild(target, current) {
    const surfaces = pairByDefinition(target.surfaces || [], current.surfaces || [], () => true);
    const components = pairByDefinition(target.components || [], current.components || [],
        (want, have) => inRightStrips(target, current, surfaces, want, have));
    // Target parts the student mounted the other way round, so wires to their legs follow.
    const turned = new Map((target.components || []).filter(want => components.has(want.id)
        && isTurnedRound(target, current, surfaces, want, components.get(want.id))).map(want => [want.id, want]));
    // Strips a part turned to another angle moved its legs to, so wires to those strips follow.
    const strips = new Map();
    for (const want of target.components || []) {
        const have = components.get(want.id);
        const surface = want.placement?.type === 'surface' && surfaces.get(want.placement.surfaceId);
        if (!have || !surface || misplacedLegs(target, current, surface, want, have).length === 0 || turned.has(want.id)) continue;
        for (const [key, group] of movedStrips(target, current, surfaces, want, have) || []) strips.set(key, group);
    }
    const resolver = new ConnectivityResolver(current);
    // A free-standing resistor wired up the other way round counts too, so later wires follow its legs.
    const partial = { surfaces, components, turned, strips };
    for (const want of target.components || []) {
        if (!components.has(want.id) || turned.has(want.id) || !EITHER_WAY.has(want.definitionId)
            || want.placement?.type === 'surface') continue;
        if (isWiredRound(target, want, components.get(want.id), partial, resolver)) turned.set(want.id, want);
    }
    return { surfaces, components, turned, strips, resolver };
}

// Whether the student's wires reach a free two-legged part's legs the other way
// round from the target's: more target wires land on the opposite leg than on the same one.
function isWiredRound(target, want, have, match, resolver) {
    let same = 0, opposite = 0;
    for (const wire of target.wires || []) {
        for (const [end, other] of [[wire.from, wire.to], [wire.to, wire.from]]) {
            if (end?.type !== 'component-pin' || end.componentId !== want.id) continue;
            const far = translateRef(other, match);
            if (!far) continue;
            if (resolver.areConnected(far, componentPinRef(have.id, end.pinId))) same += 1;
            else if (resolver.areConnected(far, componentPinRef(have.id, legFor(want, end.pinId, true)))) opposite += 1;
        }
    }
    return opposite > same;
}

// The hole of the student's strip that stands in for a target hole: the same
// row where the strip has one.
function movedHole(surface, holeId, group) {
    const definition = getSurfaceDefinition(surface);
    const holes = definition.getGroupHoles(group);
    const row = definition.getHole(holeId)?.row;
    return holes.find(id => definition.getHole(id).row === row) || holes[0];
}

function translateRef(ref, match) {
    if (ref?.type === 'surface-hole') {
        const surface = match.surfaces.get(ref.surfaceId);
        if (!surface) return null;
        const group = getSurfaceDefinition(surface)?.getHole(ref.holeId)?.electricalGroup;
        const moved = match.strips?.get(stripKey(ref.surfaceId, group));
        return surfaceHoleRef(surface.id, moved ? movedHole(surface, ref.holeId, moved) : ref.holeId);
    }
    const component = match.components.get(ref?.componentId);
    const turned = match.turned?.get(ref.componentId);
    return component ? componentPinRef(component.id, turned ? legFor(turned, ref.pinId, true) : ref.pinId) : null;
}

// The step's title for the student's build: when a part turned to another
// angle moved a strip this wire uses, the title names the strip the student has.
export function lessonStepTitle(step, target, current, match = matchLessonBuild(target, current)) {
    if (step.kind !== 'wire' || !match.strips?.size) return step.title;
    const wire = target.wires.find(item => item.id === step.id);
    const ends = [wire?.from, wire?.to];
    const moved = ends.some(ref => ref?.type === 'surface-hole'
        && match.strips.has(stripKey(ref.surfaceId, holeGroup(target, ref.surfaceId, ref.holeId))));
    const [from, to] = ends.map(ref => translateRef(ref, match));
    return moved && from && to ? `Wire ${refLabel(current, from)} to ${refLabel(current, to)}` : step.title;
}

export function isLessonStepComplete(step, target, current, match = matchLessonBuild(target, current)) {
    // Finding something on the canvas leaves no trace in the project; the guide ticks it off itself.
    if (step.kind === 'explore') return false;
    if (step.kind === 'surface') return match.surfaces.has(step.id);
    if (step.kind === 'component') {
        const want = target.components.find(item => item.id === step.id);
        const have = match.components.get(step.id);
        return Boolean(want && have) && inRightStrips(target, current, match.surfaces, want, have);
    }
    const wire = target.wires.find(item => item.id === step.id);
    const from = translateRef(wire?.from, match), to = translateRef(wire?.to, match);
    return Boolean(from && to) && match.resolver.areConnected(from, to);
}

// Index of the first unfinished step, or steps.length when the build is done.
export function lessonProgress(steps, target, current) {
    const match = matchLessonBuild(target, current);
    const index = steps.findIndex(step => !isLessonStepComplete(step, target, current, match));
    return index === -1 ? steps.length : index;
}

const DEFAULT_NOTES = {
    surface: 'The breadboard holds your parts. Each column of five holes is one connected strip.',
    board: 'The Arduino runs your code and powers the circuit.',
    power: 'Power wires carry 5 V. Red is the usual colour for them.',
    ground: 'Ground is the return path every circuit needs. Black is the usual colour.',
    signal: 'Signal wires carry information between the Arduino and a part.',
};

// One-line explanation of why the step matters.
export function lessonStepNote(step, target, notes = {}) {
    if (notes[step.id]) return notes[step.id];
    if (step.kind === 'surface') return DEFAULT_NOTES.surface;
    if (step.kind === 'wire') return DEFAULT_NOTES[step.wireKind];
    if (step.isBoard) return DEFAULT_NOTES.board;
    const component = componentById(target, step.id);
    const definition = getComponentDef(component?.definitionId);
    return definition?.beginnerNote || definition?.description || 'Place this part where the outline shows.';
}

function describeHole(holeId) {
    const prefix = String(holeId).replace(/\d+$/, '');
    if (RAILS[prefix]) return `on the ${RAILS[prefix]}`;
    const half = 'ABCDE'.includes(prefix) ? 'A to E' : 'F to J';
    return `in column ${String(holeId).replace(/^\D+/, '')} (any row ${half})`;
}

// A gentle nudge once the student has tried something, or null when the
// glowing outline already says everything.
export function lessonStepHint(step, target, current, match = matchLessonBuild(target, current)) {
    if (step.kind === 'component') {
        const want = componentById(target, step.id);
        const have = match.components.get(step.id);
        if (!want || !have || want.placement?.type !== 'surface') return null;
        if (have.placement?.type !== 'surface') {
            return `Drag the ${partName(target, step.id)} onto the breadboard so it snaps into the holes.`;
        }
        const surface = match.surfaces.get(want.placement.surfaceId);
        if (inRightStrips(target, current, match.surfaces, want, have)) return null;
        const wrongPin = misplacedLegs(target, current, surface, want, have)[0];
        if (!wrongPin) return null;
        const leg = pinName(target, step.id, wrongPin[0]) || `pin ${wrongPin[0]}`;
        return `Close! The ${leg} belongs ${describeHole(wrongPin[1])}. Rotate the part if it is the wrong way round.`;
    }
    if (step.kind === 'wire') return 'Click one end, then the other. A wire can land in any hole of the right strip.';
    return null;
}

// How far the student put the board from where the target has it, so parts
// that sit freely on the canvas (no breadboard) are shown next to their board.
function freeShift(target, current, match) {
    for (const want of target.components || []) {
        const have = match.components.get(want.id);
        if (!have || want.placement?.type !== 'free' || have.placement?.type !== 'free'
            || !getComponentDef(want.definitionId)?.isBoard) continue;
        return { x: have.placement.position.x - want.placement.position.x, y: have.placement.position.y - want.placement.position.y };
    }
    return { x: 0, y: 0 };
}

function shiftedPlacement(want, target, current, match) {
    const placement = structuredClone(want.placement);
    if (placement.type !== 'free' || getComponentDef(want.definitionId)?.isBoard) return placement;
    const shift = freeShift(target, current, match);
    placement.position = { x: placement.position.x + shift.x, y: placement.position.y + shift.y };
    return placement;
}

function ghostPoint(ref, target, current, match) {
    const translated = translateRef(ref, match);
    return (translated && resolveConnectionWorldPoint(current, translated)) || resolveConnectionWorldPoint(target, ref);
}

// What the canvas should draw for this step, in the student's coordinates.
export function lessonStepGhost(step, target, current, match = matchLessonBuild(target, current)) {
    if (step.kind === 'explore') return null;
    if (step.kind === 'surface') {
        const surface = target.surfaces.find(item => item.id === step.id);
        return surface ? { kind: 'surface', surface: structuredClone(surface) } : null;
    }
    if (step.kind === 'component') {
        const want = componentById(target, step.id);
        if (!want) return null;
        const component = structuredClone(want);
        component.id = `lesson-ghost:${want.id}`;
        const surface = want.placement?.type === 'surface' ? match.surfaces.get(want.placement.surfaceId) : null;
        if (want.placement?.type === 'free') component.placement = shiftedPlacement(want, target, current, match);
        if (surface) {
            component.placement.surfaceId = surface.id;
        } else if (want.placement?.type === 'surface') {
            const transform = componentWorldTransform(target, want);
            component.placement = { type: 'free', position: { x: transform.x, y: transform.y }, rotation: transform.rotation };
        }
        const holes = surface
            ? Object.values(want.placement.bindings || {}).map(holeId => ({ surfaceId: surface.id, holeId }))
            : [];
        return { kind: 'component', component, holes };
    }
    const wire = target.wires.find(item => item.id === step.id);
    if (!wire) return null;
    const from = ghostPoint(wire.from, target, current, match);
    const to = ghostPoint(wire.to, target, current, match);
    return from && to ? { kind: 'wire', from, to, color: wire.color || '#22d3ee' } : null;
}

// World rectangle around the finished circuit, so the camera can frame it.
export function lessonBounds(target, padding = 14) {
    const points = [];
    for (const surface of target.surfaces || []) {
        const definition = getSurfaceDefinition(surface);
        points.push(surface.transform, {
            x: surface.transform.x + (definition?.width || 0), y: surface.transform.y + (definition?.height || 0),
        });
    }
    for (const component of target.components || []) {
        const bounds = getFootprintDefinition(component.footprintId)?.routingBounds;
        if (!bounds) continue;
        const transform = componentWorldTransform(target, component);
        for (const corner of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
            points.push(applyTransform({ x: bounds.x + corner[0] * bounds.width, y: bounds.y + corner[1] * bounds.height }, transform));
        }
    }
    if (!points.length) return null;
    const xs = points.map(point => point.x), ys = points.map(point => point.y);
    const x = Math.min(...xs) - padding, y = Math.min(...ys) - padding;
    return { x, y, width: Math.max(...xs) + padding - x, height: Math.max(...ys) + padding - y };
}

// "Show me": a mutation that completes the step in the student's project.
// `ids` hands out fresh ids so the result matches a hand-built circuit.
export function lessonStepMutation(step, target, current, ids, match = matchLessonBuild(target, current)) {
    if (step.kind === 'explore') return null;
    if (step.kind === 'surface') {
        const surface = target.surfaces.find(item => item.id === step.id);
        return project => { project.surfaces.push({ ...structuredClone(surface), id: ids.surface() }); };
    }
    if (step.kind === 'component') {
        const want = componentById(target, step.id);
        const existing = match.components.get(step.id);
        const placement = shiftedPlacement(want, target, current, match);
        if (placement.type === 'surface') {
            const surface = match.surfaces.get(want.placement.surfaceId);
            if (!surface) return null;
            placement.surfaceId = surface.id;
        }
        return project => {
            const component = existing && project.components.find(item => item.id === existing.id);
            if (component) {
                component.footprintId = want.footprintId;
                component.placement = placement;
            } else {
                project.components.push({ ...structuredClone(want), id: ids.component(), placement });
            }
        };
    }
    const wire = target.wires.find(item => item.id === step.id);
    const from = translateRef(wire?.from, match), to = translateRef(wire?.to, match);
    if (!from || !to) return null;
    return project => {
        project.wires.push({ ...structuredClone(wire), id: ids.wire(), from, to, route: { mode: 'auto', waypoints: [] } });
    };
}

// The area a step is about, in millimetres, for a close-up picture: the part
// (or the two ends of the wire) with enough of its surroundings to find it.
export function lessonStepBounds(step, target) {
    let points = [];
    if (step.kind === 'wire') {
        const wire = target.wires.find(item => item.id === step.id);
        points = [wire?.from, wire?.to].map(ref => ref && resolveConnectionWorldPoint(target, ref)).filter(Boolean);
    } else if (step.kind === 'component') {
        const component = componentById(target, step.id);
        const box = component && getFootprintDefinition(component.footprintId)?.routingBounds;
        if (box) {
            const transform = componentWorldTransform(target, component);
            points = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => applyTransform({ x: box.x + u * box.width, y: box.y + v * box.height }, transform));
        }
    }
    if (!points.length) return lessonBounds(target);
    const xs = points.map(point => point.x), ys = points.map(point => point.y);
    // Never closer than a few columns, so the row letters and column numbers stay in view.
    const width = Math.max(Math.max(...xs) - Math.min(...xs) + 24, 48);
    const height = Math.max(Math.max(...ys) - Math.min(...ys) + 24, 34);
    return { x: (Math.min(...xs) + Math.max(...xs) - width) / 2, y: (Math.min(...ys) + Math.max(...ys) - height) / 2, width, height };
}
