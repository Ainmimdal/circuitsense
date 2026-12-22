/**
 * Plans one circuit change for the AI assistant. The model says WHAT should
 * change ("an LED, its signal on pin 9"); this module works out HOW with the
 * same engines as the toolbar: free breadboard spots, Auto Wire for power,
 * ground and LED resistors, Auto Layout for a new circuit, and validation.
 *
 * Nothing is applied here. The result is a finished project plus a plain list of
 * what would change, so the student approves a plan that is known to work and
 * the whole change is one undo step. Pure, no DOM.
 */
import { getComponentDef, PIN } from '../component-library.js';
import { loadEditorPreferences } from '../core/editor-preferences.js';
import { bareLeds, canonicalLedColor, recommendedLedResistorOhms } from '../core/led-resistor.js';
import { pinCompatibility } from '../core/pin-capabilities.js';
import { describeAutomationFailure, planWiredProject } from '../physical/automation.js';
import { createHalfBreadboardSurface, getSurfaceDefinition } from '../physical/breadboard.js';
import { clearFreePosition, newPartMount } from '../physical/breadboard-layout.js';
import { deleteSelectionCommand, setComponentPropertyCommand } from '../physical/commands.js';
import { ConnectivityResolver } from '../physical/connectivity.js';
import { defaultFootprintForComponent } from '../physical/footprints.js';
import { componentPinRef, connectionRefKey, createComponentInstance } from '../physical/model.js';
import { buildBreadboardHoleStates, freeHoleInPinStrip } from '../physical/placement.js';
import { validatePhysicalProject } from '../physical/validation.js';
import { autoWireColor } from '../physical/wire-colors.js';
import {
    autoWireLeg, findBoardPin, findPartId, findPartPin, ioPins, isBreadboardName, isController, partName, pinNamesOf,
    shortPinList, signalPins, similarPartIds,
} from './part-names.js';

const MAX_NEW_PARTS = 24;
const MAX_WIRES = 48;
const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
// Parts with two alike legs: which leg is "the signal" is only a habit, so either may be asked for.
const TWO_LEGGED = new Set(['pushbutton', 'pushbutton-large', 'buzzer']);

/** A change that cannot be made, in words the model can act on. Nothing was changed. */
export class CircuitChangeError extends Error {
    constructor(message) {
        super(message);
        this.name = 'CircuitChangeError';
        this.code = 'CHANGE_NOT_POSSIBLE';
    }
}

const fail = message => { throw new CircuitChangeError(message); };

function list(value, name, max) {
    if (value === undefined || value === null || value === '') return [];
    const items = Array.isArray(value) ? value : [value];
    if (items.length > max) fail(`${name} takes at most ${max} items in one change.`);
    return items.filter(item => item !== null && item !== undefined && item !== '');
}

const pinRole = (component, pinId) => getComponentDef(component.definitionId)?.autoWire?.[pinId] || null;
const isSupplyRole = role => role === PIN.VCC || role === PIN.GND;

function supplyRoleOfBoardPin(board, pinId) {
    const catalog = getComponentDef(board.definitionId).autoWirePins;
    if (catalog.ground?.includes(pinId)) return PIN.GND;
    if (catalog.power?.includes(pinId)) return PIN.VCC;
    return null;
}

/** Every net as its component pins, with a lookup from a pin to the pins joined to it. */
function netReader(project) {
    const resolver = new ConnectivityResolver(project);
    const byRoot = new Map();
    for (const net of resolver.nets()) {
        const pins = net.filter(ref => ref.type === 'component-pin');
        if (pins.length) byRoot.set(resolver.graph.find(connectionRefKey(pins[0])), pins);
    }
    return (componentId, pinId) => byRoot.get(resolver.graph.find(connectionRefKey(componentPinRef(componentId, pinId)))) || [];
}

/** The board pin a part's pin reaches, straight or through one resistor: `{ board, pinId, through }` or null. */
export function boardPinOf(project, component, pinId, pinsWith = netReader(project)) {
    const byId = new Map(project.components.map(item => [item.id, item]));
    const boardOn = pins => pins.map(ref => ({ board: byId.get(ref.componentId), pinId: ref.pinId })).find(item => isController(item.board));
    const near = pinsWith(component.id, pinId);
    const direct = boardOn(near);
    if (direct) return { ...direct, through: null };
    for (const ref of near) {
        const resistor = byId.get(ref.componentId);
        if (resistor?.definitionId !== 'resistor' || resistor.id === component.id) continue;
        const far = boardOn(pinsWith(resistor.id, ref.pinId === '1' ? '2' : '1'));
        if (far) return { ...far, through: resistor };
    }
    return null;
}

/** The LED or display a resistor was added for by Elera, not by the student. */
function ownerOf(component) {
    const provenance = component.properties?.provenance;
    return (provenance?.kind === 'generated' ? provenance.ownerId : provenance?.protects) ?? null;
}

class ChangePlanner {
    constructor(project, { newWireId }) {
        this.before = project;
        this.draft = structuredClone(project);
        this.draft.properties ||= {};
        this.newWireId = newWireId;
        this.refs = new Map();
        this.added = [];
        this.notes = [];
        this.requested = new Map();
        this.toWire = new Set();
    }

