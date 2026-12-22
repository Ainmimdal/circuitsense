import { getComponentDef } from '../component-library.js';
import { getSurfaceDefinition } from './breadboard.js';
import { rotatePoint } from './geometry.js';
import { ConnectivityResolver } from './connectivity.js';
import { handWiredProject } from './existing-wiring.js';
import { footprintsForComponent, getFootprintDefinition, projectFootprintPoint } from './footprints.js';
import { componentPinRef, connectionRefKey, resolveConnectionWorldPoint, surfaceHoleRef } from './model.js';
import { BreadboardSnapSolver, buildBreadboardHoleStates, firstIsolatedMount, HOLE_OCCUPANCY } from './placement.js';
import { componentRoutingObstacles, pinExitDirection } from './routing.js';

// Places parts on a breadboard the way a tidy hand-built circuit looks: legs in
// the half that faces the Arduino, bodies leaning away from it, each resistor
// beside its LED, and parts in the same order as the board pins they use.

const BODY_GAP = .6;
const EDGE_OVERHANG_COLUMNS = 3.2;
const FREE_HOLES_WANTED = 2;
const RESISTOR_LEAD_SPAN = 4;
const MOST_COVERED = .35;
const FULL_BOARD_OVERLAP = 60;

function stableCompare(a, b) {
    return String(a).localeCompare(String(b), undefined, { numeric: true });
}

const pointKey = point => `${Math.round(point.x * 100)},${Math.round(point.y * 100)}`;

function isBoard(component) {
    const definition = getComponentDef(component?.definitionId);
    return Boolean(definition?.autoWirePins || definition?.isBoard);
}

function isSupplyPin(pinId) {
    return /(GND|VSS|VCC|VDD|VIN|5V|3\.3V|3V3|IOREF)/i.test(String(pinId));
}

/** Part bodies in the board's own coordinates. */
function boardBodies(project, surface, components) {
    const ids = new Set(components.map(component => component.id));
    const flat = { ...project, surfaces: project.surfaces.map(item => (item.id === surface.id
        ? { ...item, transform: { x: 0, y: 0, rotation: 0 } } : item)) };
    return componentRoutingObstacles(flat, { margin: 0 }).filter(body => ids.has(body.id));
}

/** Component pins joined by the real circuit, as lists of two or more. */
export function componentPinNets(project) {
    return new ConnectivityResolver(project).nets()
        .map(net => net.filter(ref => ref.type === 'component-pin'))
        .filter(net => net.length > 1);
}

/** One line per net, so two arrangements can be checked for being the same circuit. */
export function circuitSignature(project) {
    const byId = new Map((project.components || []).map(component => [component.id, component]));
    const nameOf = ref => {
        const pins = getComponentDef(byId.get(ref.componentId)?.definitionId)?.autoWirePins;
        // Every GND pin of a board is the same point, so which one is used does not matter.
        return `${ref.componentId}.${(pins?.ground || []).includes(ref.pinId) ? 'GND' : ref.pinId}`;
    };
    const names = componentPinNets(project).map(net => new Set(net.map(nameOf)));
    for (let index = 0; index < names.length; index++) for (let other = names.length - 1; other > index; other--) {
        if (![...names[other]].some(name => names[index].has(name))) continue;
        for (const name of names[other]) names[index].add(name);
        names.splice(other, 1);
    }
    return names.map(net => [...net].sort().join(' ')).sort().join('\n');
}

function transformedBody(footprint, anchor, rotation, at) {
    const bounds = footprint.routingBounds || { x: 0, y: 0, width: 0, height: 0 };
    const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([right, down]) => rotatePoint({
        x: bounds.x + bounds.width * right - anchor.x, y: bounds.y + bounds.height * down - anchor.y,
    }, rotation));
    return {
        left: at.x + Math.min(...corners.map(point => point.x)), right: at.x + Math.max(...corners.map(point => point.x)),
        top: at.y + Math.min(...corners.map(point => point.y)), bottom: at.y + Math.max(...corners.map(point => point.y)),
    };
}

function overlapArea(a, b, gap) {
    const width = Math.min(a.right, b.right) - Math.max(a.left, b.left) + gap;
    const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) + gap;
    return width > 0 && height > 0 ? Math.max(.01, width) * height : 0;
}

function groupByColumn(holes) {
    const columns = new Map();
    for (const hole of holes) columns.set(hole.column, [...(columns.get(hole.column) || []), hole]);
    return columns;
}

/** Everything placement needs to know about one board, in its own coordinates. */
function boardGrid(surface, facing) {
    const definition = getSurfaceDefinition(surface);
    const terminals = definition.holes.filter(hole => hole.zone === 'terminal');
    const bank = facing === 'down' ? 'lower' : 'upper';
    const rows = [...new Set(terminals.filter(hole => hole.bank === bank).map(hole => hole.row))].sort();
    // Row 0 is beside the middle gap, row 4 is at the edge that faces the Arduino.
    const depthOf = hole => (facing === 'down' ? rows.indexOf(hole.row) : rows.length - 1 - rows.indexOf(hole.row));
    return {
        surface, definition, facing, bank, depthOf,
        holeAt: new Map(terminals.map(hole => [pointKey(hole), hole])),
        byColumn: groupByColumn(terminals), columns: definition.columns,
        left: Math.min(...terminals.map(hole => hole.x)), right: Math.max(...terminals.map(hole => hole.x)),
    };
}

/** Every way to plug a part in with its leftmost leg in one column. */
function mountsAt(grid, component, column, used, span = null) {
    const own = getFootprintDefinition(component.footprintId);
    const variants = own?.placementMode === 'breadboard-rigid' && component.definitionId !== 'resistor' ? [own]
        : footprintsForComponent(component.definitionId).filter(footprint => footprint.placementMode === 'breadboard-rigid');
    const mounts = [];
    for (const footprint of variants) for (const rotation of footprint.validRotations) {
        const anchor = projectFootprintPoint(footprint, footprint.pins.find(pin => pin.pinId === footprint.anchorPinId));
        const leads = footprint.pins.filter(pin => pin.mount === 'breadboard-hole').map(pin => {
            const point = projectFootprintPoint(footprint, pin);
            return { pinId: pin.pinId, ...rotatePoint({ x: point.x - anchor.x, y: point.y - anchor.y }, rotation) };
        });
        if (!leads.length) continue;
        const from = Math.min(...leads.map(lead => lead.x)), to = Math.max(...leads.map(lead => lead.x));
        if (span !== null && Math.abs(to - from - span * grid.definition.pitch) > .01) continue;
        const anchorColumn = column + Math.round(-from / grid.definition.pitch);
        for (const anchorHole of grid.byColumn.get(anchorColumn) || []) {
            const holes = leads.map(lead => ({ pinId: lead.pinId,
                hole: grid.holeAt.get(pointKey({ x: anchorHole.x + lead.x, y: anchorHole.y + lead.y })) }));
            if (holes.some(({ hole }) => !hole || used.holes.has(hole.id))) continue;
            const strips = holes.map(({ hole }) => hole.electricalGroup);
            if (new Set(strips).size !== strips.length) continue;
            if (footprint.requiresTrench && new Set(holes.map(({ hole }) => hole.bank)).size < 2) continue;
            const body = transformedBody(footprint, anchor, rotation, anchorHole);
            mounts.push({ component, footprint, rotation, holes, strips, body });
        }
    }
    return mounts;
}

const holeIsUnder = (hole, body) => hole.x > body.left && hole.x < body.right && hole.y > body.top && hole.y < body.bottom;