    get boards() { return this.draft.components.filter(isController); }

    component(id) { return this.draft.components.find(component => component.id === id); }

    // ── Names ──────────────────────────────────────────
    instance(text, field) {
        const name = String(text ?? '').trim();
        const id = this.refs.get(name) || this.refs.get(name.toLowerCase()) || (this.component(name) ? name : null)
            || this.draft.components.find(component => component.id.toLowerCase() === name.toLowerCase())?.id;
        if (id) return this.component(id);
        // "the LED" is clear when there is one LED.
        const partId = findPartId(name);
        const alike = partId ? this.draft.components.filter(component => component.definitionId === partId) : [];
        if (alike.length === 1) return alike[0];
        const known = this.draft.components.map(component => `${component.id} (${partName(component)})`).join(', ') || 'none';
        return fail(`${field}: "${name}" is not a part in this circuit${alike.length > 1 ? ` (there are ${alike.length} of them, use the id)` : ''}. Parts: ${known}.`);
    }

    /** One end of a wire, "led1.A", "uno.9", "9" or just "led1". */
    end(text, field) {
        const value = String(text ?? '').trim();
        const names = [...this.refs.keys(), ...this.draft.components.map(component => component.id)].sort((a, b) => b.length - a.length);
        const owner = names.find(name => value === name || value.toLowerCase().startsWith(`${name.toLowerCase()}.`) || value.toLowerCase().startsWith(`${name.toLowerCase()} `));
        if (owner) return this.pin(this.instance(owner, field), value.slice(owner.length).replace(/^[.\s]+/, ''), field);
        // A bare pin such as "9" or "GND" belongs to the board.
        for (const board of this.boards) {
            const pinId = findBoardPin(board.definitionId, value);
            if (pinId) return { component: board, pinId };
        }
        const dot = value.indexOf('.');
        if (dot > 0) return this.pin(this.instance(value.slice(0, dot), field), value.slice(dot + 1), field);
        return this.pin(this.instance(value, field), '', field);
    }

    pin(component, name, field) {
        const pinId = isController(component) ? findBoardPin(component.definitionId, name) : findPartPin(component.definitionId, name);
        if (!pinId) fail(`${field}: ${component.id} (${partName(component)}) has no pin "${name}". Its pins: ${shortPinList(pinNamesOf(component.definitionId))}.`);
        return { component, pinId };
    }

    wire(item, field) {
        if (item && typeof item === 'object') return [this.end(item.from, field), this.end(item.to, field)];
        const parts = String(item).split(/\s+(?:to|and|with|->|=>|→|=|-|–|—)\s+|->|=>|→|\s*=\s*/i).filter(part => part.trim());
        if (parts.length !== 2) fail(`${field}: write a wire as "led1.A to uno.9", not "${item}".`);
        return parts.map(part => this.end(part, field));
    }

    // ── Steps ──────────────────────────────────────────
    remove(items) {
        const ids = new Set(items.map((item, index) => this.instance(item, `remove[${index}]`).id));
        // A resistor Elera added for an LED goes with the LED.
        for (const component of this.draft.components) {
            if (ids.has(ownerOf(component))) ids.add(component.id);
        }
        if (!ids.size) return;
        this.#unplugStrips([...ids]);
        deleteSelectionCommand({ componentIds: [...ids] }).apply(this.draft);
    }