/** How easy a mount is to wire from the side that faces the Arduino. Null when it is not. */
function ownerMountCost(grid, mount, wiredPins, extraPerPin) {
    const { component, footprint, holes, body } = mount;
    const groups = footprint.internalNets?.length ? footprint.internalNets.map(net => net.pins)
        : getComponentDef(component.definitionId)?.pinGroups || [];
    const terminals = new Map();
    for (const { pinId, hole } of holes) {
        const key = groups.findIndex(group => group.includes(pinId));
        const name = key < 0 ? pinId : `group-${key}`;
        if (!terminals.has(name)) terminals.set(name, { pinIds: [], reach: 0 });
        const terminal = terminals.get(name);
        terminal.pinIds.push(pinId);
        if (hole.bank !== grid.bank) continue;
        // Holes of the strip between this leg and the Arduino that nothing covers.
        const open = grid.definition.getGroupHoles(hole.electricalGroup).map(id => grid.definition.getHole(id))
            .filter(other => grid.depthOf(other) > grid.depthOf(hole) && !holeIsUnder(other, body)).length;
        terminal.reach = Math.max(terminal.reach, open);
    }
    // A body that hangs over the side the wires come from hides the holes they need.
    const legs = holes.map(({ hole }) => hole.y);
    const [above, below] = [Math.min(...legs) - body.top, body.bottom - Math.max(...legs)];
    if (grid.facing === 'down' ? below > above + 1 : above > below + 1) return null;
    let cost = 0;
    for (const { pinIds, reach } of terminals.values()) {
        const wants = pinIds.some(pinId => wiredPins.has(pinId)) ? FREE_HOLES_WANTED : 0;
        const extra = pinIds.reduce((total, pinId) => total + (extraPerPin.get(pinId) || 0), 0);
        if (wants && !reach) return null;
        cost += Math.max(0, wants + extra - reach) * 20;
    }
    // Turning a part round for nothing makes it harder to recognise.
    if (mount.rotation !== (component.placement?.rotation || 0)) cost += 1.5;
    const facingLegs = holes.filter(({ hole }) => hole.bank === grid.bank);
    cost += facingLegs.length ? Math.min(...facingLegs.map(({ hole }) => grid.depthOf(hole))) * 2 : 60;
    return cost;
}

function bodyCost(grid, body, used, tolerance) {
    const overhang = Math.max(0, grid.left - body.left, body.right - grid.right) / grid.definition.pitch;
    if (overhang > EDGE_OVERHANG_COLUMNS) return null;
    let area = 0;
    for (const other of used.bodies) {
        const shared = overlapArea(body, other, BODY_GAP);
        if (shared && !tolerance) return null;
        // Leaning over a neighbour is fine on a full board, hiding it is not.
        const smaller = Math.min(...[body, other].map(box => (box.right - box.left) * (box.bottom - box.top)));
        if (shared > smaller * MOST_COVERED) return null;
        area += shared;
    }
    return area > tolerance ? null : area * .5;
}

/** Put a part's resistors beside it, one leg in the same strip as the pin they serve. */
function seriesMounts(grid, owner, series, used, minColumn, tolerance) {
    let best = null;
    const ownerColumns = owner.holes.map(({ hole }) => hole.column);
    const search = (index, chosen, cost) => {
        if (best && cost >= best.cost) return;
        if (index === series.length) { best = { mounts: chosen, cost }; return; }
        const { component, ownerPin, nearPin, farPin } = series[index];
        const ownerHole = owner.holes.find(({ pinId, hole }) => pinId === ownerPin && hole.bank === grid.bank)?.hole;
        if (!ownerHole) return;
        const occupied = {
            holes: new Set([...used.holes, ...[owner, ...chosen].flatMap(mount => mount.holes.map(({ hole }) => hole.id))]),
            bodies: [...used.bodies, owner.body, ...chosen.map(mount => mount.body)],
        };
        const strips = new Set([...used.strips, ...[owner, ...chosen].flatMap(mount => mount.strips)]);
        const options = [];
        for (let span = 3; span <= 8; span++) for (const side of [1, -1]) {
            const farColumn = ownerHole.column + side * span;
            if (farColumn < minColumn || farColumn > grid.columns) continue;
            for (const mount of mountsAt(grid, component, Math.min(farColumn, ownerHole.column), occupied, span)) {
                const near = mount.holes.find(item => item.pinId === nearPin)?.hole;
                const far = mount.holes.find(item => item.pinId === farPin)?.hole;
                if (near?.electricalGroup !== ownerHole.electricalGroup || far?.column !== farColumn) continue;
                if (strips.has(far.electricalGroup) || grid.depthOf(near) <= grid.depthOf(ownerHole)) continue;
                const body = bodyCost(grid, mount.body, occupied, tolerance);
                if (body === null) continue;
                // Reaching past the part's other legs is legal but harder to read.
                const passed = ownerColumns.filter(column => (column - ownerHole.column) * side > 0).length;
                // The outermost row stays free for the wires.
                const row = [40, 4, 0, 1, 40][grid.depthOf(near)];
                options.push({ mount, cost: body + row + passed * 4 + Math.abs(span - RESISTOR_LEAD_SPAN) * 3 + Number(side < 0) });
            }
        }
        options.sort((a, b) => a.cost - b.cost);
        for (const option of options.slice(0, 8)) search(index + 1, [...chosen, option.mount], cost + option.cost);
    };
    search(0, [], 0);
    return best;
}

function blockAt(grid, block, column, used, minColumn, tolerance) {
    let best = null;
    const extra = new Map();
    for (const item of block.series) extra.set(item.ownerPin, (extra.get(item.ownerPin) || 0) + 1);
    for (const mount of mountsAt(grid, block.owner, column, used)) {
        if (mount.strips.some(strip => used.strips.has(strip))) continue;
        const reach = ownerMountCost(grid, mount, block.wiredPins, extra);
        const body = bodyCost(grid, mount.body, used, tolerance);
        if (reach === null || body === null) continue;
        const series = seriesMounts(grid, mount, block.series, used, minColumn, tolerance);
        if (!series) continue;
        const cost = reach + body + series.cost;
        if (!best || cost < best.cost) best = { cost, mounts: [mount, ...series.mounts] };
    }
    return best;
}

function packBlocks(grid, blocks, blocked, { gap, tolerance, start }) {
    const used = { holes: new Set(blocked.holes), strips: new Set(blocked.strips), bodies: [...blocked.bodies] };
    const placed = [];
    let minColumn = start;
    for (const block of blocks) {
        let found = null;
        for (let column = minColumn; column <= grid.columns && !found; column++) {
            found = blockAt(grid, block, column, used, minColumn, tolerance);
        }
        if (!found) return null;
        for (const mount of found.mounts) {
            for (const { hole } of mount.holes) used.holes.add(hole.id);
            for (const strip of mount.strips) used.strips.add(strip);
            used.bodies.push(mount.body);
            placed.push(mount);
        }
        minColumn = Math.max(...found.mounts.flatMap(mount => mount.holes.map(({ hole }) => hole.column))) + 1 + gap;
    }
    return placed;
}

/** Where a board pin's wire comes up to the breadboard, seen along the board. */
export function approachX(project, controller, body, pinId, facing) {
    const ref = componentPinRef(controller.id, pinId);
    const point = resolveConnectionWorldPoint(project, ref);
    if (!point || !body) return null;
    if (pinExitDirection(project, ref) === (facing === 'down' ? 'up' : 'down')) return { x: point.x, direct: true };
    // Pins on the far side go round the nearer end, the outermost pin first.
    const centre = (body.left + body.right) / 2;
    return { x: point.x >= centre ? body.right + 10 + (body.right - point.x) : body.left - 10 - (point.x - body.left), direct: false };
}

/** Group mounted parts into a main part plus the resistors that belong beside it. */
function buildBlocks(project, components, nets, controller, facing) {
    const mounted = new Map(components.map(component => [component.id, component]));
    const body = componentRoutingObstacles(project, { margin: 0 }).find(item => item.id === controller?.id);
    const netsOf = (componentId, pinId) => nets.filter(net => net.some(ref => ref.componentId === componentId && ref.pinId === pinId));
    const blocks = new Map(components.filter(component => component.definitionId !== 'resistor')
        .map(component => [component.id, { owner: component, series: [] }]));
    for (const resistor of components.filter(component => component.definitionId === 'resistor')) {
        const joins = ['1', '2'].flatMap(nearPin => netsOf(resistor.id, nearPin).flatMap(net => net
            .filter(ref => blocks.has(ref.componentId))
            .map(ref => ({ net, nearPin, farPin: nearPin === '1' ? '2' : '1', ownerPin: ref.pinId, ownerId: ref.componentId,
                supply: net.some(other => isBoard(project.components.find(item => item.id === other.componentId)) && isSupplyPin(other.pinId)) }))))
            .sort((a, b) => Number(a.supply) - Number(b.supply) || a.net.length - b.net.length ||
                stableCompare(a.ownerId, b.ownerId) || stableCompare(a.ownerPin, b.ownerPin));
        const join = joins.find(item => !item.supply && !blocks.get(item.ownerId).series.some(other => other.ownerPin === item.ownerPin));
        if (join) blocks.get(join.ownerId).series.push({ component: resistor, ...join });
        else blocks.set(resistor.id, { owner: resistor, series: [] });
    }
    return [...blocks.values()].map(block => {
        const members = new Set([block.owner.id, ...block.series.map(item => item.component.id)]);
        const memberNets = nets.filter(net => net.some(ref => members.has(ref.componentId)));
        const approaches = memberNets.flatMap(net => net.filter(ref => ref.componentId === controller?.id && !isSupplyPin(ref.pinId)))
            .map(ref => approachX(project, controller, body, ref.pinId, facing)).filter(Boolean);
        return {
            ...block,
            wiredPins: new Set(memberNets.flatMap(net => net.filter(ref => ref.componentId === block.owner.id).map(ref => ref.pinId))),
            order: approaches.length ? approaches.reduce((total, item) => total + item.x, 0) / approaches.length
                : memberNets.length ? Number.MAX_SAFE_INTEGER / 2 : Number.MAX_SAFE_INTEGER,
        };
    }).sort((a, b) => a.order - b.order || stableCompare(a.owner.id, b.owner.id));
}