    /** Take out wires that only led to these parts through the breadboard. */
    #unplugStrips(ids) {
        const leaving = new Set(ids);
        const groupsOf = component => {
            const definition = getSurfaceDefinition(this.draft.surfaces.find(surface => surface.id === component.placement?.surfaceId));
            return Object.values(component.placement?.bindings || {}).map(hole => `${component.placement.surfaceId}:${definition?.getHole(hole)?.electricalGroup}`);
        };
        const mounted = this.draft.components.filter(component => component.placement?.type === 'surface');
        const kept = new Set(mounted.filter(component => !leaving.has(component.id)).flatMap(groupsOf));
        const freed = new Set(mounted.filter(component => leaving.has(component.id)).flatMap(groupsOf).filter(group => !kept.has(group)));
        this.draft.wires = this.draft.wires.filter(wire => ![wire.from, wire.to].some(ref => {
            if (ref?.type !== 'surface-hole') return false;
            const definition = getSurfaceDefinition(this.draft.surfaces.find(surface => surface.id === ref.surfaceId));
            return freed.has(`${ref.surfaceId}:${definition?.getHole(ref.holeId)?.electricalGroup}`);
        }));
    }

    add(items) {
        const parts = [];
        for (const [index, item] of items.entries()) {
            const entry = typeof item === 'string' ? { part: item } : item;
            const name = String(entry.part ?? entry.component_id ?? '').trim();
            if (isBreadboardName(name)) {
                if (this.draft.surfaces.length) continue;
                this.draft.surfaces.push(createHalfBreadboardSurface());
                this.added.push('breadboard');
                continue;
            }
            const partId = findPartId(name);
            if (!partId) {
                const similar = similarPartIds(name);
                fail(`add[${index}]: Elera has no part called "${name}".${similar.length ? ` Closest: ${similar.join(', ')}.` : ''}`);
            }
            parts.push({ ...entry, partId });
        }
        // Boards first, so the parts have something to be wired to.
        parts.sort((a, b) => Number(Boolean(getComponentDef(b.partId).autoWirePins)) - Number(Boolean(getComponentDef(a.partId).autoWirePins)));
        for (const entry of parts) this.#addPart(entry);
    }

    #addPart({ partId, id, color, value, unwired }) {
        const ref = String(id || '').trim();
        const base = ID_PATTERN.test(ref) ? ref : partId.replace(/^(arduino|photoresistor|potentiometer)-?/, match => (match.startsWith('arduino') ? '' : match)).replace(/[^A-Za-z0-9]/g, '') || 'part';
        const taken = new Set(this.draft.components.map(component => component.id));
        let instanceId = ID_PATTERN.test(base) ? base : 'part';
        for (let number = 2; taken.has(instanceId); number++) instanceId = `${base.replace(/\d+$/, '')}${number}`;
        const board = this.draft.surfaces.find(getSurfaceDefinition);
        const size = board && getSurfaceDefinition(board);
        const component = createComponentInstance({
            id: instanceId, definitionId: partId, footprintId: defaultFootprintForComponent(partId).id,
            x: board ? board.transform.x + size.width + 18 : 25, y: board ? board.transform.y + 8 : 25,
            properties: { provenance: { kind: 'ai-placed' } },
        });
        if (color && partId === 'led') component.properties.color = canonicalLedColor(color);
        if (value && ['resistor'].includes(partId)) component.properties.value = String(value).replace(/\s*(ohms?|Ω)$/i, '');
        this.draft.components.push(component);
        const mount = getComponentDef(partId).breadboard?.mountable && !isController(component) &&
            this.draft.surfaces.filter(getSurfaceDefinition).map(surface => newPartMount(this.draft, component, surface)).find(Boolean);
        if (mount) {
            component.footprintId = mount.footprintId || component.footprintId;
            component.placement = { type: 'surface', surfaceId: mount.surfaceId, rotation: mount.rotation, bindings: structuredClone(mount.bindings) };
        } else {
            component.placement.position = clearFreePosition(this.draft, component, component.placement.position);
        }
        if (ref) this.refs.set(ref, instanceId);
        this.added.push(instanceId);
        if (!unwired && getComponentDef(partId).autoWire) this.toWire.add(instanceId);
    }

    /** A circuit needs a board; a beginner who asks for "an LED on pin 9" may not have added one yet. */
    ensureBoard(wanted) {
        if (this.boards.length || !wanted) return;
        const wiring = [...this.toWire];
        this.#addPart({ partId: 'arduino-uno', id: 'uno' });
        this.toWire = new Set(wiring);
        this.notes.push('I added an Arduino Uno because the circuit had no board.');
    }

    set(items) {
        for (const [index, item] of items.entries()) {
            const component = this.instance(item?.part ?? item?.id, `set[${index}]`);
            if (item.color && component.definitionId === 'led') setComponentPropertyCommand(component.id, 'color', item.color).apply(this.draft);
            else if (item.value) setComponentPropertyCommand(component.id, 'value', String(item.value).replace(/\s*(ohms?|Ω)$/i, '')).apply(this.draft);
            else fail(`set[${index}]: only an LED's color or a part's value can be set.`);
        }
    }

    disconnect(items) {
        for (const [index, item] of items.entries()) {
            const field = `disconnect[${index}]`;
            const isPair = item && typeof item === 'object' || /\s(?:to|and|from|->|→|-)\s|->|→/.test(String(item));
            const ends = isPair ? this.wire(String(item?.from ? `${item.from} to ${item.to}` : item).replace(/\sfrom\s/i, ' to '), field) : [this.end(item, field)];
            const target = ends.find(end => !isController(end.component)) || ends[0];
            this.#unplug(target.component, target.pinId);
        }
    }

    /** Take every wire off one leg, and the resistor Elera put in front of it. */
    #unplug(component, pinId) {
        const definition = getSurfaceDefinition(this.draft.surfaces.find(surface => surface.id === component.placement?.surfaceId));
        // Both legs on one side of a push button are the same point.
        const legs = (getComponentDef(component.definitionId).pinGroups || []).find(pins => pins.includes(pinId)) || [pinId];
        const groups = new Set(legs.map(leg => definition?.getHole(component.placement.bindings?.[leg])?.electricalGroup).filter(Boolean));
        const helpers = this.draft.components.filter(item => ownerOf(item) === component.id && netReader(this.draft)(component.id, pinId).some(ref => ref.componentId === item.id));
        this.draft.wires = this.draft.wires.filter(wire => ![wire.from, wire.to].some(ref =>
            (ref?.type === 'component-pin' && ref.componentId === component.id && legs.includes(ref.pinId)) ||
            (ref?.type === 'surface-hole' && ref.surfaceId === component.placement.surfaceId && groups.has(definition?.getHole(ref.holeId)?.electricalGroup))));
        this.draft.properties.netlistIntent = (this.draft.properties.netlistIntent || []).filter(edge =>
            ![edge.from, edge.to].some(ref => ref?.componentId === component.id && legs.includes(ref.pinId)));
        if (helpers.length) deleteSelectionCommand({ componentIds: helpers.map(item => item.id) }).apply(this.draft);
        this.toWire.delete(component.id);
    }

    connect(items) {
        let wires = items.map((item, index) => ({ field: `wires[${index}]`, ends: this.wire(item, `wires[${index}]`) }));
        this.#useBothSides(wires, items);
        wires = this.#dropLedResistors(wires);
        const asWritten = this.#wiredAsWritten(wires);
        this.#freeRewiredLegs(wires, asWritten);
        wires = this.#protectLeds(wires, asWritten);
        const byHand = [];
        for (const wire of wires) {
            const own = wire.ends.find(end => asWritten.has(end.component.id));
            if (own) this.toWire.delete(own.component.id);
            if (own || !this.#requestPin(wire)) byHand.push(wire);
        }
        this.#checkRequests();
        for (const wire of byHand) this.#wireByHand(wire);
        this.#finishSupplies(asWritten);
    }

    /**
     * "5V to the button, the button to the LED" means the two sides of the button. A model may
     * name no leg, or two legs that are on the same side (1.l and 1.r) and always joined.
     */
    #useBothSides(wires, items) {
        const names = items.flatMap(item => (item && typeof item === 'object' ? [item.from, item.to] : [String(item)]));
        for (const component of this.draft.components.filter(item => TWO_LEGGED.has(item.definitionId))) {
            const mine = wires.filter(wire => wire.ends.some(end => end.component === component));
            const ends = mine.flatMap(wire => wire.ends).filter(end => end.component === component);
            const named = names.some(name => String(name).toLowerCase().includes(`${component.id.toLowerCase()}.`));
            const side = end => autoWireLeg(component.definitionId, end.pinId);
            if (ends.length !== 2 || side(ends[0]) !== side(ends[1])) continue;
            const feeds = wire => wire.ends.some(end => isController(end.component) && supplyRoleOfBoardPin(end.component, end.pinId) !== PIN.GND);
            const inLine = mine.some(feeds) && mine.some(wire => this.#isSeriesLeg(wires, wire, component));
            if (named && !inLine) continue;
            ends[1].pinId = Object.keys(getComponentDef(component.definitionId).autoWire).find(pinId => pinId !== side(ends[0]));
        }
    }

    /**
     * Parts that are used in another circuit than the one Auto Wire makes, so they
     * are wired exactly as asked: a button on 5V or with its own resistor, or an
     * LED that is fed by a button, a transistor or a chip instead of a board pin.
     */
    #wiredAsWritten(wires) {
        const ids = new Set();
        for (const wire of wires) for (const { component, pinId } of wire.ends) {
            const definition = getComponentDef(component.definitionId);
            if (isController(component) || !definition.autoWire) continue;
            const board = wire.ends.find(end => isController(end.component));
            const own = TWO_LEGGED.has(component.definitionId) && (board
                ? supplyRoleOfBoardPin(board.component, board.pinId) === PIN.VCC
                : wire.ends.some(end => !TWO_LEGGED.has(end.component.definitionId)));
            // A shared supply says nothing about a part with more pins, such as a sensor.
            const counts = !isSupplyRole(pinRole(component, autoWireLeg(component.definitionId, pinId))) || Object.keys(definition.autoWire).length === 2;
            if (own || (counts && this.#isSeriesLeg(wires, wire, component))) ids.add(component.id);
        }
        return ids;
    }

    /** Whether this wire puts the part in line with another part, instead of side by side with it on the same pins. */
    #isSeriesLeg(wires, wire, component) {
        const farEnd = (item, near) => item.ends.find(end => end.component !== near);
        const mine = wire.ends.find(end => end.component === component);
        const next = farEnd(wire, component);
        if (!next || isController(next.component)) return false;
        const beyond = next.component.definitionId !== 'resistor' ? [next]
            : wires.filter(item => item !== wire && item.ends.some(end => end.component === next.component)).map(item => farEnd(item, next.component)).filter(Boolean);
        if (beyond.some(end => isController(end.component))) return false;
        const roleOf = end => pinRole(end.component, autoWireLeg(end.component.definitionId, end.pinId));
        const isInput = end => ['input', 'sensor'].includes(getComponentDef(end.component.definitionId).category);
        return beyond.some(end => {
            if (end.component === component) return false;
            const [here, there] = [roleOf(mine), roleOf(end)];
            if (!here || !there) return true;
            if (isSupplyRole(here) || isSupplyRole(there)) return here !== there;
            return isInput(mine) !== isInput(end);
        });
    }

    /** A leg that gets a new place in a series circuit first leaves the board pin it was on. */
    #freeRewiredLegs(wires, asWritten) {
        for (const id of asWritten) {
            const component = this.component(id);
            const definition = getComponentDef(component.definitionId);
            if (this.added.includes(id) || !(definition.needsResistor || TWO_LEGGED.has(component.definitionId))) continue;
            for (const wire of wires.filter(item => item.ends.some(end => end.component === component))) {
                const leg = autoWireLeg(component.definitionId, wire.ends.find(end => end.component === component).pinId);
                const board = wire.ends.find(end => isController(end.component));
                const moves = board ? supplyRoleOfBoardPin(board.component, board.pinId) === PIN.VCC : this.#isSeriesLeg(wires, wire, component);
                const now = moves && boardPinOf(this.draft, component, leg);
                if (now && !(now.board === board?.component && now.pinId === board.pinId)) this.#unplug(component, leg);
            }
        }
    }

    /** A resistor in front of every LED and display segment that would be wired without one. */
    #protectLeds(wires, asWritten) {
        const isResistor = component => component.definitionId === 'resistor';
        const pinsWith = netReader(this.draft);
        const hasResistor = (component, pinId) => wires.some(wire => wire.ends.some(end => end.component === component && end.pinId === pinId) &&
            wire.ends.some(end => isResistor(end.component))) || pinsWith(component.id, pinId).some(ref => isResistor(this.component(ref.componentId)));
        const legsOf = component => {
            const definition = getComponentDef(component.definitionId);
            if (!definition.needsResistor) return bareLeds(definition);
            if (!asWritten.has(component.id)) return [];
            const returnPins = Object.keys(definition.autoWire).filter(pinId => definition.autoWire[pinId] === PIN.GND);
            return signalPins(component.definitionId).map(pinId => ({ pinId, returnPins }));
        };
        const out = [];
        for (const wire of wires) {
            const load = wire.ends.find(end => legsOf(end.component).some(({ pinId, returnPins }) =>
                pinId === end.pinId && ![pinId, ...returnPins].some(pin => hasResistor(end.component, pin))));
            if (!load) { out.push(wire); continue; }
            const source = wire.ends.find(end => end !== load);
            const voltage = getComponentDef((isController(source.component) ? source.component : this.boards[0])?.definitionId)?.autoWirePins.logicVoltage;
            this.#addPart({ partId: 'resistor', value: recommendedLedResistorOhms(load.component.properties?.color, voltage) });
            const resistor = this.draft.components.at(-1);
            resistor.properties.provenance.protects = load.component.id;
            out.push({ ...wire, ends: [source, { component: resistor, pinId: '1' }] }, { ...wire, ends: [{ component: resistor, pinId: '2' }, load] });
        }
        return out;
    }

    /** Parts wired as written still need power and ground when nobody mentioned them. */
    #finishSupplies(asWritten) {
        for (const component of [...asWritten].map(id => this.component(id))) {
            for (const [pinId, role] of Object.entries(getComponentDef(component.definitionId).autoWire)) {
                if (!isSupplyRole(role)) continue;
                const net = netReader(this.draft)(component.id, pinId).map(ref => this.component(ref.componentId) && { ...ref, component: this.component(ref.componentId) }).filter(Boolean);
                const isSameSupply = ref => pinRole(ref.component, autoWireLeg(ref.component.definitionId, ref.pinId)) === role;
                if (net.some(ref => isController(ref.component) || !isSameSupply(ref))) continue;
                const board = this.boards[0];
                const boardPin = board && findBoardPin(board.definitionId, role === PIN.GND ? 'GND' : 'VCC');
                if (boardPin) this.#wireByHand({ field: 'wires', ends: [{ component: board, pinId: boardPin }, { component, pinId }] });
            }
        }
    }

    /**
     * Models like to add a resistor for an LED. Elera adds the right one itself
     * and plugs it in beside the LED, so a new resistor that only sits between
     * the board and an LED is folded into that.
     */
    #dropLedResistors(wires) {
        const isNew = component => component.definitionId === 'resistor' && this.added.includes(component.id) && !component.properties.value;
        for (const resistor of this.draft.components.filter(isNew)) {
            const mine = wires.filter(wire => wire.ends.some(end => end.component === resistor));
            if (mine.length !== 2) continue;
            const others = mine.map(wire => wire.ends.find(end => end.component !== resistor));
            const board = others.find(end => end && isController(end.component));
            const led = others.find(end => end && getComponentDef(end.component.definitionId).needsResistor);
            if (!board || !led) continue;
            this.draft.components = this.draft.components.filter(component => component !== resistor);
            this.added = this.added.filter(id => id !== resistor.id);
            wires = wires.filter(wire => !mine.includes(wire));
            wires.push({ field: mine[0].field, ends: [led, board] });
        }
        return wires;
    }

    /** True when Auto Wire can make this connection, so it is only noted as a wish for a board pin. */
    #requestPin({ ends }) {
        const board = ends.find(end => isController(end.component));
        const part = ends.find(end => end !== board);
        if (!board || !part || isController(part.component)) return false;
        const definition = getComponentDef(part.component.definitionId);
        if (!definition.autoWire) return false;
        const supply = supplyRoleOfBoardPin(board.component, board.pinId);
        let pinId = autoWireLeg(part.component.definitionId, part.pinId);
        let role = pinRole(part.component, pinId);
        if (!role) return false;
        if (TWO_LEGGED.has(part.component.definitionId) && isSupplyRole(role) !== Boolean(supply)) {
            // "The button's second leg to pin 2" means the same circuit the other way round.
            pinId = signalPins(part.component.definitionId)[0];
            role = supply ? PIN.GND : pinRole(part.component, pinId);
        }
        this.toWire.add(part.component.id);
        if (isSupplyRole(role)) {
            if (role !== supply) { this.toWire.delete(part.component.id); return false; }
            // Ground is ground, but 3.3V and 5V are not the same.
            if (role === PIN.VCC) this.#request(part.component, pinId, board);
            return true;
        }
        if (supply === PIN.GND) { this.toWire.delete(part.component.id); return false; }
        this.#request(part.component, pinId, board);
        return true;
    }

    #request(component, pinId, board) {
        const pins = this.requested.get(component.id) || {};
        pins[pinId] = { controllerId: board.component.id, boardPin: board.pinId };
        this.requested.set(component.id, pins);
    }

    #checkRequests() {
        const pinsWith = netReader(this.draft);
        const claimed = new Map();
        const moves = [];
        // Swapping two parts is fine: a pin is free when the part on it is moving away.
        const isLeaving = (id, key) => {
            const pins = this.requested.get(id);
            const legs = pins && signalPins(this.component(id).definitionId).filter(pinId => {
                const now = boardPinOf(this.draft, this.component(id), pinId, pinsWith);
                return now && `${now.board.id}.${now.pinId}` === key;
            });
            return Boolean(legs?.length) && legs.every(pinId => pins[pinId] && `${pins[pinId].controllerId}.${pins[pinId].boardPin}` !== key);
        };
        for (const [componentId, pins] of this.requested) {
            const component = this.component(componentId);
            for (const [pinId, { controllerId, boardPin }] of Object.entries(pins)) {
                const board = this.component(controllerId);
                if (supplyRoleOfBoardPin(board, boardPin)) continue;
                const role = pinRole(component, pinId);
                const shared = role === PIN.I2C_SDA || role === PIN.I2C_SCL;
                const key = `${controllerId}.${boardPin}`;
                const others = [...new Set(pinsWith(controllerId, boardPin)
                    .flatMap(ref => this.#partsBehind(ref, pinsWith)).filter(id => id !== componentId && !isLeaving(id, key)))];
                const other = claimed.get(key) || others[0];
                if (other && !shared) {
                    fail(`${key} is already used by ${other} (${partName(this.component(other))}). Free pins that work for ${componentId}: ${this.freePins(board, component, pinId) || 'none'}.`);
                }
                claimed.set(key, componentId);
                const fit = pinCompatibility(board, boardPin, component, pinId);
                if (!fit.compatible) {
                    fail(`${componentId} (${partName(component)}) ${pinId} cannot use pin ${boardPin}: ${fit.reason} Free pins that work: ${this.freePins(board, component, pinId) || 'none'}.`);
                }
                moves.push(this.#handWireMove(component, pinId, board, boardPin));
            }
        }
        for (const move of moves) move?.();
    }

    /** The parts a board pin really drives: the part itself, or the one behind a resistor. */
    #partsBehind(ref, pinsWith) {
        const component = this.component(ref.componentId);
        if (!component || isController(component)) return [];
        if (component.definitionId !== 'resistor') return [component.id];
        const beyond = pinsWith(component.id, ref.pinId === '1' ? '2' : '1').map(item => this.component(item.componentId))
            .filter(item => item && item.id !== component.id && !isController(item)).map(item => item.id);
        return beyond.length ? beyond : [component.id];
    }

    freePins(board, component, pinId) {
        const pinsWith = netReader(this.draft);
        return shortPinList(ioPins(board.definitionId).filter(pin => pinsWith(board.id, pin).length <= 1 &&
            pinCompatibility(board, pin, component, pinId).compatible));
    }

    /** "Move the LED to pin 10" when the student drew the wire: the same wire goes to the new pin. */
    #handWireMove(component, pinId, board, boardPin) {
        const now = boardPinOf(this.draft, component, pinId);
        if (!now || (now.board.id === board.id && now.pinId === boardPin)) return null;
        const isOld = ref => ref?.type === 'component-pin' && ref.componentId === now.board.id && ref.pinId === now.pinId;
        for (const wire of this.draft.wires) {
            if (wire.properties?.generated) continue;
            if (!isOld(wire.from) && !isOld(wire.to)) continue;
            if (!boardPinOf({ ...this.draft, wires: this.draft.wires.filter(item => item !== wire) }, component, pinId)) {
                const side = isOld(wire.from) ? 'from' : 'to';
                return () => {
                    wire[side] = componentPinRef(board.id, boardPin);
                    wire.route = { mode: 'auto', waypoints: [] };
                };
            }
        }
        return null;
    }

    #wireByHand({ ends, field }) {
        const [from, to] = ends.map(end => componentPinRef(end.component.id, end.pinId));
        if (connectionRefKey(from) === connectionRefKey(to)) fail(`${field}: a wire cannot connect a pin to itself.`);
        if (new ConnectivityResolver(this.draft).areConnected(from, to)) return;
        const reserved = new Set();
        const [fromEnd, toEnd] = [from, to].map((ref, index) => {
            const component = ends[index].component;
            if (component.placement?.type !== 'surface') return ref;
            // A leg fills its hole, so the wire goes in the next free hole of the same row.
            const hole = freeHoleInPinStrip(this.draft, ref.componentId, ref.pinId, {
                reserved, holeStates: buildBreadboardHoleStates(this.draft, { includeMountedPinWireEndpoints: true }),
            });
            if (!hole) fail(`${field}: the breadboard row of ${ref.componentId}.${ref.pinId} is full. Use another pin of that connection, or set tidy to true.`);
            reserved.add(`${hole.surfaceId}:${hole.holeId}`);
            return hole;
        });
        this.draft.wires.push({
            id: this.newWireId(), from: fromEnd, to: toEnd, route: { mode: 'auto', waypoints: [] },
            color: autoWireColor(this.draft, fromEnd, toEnd), properties: { provenance: { kind: 'ai-connected' } },
        });
    }

    // ── Finishing ──────────────────────────────────────
    /** Parts Elera cannot wire by itself, such as a keypad, are easy to mistake for finished ones. */
    noteLooseParts(project) {
        const pinsWith = netReader(project);
        const loose = this.added.map(id => project.components.find(component => component.id === id)).filter(component => component &&
            !isController(component) && !getComponentDef(component.definitionId).autoWire && pinNamesOf(component.definitionId).length > 1 &&
            pinNamesOf(component.definitionId).every(pinId => pinsWith(component.id, pinId).every(ref => ref.componentId === component.id)));
        const names = [...new Set(loose.map(partName))];
        if (names.length) this.notes.push(`Not wired yet: ${names.join(', ')}. Tell me which pins to use, or draw the wires yourself.`);
    }

    wireAndArrange({ arrange }) {
        const componentIds = [...this.toWire].filter(id => this.component(id));
        const options = {
            componentIds, requestedPins: this.requested,
            // An LED without a resistor is a warning, so the assistant always adds one.
            preferences: { ...loadEditorPreferences(), autoWireLedResistors: true },
        };
        const plan = () => {
            const tidy = arrange && planWiredProject(this.draft, { ...options, arrange: true });
            if (tidy?.project) return tidy;
            if (!componentIds.length) return { project: this.draft };
            const wired = planWiredProject(this.draft, options);
            // Making room is better than giving up.
            return wired.project || arrange ? wired : planWiredProject(this.draft, { ...options, arrange: true });
        };
        const result = plan();
        if (!result.project) fail(`Elera could not wire this: ${describeAutomationFailure(result)}`);
        return result.project;
    }
}

/** What changed, one short line each, for the student to read before and after applying. */
// Pins whose printed names mean nothing to a beginner.
const LEG_WORDS = {
    led: { A: 'long leg (+)', C: 'short leg (−)' },
    pushbutton: { '1.l': 'one side', '1.r': 'one side', '2.l': 'other side', '2.r': 'other side' },
};
LEG_WORDS['pushbutton-large'] = LEG_WORDS.pushbutton;

function describeChange(before, after, { arranged }) {
    const lines = [];
    const old = new Map(before.components.map(component => [component.id, component]));
    const now = new Map(after.components.map(component => [component.id, component]));
    const count = new Map();
    for (const component of after.components) count.set(component.definitionId, (count.get(component.definitionId) || 0) + 1);
    const label = component => (count.get(component.definitionId) > 1 ? `${partName(component)} (${component.id})` : partName(component));
    const leg = (component, pinId) => {
        const words = LEG_WORDS[component.definitionId]?.[pinId];
        return words ? `${label(component)} ${words}` : `${label(component)} ${pinId}`;
    };
    const ohms = component => `${component.properties?.value || getComponentDef('resistor').attrs.value} Ω`.replace(/([kM]) Ω/, ' $1Ω');
    const isHelper = component => ownerOf(component) !== null;

    for (const component of before.components) if (!now.has(component.id) && !isHelper(component)) lines.push(`Remove the ${partName(component)}`);
    if (after.surfaces.length > before.surfaces.length) lines.push('Add a breadboard');
    for (const component of after.components) {
        if (old.has(component.id)) continue;
        if (!isHelper(component)) lines.push(`Add ${component.definitionId === 'resistor' ? `a ${ohms(component)} resistor` : `the ${label(component)}`}`);
        else if (!old.has(ownerOf(component)) || component.properties.provenance.protects) lines.push(`Add a ${ohms(component)} resistor to protect the ${partName(now.get(ownerOf(component)))}`);
    }
    const oldPins = netReader(before), newPins = netReader(after);
    const wired = [];
    for (const component of after.components) {
        const definition = getComponentDef(component.definitionId);
        if (isController(component) || component.definitionId === 'resistor') continue;
        const pins = definition?.autoWire ? Object.keys(definition.autoWire) : pinNamesOf(component.definitionId);
        for (const pinId of pins) {
            const target = boardPinOf(after, component, pinId, newPins);
            const previous = old.has(component.id) ? boardPinOf(before, old.get(component.id), pinId, oldPins) : null;
            const same = (a, b) => a?.board.id === b?.board.id && a?.pinId === b?.pinId;
            const supply = target && supplyRoleOfBoardPin(target.board, target.pinId);
            const pinName = value => (supplyRoleOfBoardPin(value.board, value.pinId) ? value.pinId.replace(/\.\d+$/, '') : `pin ${value.pinId}`);
            if (same(target, previous) || (supply && previous && supplyRoleOfBoardPin(previous.board, previous.pinId) === supply && pinName(previous) === pinName(target))) continue;
            if (target && previous && !supply && target.board.id !== previous.board.id) lines.push(`Move ${leg(component, pinId)} to ${pinName(target)} on the ${label(target.board)}`);
            else if (target && previous && !supply) lines.push(`Move ${leg(component, pinId)} from ${pinName(previous)} to ${pinName(target)}`);
            else if (target) wired.push({ supply, text: `${leg(component, pinId)} to ${pinName(target)}` });
            else if (previous) lines.push(`Disconnect ${leg(component, pinId)} from ${pinName(previous)}`);
        }
    }
    // Two boards that talk to each other.
    for (const board of after.components.filter(isController)) for (const pinId of pinNamesOf(board.definitionId)) {
        for (const ref of newPins(board.id, pinId)) {
            const other = now.get(ref.componentId);
            if (!isController(other) || after.components.indexOf(other) <= after.components.indexOf(board)) continue;
            if (old.has(board.id) && old.has(other.id) && oldPins(board.id, pinId).some(item => item.componentId === other.id && item.pinId === ref.pinId)) continue;
            lines.push(`Connect ${label(board)} ${pinId} to ${label(other)} ${ref.pinId}`);
        }
    }
    const signals = wired.filter(item => !item.supply), supplies = wired.filter(item => item.supply);
    for (const item of signals) lines.push(`Connect ${item.text}`);
    if (supplies.length) lines.push(supplies.length <= 2 ? `Connect ${supplies.map(item => item.text).join(' and ')}` : 'Connect power and ground');
    for (const component of after.components) {
        const previous = old.get(component.id);
        if (previous && component.definitionId === 'led' && previous.properties?.color !== component.properties?.color) lines.push(`Make the ${label(component)} ${component.properties.color}`);
        else if (previous && !isHelper(component) && previous.properties?.value !== component.properties?.value) lines.push(`Set ${label(component)} to ${component.properties.value}`);
    }
    if (!lines.length && after.wires.length !== before.wires.length) lines.push(after.wires.length > before.wires.length ? 'Add wires' : 'Remove wires');
    if (arranged && before.components.some(component => !isController(component))) lines.push('Tidy the layout');
    // Three LEDs bring three equal resistors: say it once.
    return [...new Set(lines)].map(line => {
        const times = lines.filter(item => item === line).length;
        return times > 1 ? `${line} (${times} times)` : line;
    });
}