/**
 * Take out the wires that only make sense where the parts are now. The ones
 * from the board to a power rail stay, and so does anything the student wired
 * somewhere else.
 */
function releaseWires(project, surface, movingIds) {
    const definition = getSurfaceDefinition(surface);
    const strips = new Set(project.components.filter(component => movingIds.has(component.id))
        .flatMap(component => Object.values(component.placement.bindings).map(holeId => definition.getHole(holeId).electricalGroup)));
    const stripOf = ref => {
        if (ref.type !== 'surface-hole' || ref.surfaceId !== surface.id) return null;
        const hole = definition.getHole(ref.holeId);
        return hole?.zone === 'terminal' ? hole.electricalGroup : null;
    };
    const touches = wire => [wire.from, wire.to].some(ref =>
        (ref.type === 'component-pin' && movingIds.has(ref.componentId)) || strips.has(stripOf(ref)));
    const released = new Set();
    for (let changed = true; changed;) {
        changed = false;
        for (const wire of project.wires) {
            if (released.has(wire) || !touches(wire)) continue;
            released.add(wire);
            changed = true;
            for (const ref of [wire.from, wire.to]) if (stripOf(ref)) strips.add(stripOf(ref));
        }
    }
    project.wires = project.wires.filter(wire => !released.has(wire));
    return [...released].filter(wire => !wire.properties?.generated);
}

/** The student's own connections as pin-to-pin links, ready to be wired again. */
function handLinks(project, released) {
    const connectivity = new ConnectivityResolver(handWiredProject(project));
    const links = [];
    for (const net of componentPinNets(handWiredProject(project))) {
        const wires = released.filter(wire => connectivity.areConnected(wire.from, net[0]));
        for (let index = 1; index < net.length; index++) links.push({
            id: `hand-link:${connectionRefKey(net[0])}:${connectionRefKey(net[index])}`,
            from: { componentId: net[0].componentId, pinId: net[0].pinId },
            to: { componentId: net[index].componentId, pinId: net[index].pinId },
            hand: true, wireIds: wires.map(wire => wire.id), color: wires[0]?.color,
        });
    }
    return links;
}

/**
 * Rearrange the parts plugged into one board. Changes `project` in place and
 * returns the links that have to be wired again, or null when the parts do not
 * fit this way. Wiring them is the caller's job.
 */
export function arrangeBreadboardParts(project, surface, { controller, facing = 'down', gap = 1, tolerance = 0, nets, reverse = false } = {}) {
    if (!getSurfaceDefinition(surface)) return null;
    const components = project.components.filter(component => component.placement?.type === 'surface' &&
        component.placement.surfaceId === surface.id && !isBoard(component));
    if (!components.length) return null;
    // An Arduino Nano sits in the breadboard itself: it stays, and the parts go beside it.
    const pluggedIn = project.components.filter(component => isBoard(component) &&
        component.placement?.type === 'surface' && component.placement.surfaceId === surface.id);
    const movingIds = new Set(components.map(component => component.id));
    const before = { ...project, wires: [...project.wires] };
    const released = releaseWires(project, surface, movingIds);
    const links = handLinks(before, released);

    const grid = boardGrid(surface, facing);
    const states = [...buildBreadboardHoleStates({ ...handWiredProject(project), components: project.components }, { excludeComponentIds: [...movingIds] }).values()]
        .filter(state => state.surfaceId === surface.id && state.state !== HOLE_OCCUPANCY.FREE);
    const blocked = {
        holes: new Set(states.map(state => state.holeId)),
        strips: new Set(states.map(state => state.electricalGroup).filter(group => !group.startsWith('rail'))),
        bodies: boardBodies(project, surface, pluggedIn),
    };
    const firstColumn = 1 + Math.max(0, ...pluggedIn.flatMap(component =>
        Object.values(component.placement.bindings).map(holeId => grid.definition.getHole(holeId).column)));
    const blocks = buildBlocks(project, components, nets, controller, facing);
    if (reverse) blocks.sort((a, b) => a.owner.definitionId === b.owner.definitionId ? 0 : bodyWidth(a) - bodyWidth(b));
    const first = packBlocks(grid, blocks, blocked, { gap, tolerance, start: firstColumn });
    if (!first) return null;
    const columns = first.flatMap(mount => mount.holes.map(({ hole }) => hole.column));
    const spare = grid.columns - (Math.max(...columns) - Math.min(...columns) + 1);
    const centred = !pluggedIn.length && packBlocks(grid, blocks, blocked, { gap, tolerance, start: Math.floor(spare / 2) + 1 });
    for (const mount of centred || first) {
        mount.component.footprintId = mount.footprint.id;
        mount.component.placement = {
            type: 'surface', surfaceId: surface.id, rotation: mount.rotation,
            bindings: Object.fromEntries(mount.holes.map(({ pinId, hole }) => [pinId, hole.id])),
        };
    }
    return links;
}

function bodyWidth(block) {
    const bounds = getFootprintDefinition(block.owner.footprintId)?.routingBounds;
    return Number(bounds?.width || 0);
}

/** How far to slide a board so its strips line up with the board pins they are wired to. */
export function boardAlignment(project, surface, controller, facing, nets) {
    const definition = getSurfaceDefinition(surface);
    const body = componentRoutingObstacles(project, { margin: 0 }).find(item => item.id === controller.id);
    const offsets = [];
    for (const net of nets) {
        const pins = net.filter(ref => ref.componentId === controller.id && !isSupplyPin(ref.pinId))
            .map(ref => approachX(project, controller, body, ref.pinId, facing)).filter(item => item?.direct);
        const columns = net.map(ref => project.components.find(component => component.id === ref.componentId)?.placement)
            .map((placement, index) => (placement?.type === 'surface' && placement.surfaceId === surface.id
                ? definition.getHole(placement.bindings[net[index].pinId]) : null)).filter(Boolean);
        for (const pin of pins) if (columns.length) offsets.push(pin.x - columns[0].x);
    }
    if (!offsets.length) return null;
    offsets.sort((a, b) => a - b);
    const middle = Math.floor(offsets.length / 2);
    return offsets.length % 2 ? offsets[middle] : (offsets[middle - 1] + offsets[middle]) / 2;
}

/** Stand-ins for the resistors a part will need, only used to keep space free. */
function resistorRoom(component) {
    const definition = getComponentDef(component.definitionId);
    if (!definition?.needsResistor) return [];
    return Object.entries(definition.autoWire || {}).filter(([, type]) => !['VCC', 'GND'].includes(type))
        .map(([ownerPin]) => ({ ownerPin, nearPin: '2', farPin: '1',
            component: { id: `room:${component.id}:${ownerPin}`, definitionId: 'resistor', footprintId: 'axial-4' } }));
}

/** Mark the room beside LEDs that are not wired yet as taken, so the next part leaves it free. */
function reserveResistorRoom(project, surface, grid, used, states) {
    for (const component of project.components) {
        if (component.placement?.type !== 'surface' || component.placement.surfaceId !== surface.id) continue;
        const holes = Object.entries(component.placement.bindings).map(([pinId, holeId]) => ({ pinId, hole: grid.definition.getHole(holeId) }));
        const occupied = hole => states.filter(state => state.electricalGroup === hole.electricalGroup).length;
        const series = resistorRoom(component).filter(({ ownerPin }) => holes.some(({ pinId, hole }) => pinId === ownerPin && occupied(hole) === 1));
        const body = used.bodies.find(item => item.id === component.id);
        if (!series.length || !body) continue;
        const others = { ...used, bodies: used.bodies.filter(item => item !== body) };
        const owner = { component, holes, strips: holes.map(({ hole }) => hole.electricalGroup), body };
        for (const mount of seriesMounts(grid, owner, series, others, 1, 0)?.mounts || []) {
            for (const strip of mount.strips) used.strips.add(strip);
            for (const { hole } of mount.holes) used.holes.add(hole.id);
            used.bodies.push(mount.body);
        }
    }
}