/**
 * Plan a change request. `request` is what the model sends (see change_circuit in
 * tools.js). Returns the finished `project`, the `lines` that describe the change,
 * `warnings` it brings and `changed: false` when there is nothing to do. Throws a
 * CircuitChangeError, with the pins or parts that would work, when it cannot be done.
 */
export function planCircuitChange(project, request, { newWireId }) {
    if (!request || typeof request !== 'object' || Array.isArray(request)) fail('Send the change as one JSON object.');
    const planner = new ChangePlanner(project, { newWireId });
    const add = list(request.add, 'add', MAX_NEW_PARTS), wires = list(request.wires, 'wires', MAX_WIRES);
    const autoWire = list(request.auto_wire, 'auto_wire', MAX_NEW_PARTS);
    planner.remove(list(request.remove, 'remove', 100));
    const fresh = planner.draft.components.every(isController) && !planner.draft.wires.length;
    planner.add(add);
    planner.ensureBoard(planner.toWire.size > 0 || wires.length > 0);
    planner.set(list(request.set, 'set', MAX_NEW_PARTS));
    planner.disconnect(list(request.disconnect, 'disconnect', MAX_WIRES));
    for (const item of autoWire) {
        if (/^all$/i.test(String(item))) planner.draft.components.forEach(component => getComponentDef(component.definitionId)?.autoWire && planner.toWire.add(component.id));
        else planner.toWire.add(planner.instance(item, 'auto_wire').id);
    }
    planner.connect(wires);

    const wantsTidy = request.tidy === true || request.tidy === 'true';
    const arranged = planner.draft.components.length > 0 && (wantsTidy || (fresh && planner.added.length > 0));
    const next = planner.wireAndArrange({ arrange: arranged });
    planner.noteLooseParts(next);
    const known = new Set(validatePhysicalProject(project).all.map(issue => issue.id));
    const introduced = validatePhysicalProject(next).all.filter(issue => !known.has(issue.id));
    const errors = introduced.filter(issue => issue.severity === 'error');
    if (errors.length) fail(`Elera's circuit check does not allow this: ${errors.slice(0, 4).map(issue => issue.message).join(' ')}`);
    const lines = describeChange(project, next, { arranged });
    return {
        project: next, base: project, lines, notes: planner.notes,
        changed: lines.length > 0,
        warnings: introduced.filter(issue => issue.severity === 'warning').map(issue => issue.message),
        added: planner.added.filter(id => next.components.some(component => component.id === id)),
    };
}