/**
 * A roomy spot for a part that was just added: legs in the half that faces the
 * Arduino, nothing underneath or beside it touched, and space for the resistor
 * an LED will need. Null when the board is too full for that.
 */
function roomyMount(project, component, surface) {
    if (!getSurfaceDefinition(surface)) return null;
    const grid = boardGrid(surface, 'down');
    const states = [...buildBreadboardHoleStates(project, { excludeComponentId: component.id }).values()]
        .filter(state => state.surfaceId === surface.id && state.state !== HOLE_OCCUPANCY.FREE);
    const used = {
        holes: new Set(states.map(state => state.holeId)),
        strips: new Set(states.map(state => state.electricalGroup)),
        bodies: boardBodies(project, surface, project.components.filter(item => item.id !== component.id &&
            item.placement?.type === 'surface' && item.placement.surfaceId === surface.id)),
    };
    reserveResistorRoom(project, surface, grid, used, states);
    const wiredPins = new Set((getFootprintDefinition(component.footprintId)?.pins || []).map(pin => pin.pinId));
    const block = { owner: component, series: resistorRoom(component), wiredPins };
    // To the right of what is there already, like reading, then any gap that is left.
    const taken = [...used.holes].map(holeId => grid.definition.getHole(holeId)).filter(hole => hole.zone === 'terminal');
    const next = Math.max(0, ...taken.map(hole => hole.column)) + 2;
    const columns = Array.from({ length: grid.columns }, (_, index) => index + 1);
    const tries = [...columns.filter(column => column >= next).map(column => [column, next, 0]),
        ...columns.slice(1).map(column => [column, 1, 0]), ...columns.slice(1).map(column => [column, 1, FULL_BOARD_OVERLAP])];
    for (const [column, minColumn, tolerance] of tries) {
        const mount = blockAt(grid, block, column, used, minColumn, tolerance)?.mounts[0];
        if (mount) return {
            valid: true, surfaceId: surface.id, footprintId: mount.footprint.id, rotation: mount.rotation,
            anchorHoleId: mount.holes.find(({ pinId }) => pinId === mount.footprint.anchorPinId).hole.id,
            bindings: Object.fromEntries(mount.holes.map(({ pinId, hole }) => [pinId, hole.id])),
        };
    }
    return null;
}

/** Where a newly added part goes: a roomy spot, else any spot on strips nothing uses yet, else null. */
export function newPartMount(project, component, surface, solver = new BreadboardSnapSolver()) {
    const roomy = roomyMount(project, component, surface);
    return roomy && solver.validateCandidate(project, component, roomy) ? roomy
        : firstIsolatedMount(project, component, surface, solver);
}

const FREE_PART_GAP = 8;

/** The first clear place for a loose part, from `start` downwards, so it never lands on the Arduino. */
export function clearFreePosition(project, component, start) {
    const bounds = getFootprintDefinition(component.footprintId)?.routingBounds;
    if (!bounds?.width) return start;
    const taken = [
        ...componentRoutingObstacles({ ...project, components: project.components.filter(item => item.id !== component.id) }, { margin: 0 }),
        ...project.surfaces.filter(surface => getSurfaceDefinition(surface)).map(surface => {
            const { width, height } = getSurfaceDefinition(surface);
            return { left: surface.transform.x, top: surface.transform.y,
                right: surface.transform.x + width, bottom: surface.transform.y + height };
        }),
    ];
    const at = { ...start };
    for (let tries = 0; tries <= taken.length; tries++) {
        const box = { left: at.x + bounds.x, right: at.x + bounds.x + bounds.width,
            top: at.y + bounds.y, bottom: at.y + bounds.y + bounds.height };
        const hits = taken.filter(other => overlapArea(box, other, FREE_PART_GAP - .01));
        if (!hits.length) return at;
        at.y = Math.max(...hits.map(other => other.bottom)) + FREE_PART_GAP - bounds.y;
    }
    return at;
}
