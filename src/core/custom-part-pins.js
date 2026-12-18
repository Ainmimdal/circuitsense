/**
 * Pure helpers for the custom component builder: guessing pin roles from
 * names, checking a pin list before it is saved, laying out a row of header
 * pins, and finding pins inside an uploaded SVG. Nothing here touches the DOM
 * beyond reading an already parsed SVG document, so it runs under Node.
 */

const PIN_TYPE = {
    VCC: 'VCC',
    GND: 'GND',
    DIGITAL: 'DIGITAL',
    ANALOG: 'ANALOG',
    PWM: 'PWM',
    I2C_SDA: 'I2C_SDA',
    I2C_SCL: 'I2C_SCL',
    SIGNAL: 'SIGNAL',
    DATA: 'DATA',
};

const POWER_NAMES = /^(VCC|VDD|VIN|V\+|\+V|PWR|POWER|\+?5V0?|\+?3V3|\+?3\.3V|\+?12V|\+?9V|VBAT|BAT\+?|VS|V)$/;
const GROUND_NAMES = /^(GND\d?|VSS|DGND|AGND|PGND|GROUND|0V|V-|-V|BAT-|-)$/;

/** Best guess of a pin's electrical type from the name printed on the board. */
export function guessPinType(name) {
    const key = String(name || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!key) return PIN_TYPE.SIGNAL;
    if (GROUND_NAMES.test(key)) return PIN_TYPE.GND;
    if (POWER_NAMES.test(key)) return PIN_TYPE.VCC;
    if (/^(SDA|SDI\/SDA|I2C_?SDA)$/.test(key)) return PIN_TYPE.I2C_SDA;
    if (/^(SCL|SCK\/SCL|I2C_?SCL)$/.test(key)) return PIN_TYPE.I2C_SCL;
    if (/^(A\d+|AO|AOUT|ANALOG|A_?OUT)$/.test(key)) return PIN_TYPE.ANALOG;
    if (/^(PWM|~?D?\d+~)$/.test(key)) return PIN_TYPE.PWM;
    if (/^(D\d+|DO|DOUT|D_?OUT|DIN|D_?IN|OUT|IN|TRIG|ECHO|EN|INT|CS|SS|RST|RESET)$/.test(key)) return PIN_TYPE.DIGITAL;
    if (/^(DATA|DAT|DQ|SIG|S)$/.test(key)) return PIN_TYPE.DATA;
    return PIN_TYPE.SIGNAL;
}

/**
 * Check a pin list before saving. Returns { ok, message, pinErrors } where
 * pinErrors[i] is a short sentence about pin i, or '' when it is fine.
 */
export function validateBuilderPins(pins) {
    const list = Array.isArray(pins) ? pins : [];
    const pinErrors = list.map(() => '');
    const seen = new Map();
    list.forEach((pin, index) => {
        const name = String(pin?.name || '').trim();
        if (!name) {
            pinErrors[index] = 'Give this pin a name.';
            return;
        }
        const key = name.toUpperCase();
        if (seen.has(key)) {
            pinErrors[index] = `Another pin is already called ${name}.`;
            const first = seen.get(key);
            if (!pinErrors[first]) pinErrors[first] = `Another pin is already called ${name}.`;
            return;
        }
        seen.set(key, index);
    });
    const problems = pinErrors.filter(Boolean).length;
    let message = '';
    if (!list.length) message = 'Add at least one pin.';
    else if (problems) message = problems === 1 ? 'One pin needs fixing.' : `${problems} pins need fixing.`;
    return { ok: Boolean(list.length) && !problems, message, pinErrors };
}

/** Next free default name such as PIN3, skipping names already in use. */
export function nextPinName(pins, prefix = 'PIN') {
    const used = new Set((pins || []).map(pin => String(pin?.name || '').trim().toUpperCase()));
    for (let index = 1; ; index++) {
        const name = `${prefix}${index}`;
        if (!used.has(name.toUpperCase())) return name;
    }
}

/**
 * Evenly spaced pins from the first pin to the last, like a header row.
 * Names continue from the pins that already exist.
 */
export function layoutPinRow(start, end, count, existingPins = []) {
    const total = Math.max(1, Math.min(64, Math.round(Number(count) || 0)));
    const pins = [];
    const taken = [...existingPins];
    for (let index = 0; index < total; index++) {
        const t = total === 1 ? 0 : index / (total - 1);
        const name = nextPinName(taken);
        const pin = {
            name,
            type: PIN_TYPE.SIGNAL,
            x: roundCoord(start.x + (end.x - start.x) * t),
            y: roundCoord(start.y + (end.y - start.y) * t),
        };
        taken.push(pin);
        pins.push(pin);
    }
    return pins;
}

/** Keep pins on the same spot of the artwork when the image is swapped. */
export function rescalePins(pins, from, to) {
    const sx = Number(to?.width) / Number(from?.width);
    const sy = Number(to?.height) / Number(from?.height);
    if (!(sx > 0) || !(sy > 0)) return pins.map(pin => ({ ...pin }));
    return pins.map(pin => ({ ...pin, x: roundCoord(pin.x * sx), y: roundCoord(pin.y * sy) }));
}

export function roundCoord(value) {
    return Math.round(Number(value) * 10) / 10;
}

/**
 * Work out which wire endpoints must follow when an existing custom part's
 * pins are renamed or removed. renames maps old name -> new name; removed
 * lists old names that no longer exist. Returns a new project object.
 */
export function migrateCustomPinRefs(project, definitionId, renames = {}, removed = []) {
    const instanceIds = new Set((project?.components || [])
        .filter(component => component.definitionId === definitionId)
        .map(component => component.id));
    if (!instanceIds.size) return { project, changed: false, removedWires: 0 };
    const removedSet = new Set(removed);
    let changed = false;
    let removedWires = 0;
    const touches = ref => ref?.type === 'component-pin' && instanceIds.has(ref.componentId);
    const wires = [];
    for (const wire of project.wires || []) {
        if ([wire.from, wire.to].some(ref => touches(ref) && removedSet.has(ref.pinId))) {
            removedWires++;
            changed = true;
            continue;
        }
        const next = { ...wire };
        for (const end of ['from', 'to']) {
            const ref = wire[end];
            if (touches(ref) && Object.hasOwn(renames, ref.pinId) && renames[ref.pinId] !== ref.pinId) {
                next[end] = { ...ref, pinId: renames[ref.pinId] };
                changed = true;
            }
        }
        wires.push(next);
    }
    return { project: changed ? { ...project, wires } : project, changed, removedWires };
}

// ---------------------------------------------------------------- SVG sizing

const UNIT_PX = { px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, pt: 96 / 72, pc: 16 };

function lengthPx(value) {
    const match = /^\s*([\d.]+(?:e[-+]?\d+)?)\s*(px|in|cm|mm|pt|pc)?\s*$/i.exec(String(value ?? ''));
    if (!match) return null;
    const number = Number(match[1]);
    if (!(number > 0)) return null;
    return number * UNIT_PX[(match[2] || 'px').toLowerCase()];
}

function parseViewBox(value) {
    const parts = String(value || '').trim().split(/[\s,]+/).map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isFinite(n)) || !(parts[2] > 0) || !(parts[3] > 0)) return null;
    return { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
}

/**
 * The pixel size a browser gives the SVG and the matrix from SVG user units
 * to those pixels. Percentages and missing sizes fall back to the viewBox.
 */
export function svgPixelFrame(svg) {
    const viewBox = parseViewBox(svg?.getAttribute?.('viewBox'));
    let width = lengthPx(svg?.getAttribute?.('width'));
    let height = lengthPx(svg?.getAttribute?.('height'));
    if (viewBox) {
        if (!width && !height) {
            width = viewBox.width;
            height = viewBox.height;
        } else if (!width) {
            width = height * viewBox.width / viewBox.height;
        } else if (!height) {
            height = width * viewBox.height / viewBox.width;
        }
    }
    width ||= 300;
    height ||= 150;
    if (!viewBox) return { width, height, matrix: IDENTITY };
    const scale = Math.min(width / viewBox.width, height / viewBox.height);
    const offsetX = (width - viewBox.width * scale) / 2;
    const offsetY = (height - viewBox.height * scale) / 2;
    return {
        width,
        height,
        matrix: [scale, 0, 0, scale, offsetX - viewBox.x * scale, offsetY - viewBox.y * scale],
    };
}

// ------------------------------------------------------------- transforms

const IDENTITY = [1, 0, 0, 1, 0, 0];

function multiply(a, b) {
    return [
        a[0] * b[0] + a[2] * b[1],
        a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3],
        a[1] * b[2] + a[3] * b[3],
        a[0] * b[4] + a[2] * b[5] + a[4],
        a[1] * b[4] + a[3] * b[5] + a[5],
    ];
}

function apply(m, x, y) {
    return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

export function parseTransform(value) {
    let matrix = IDENTITY;
    const pattern = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
    let match;
    while ((match = pattern.exec(String(value || '')))) {
        const n = match[2].trim().split(/[\s,]+/).filter(Boolean).map(Number);
        let next = IDENTITY;
        if (match[1] === 'matrix' && n.length === 6) next = n;
        if (match[1] === 'translate') next = [1, 0, 0, 1, n[0] || 0, n[1] || 0];
        if (match[1] === 'scale') next = [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0];
        if (match[1] === 'rotate') {
            const r = (n[0] || 0) * Math.PI / 180;
            const rot = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
            const cx = n[1] || 0;
            const cy = n[2] || 0;
            next = multiply(multiply([1, 0, 0, 1, cx, cy], rot), [1, 0, 0, 1, -cx, -cy]);
        }
        if (match[1] === 'skewX') next = [1, 0, Math.tan((n[0] || 0) * Math.PI / 180), 1, 0, 0];
        if (match[1] === 'skewY') next = [1, Math.tan((n[0] || 0) * Math.PI / 180), 0, 1, 0, 0];
        matrix = multiply(matrix, next);
    }
    return matrix;
}

function elementMatrix(element, frame) {
    const chain = [];
    for (let node = element; node && node.nodeType === 1; node = node.parentNode) {
        if (localName(node) === 'svg') break;
        chain.unshift(parseTransform(node.getAttribute('transform')));
    }
    return chain.reduce(multiply, frame.matrix);
}

function localName(node) {
    return String(node?.localName || node?.tagName || '').replace(/^.*:/, '').toLowerCase();
}

function num(element, name) {
    const value = Number.parseFloat(element.getAttribute(name));
    return Number.isFinite(value) ? value : 0;
}

/** Points that outline a basic shape, in its own user units. */
function shapePoints(element) {
    const tag = localName(element);
    if (tag === 'circle' || tag === 'ellipse') {
        const cx = num(element, 'cx');
        const cy = num(element, 'cy');
        const rx = tag === 'circle' ? num(element, 'r') : num(element, 'rx');
        const ry = tag === 'circle' ? num(element, 'r') : num(element, 'ry');
        return [{ x: cx - rx, y: cy - ry }, { x: cx + rx, y: cy - ry }, { x: cx + rx, y: cy + ry }, { x: cx - rx, y: cy + ry }];
    }
    if (tag === 'rect' || tag === 'image' || tag === 'use') {
        const x = num(element, 'x');
        const y = num(element, 'y');
        const w = num(element, 'width');
        const h = num(element, 'height');
        return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
    }
    if (tag === 'line') {
        return [{ x: num(element, 'x1'), y: num(element, 'y1') }, { x: num(element, 'x2'), y: num(element, 'y2') }];
    }
    if (tag === 'polygon' || tag === 'polyline') {
        const n = String(element.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
        const points = [];
        for (let i = 0; i + 1 < n.length; i += 2) points.push({ x: n[i], y: n[i + 1] });
        return points;
    }
    if (tag === 'path') return pathPoints(element.getAttribute('d'));
    if (tag === 'g') {
        return [...element.childNodes].filter(child => child.nodeType === 1).flatMap(child => {
            const m = parseTransform(child.getAttribute('transform'));
            return shapePoints(child).map(point => apply(m, point.x, point.y));
        });
    }
    return [];
}

/** End and control points of a path, enough for the bounding box of a pad. */
function pathPoints(d) {
    const tokens = String(d || '').match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/g) || [];
    const points = [];
    let x = 0;
    let y = 0;
    let startX = 0;
    let startY = 0;
    let command = '';
    let i = 0;
    const read = () => Number(tokens[i++]);
    const arity = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
    while (i < tokens.length) {
        if (/[a-zA-Z]/.test(tokens[i])) command = tokens[i++];
        const lower = command.toLowerCase();
        const relative = command !== command.toUpperCase();
        if (lower === 'z') {
            x = startX;
            y = startY;
            command = '';
            continue;
        }
        if (!arity[lower] || i + arity[lower] > tokens.length) break;
        const values = Array.from({ length: arity[lower] }, read);
        if (values.some(v => !Number.isFinite(v))) break;
        const ox = relative ? x : 0;
        const oy = relative ? y : 0;
        if (lower === 'h') x = values[0] + (relative ? x : 0);
        else if (lower === 'v') y = values[0] + (relative ? y : 0);
        else if (lower === 'a') {
            x = values[5] + ox;
            y = values[6] + oy;
            points.push({ x: x - values[0], y: y - values[1] }, { x: x + values[0], y: y + values[1] });
        } else {
            for (let k = 0; k + 1 < values.length - 2; k += 2) points.push({ x: values[k] + ox, y: values[k + 1] + oy });
            x = values.at(-2) + ox;
            y = values.at(-1) + oy;
        }
        points.push({ x, y });
        if (lower === 'm') {
            startX = x;
            startY = y;
            command = relative ? 'l' : 'L';
        }
    }
    return points;
}

function boxOf(points) {
    if (!points.length) return null;
    const xs = points.map(p => p.x);
    const ys = points.map(p => p.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Bounding box of an element in image pixels. */
function pixelBox(element, frame) {
    const m = elementMatrix(element, frame);
    return boxOf(shapePoints(element).map(point => apply(m, point.x, point.y)));
}

function center(box) {
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

// ------------------------------------------------------------- detection

const FRITZING_ID = /^connector(\d+)(pin|terminal|leg)$/i;
const LABELLED_ID = /^(?:pin|pad|conn|connector)[-_\s:]*([a-z0-9+\-./]+)$/i;
const FRITZING_PRIORITY = { terminal: 0, pin: 1, leg: 2 };

function elementLabel(element) {
    return element.getAttribute('id') ||
        element.getAttribute('inkscape:label') ||
        element.getAttribute('data-name') ||
        element.getAttribute('data-pin') || '';
}

function pinNameFromLabel(raw) {
    const name = String(raw).trim().toUpperCase();
    return /^\d+$/.test(name) ? `PIN${name}` : name;
}

/**
 * Find pins in a parsed SVG document. Tries, in order: Fritzing connector
 * ids (connector0pin), elements labelled pin-NAME or with data-pin, and
 * finally rows of matching small round or square pads. Returns
 * { method, pins, size } with pins in image pixel coordinates.
 */
export function detectSvgPins(doc) {
    const svg = doc?.documentElement;
    if (!svg || localName(svg) !== 'svg') return { method: 'none', pins: [], size: null };
    const frame = svgPixelFrame(svg);
    const size = { width: frame.width, height: frame.height };
    const elements = [...svg.getElementsByTagName('*')];
    const texts = svgTextLabels(elements, frame);

    const fritzing = new Map();
    for (const element of elements) {
        const match = FRITZING_ID.exec(element.getAttribute('id') || '');
        if (!match) continue;
        const index = Number(match[1]);
        const priority = FRITZING_PRIORITY[match[2].toLowerCase()];
        const current = fritzing.get(index);
        if (current && current.priority <= priority) continue;
        const box = pixelBox(element, frame);
        if (box) fritzing.set(index, { priority, box });
    }
    if (fritzing.size) {
        const pins = [...fritzing.entries()].sort((a, b) => a[0] - b[0]).map(([index, item]) => ({
            name: `PIN${index + 1}`,
            ...roundPoint(center(item.box)),
            box: item.box,
        }));
        return { method: 'fritzing', pins: finishPins(nameFromNearbyText(pins, texts)), size };
    }

    const labelled = [];
    for (const element of elements) {
        const dataPin = element.getAttribute('data-pin');
        const match = dataPin ? [null, dataPin] : LABELLED_ID.exec(elementLabel(element));
        if (!match) continue;
        const box = pixelBox(element, frame);
        if (!box) continue;
        labelled.push({ name: pinNameFromLabel(match[1]), ...roundPoint(center(box)), box });
    }
    if (labelled.length) {
        const unique = [];
        const names = new Set();
        for (const pin of labelled) {
            if (names.has(pin.name)) continue;
            names.add(pin.name);
            unique.push(pin);
        }
        return { method: 'labelled', pins: finishPins(unique), size };
    }

    const pads = elements
        .filter(element => ['circle', 'ellipse', 'rect'].includes(localName(element)))
        .filter(element => !isInsideDefs(element))
        .map(element => pixelBox(element, frame))
        .filter(Boolean);
    const rows = findPadRows(pads, size);
    if (rows.length) {
        const pins = rows.flat().map((box, index) => ({ name: `PIN${index + 1}`, ...roundPoint(center(box)), box }));
        return { method: 'pad-rows', pins: finishPins(nameFromNearbyText(pins, texts)), size };
    }
    return { method: 'none', pins: [], size };
}

function isInsideDefs(element) {
    for (let node = element.parentNode; node && node.nodeType === 1; node = node.parentNode) {
        const tag = localName(node);
        if (tag === 'defs' || tag === 'clippath' || tag === 'mask' || tag === 'pattern' || tag === 'symbol') return true;
    }
    return false;
}

function roundPoint(point) {
    return { x: roundCoord(point.x), y: roundCoord(point.y) };
}

function finishPins(pins) {
    return pins.map(({ box, ...pin }) => ({ ...pin, type: guessPinType(pin.name) }));
}

function svgTextLabels(elements, frame) {
    return elements
        .filter(element => localName(element) === 'text')
        .map(element => {
            const text = String(element.textContent || '').trim();
            if (!text || text.length > 6 || /\s/.test(text)) return null;
            const tspan = [...element.getElementsByTagName('*')].find(child => localName(child) === 'tspan' &&
                child.getAttribute('x') != null);
            const source = element.getAttribute('x') != null ? element : tspan || element;
            const m = elementMatrix(source, frame);
            const anchor = element.getAttribute('text-anchor') || 'start';
            const fontSize = Number.parseFloat(element.getAttribute('font-size')) || 8;
            const advance = text.length * fontSize * .6;
            const shift = anchor === 'middle' ? 0 : anchor === 'end' ? -advance / 2 : advance / 2;
            const point = apply(m, num(source, 'x') + shift, num(source, 'y') - fontSize * .35);
            return { text: text.toUpperCase(), ...point };
        })
        .filter(Boolean);
}

/** Use short printed labels (VCC, GND, SDA) that sit right next to a pin. */
function nameFromNearbyText(pins, texts) {
    if (!texts.length || pins.length < 1) return pins;
    const pitch = pins.length > 1
        ? Math.min(...pins.slice(1).map((pin, i) => Math.hypot(pin.x - pins[i].x, pin.y - pins[i].y)).filter(d => d > 0))
        : Math.max(pins[0].box.width, pins[0].box.height) * 3;
    const reach = Math.max(4, (Number.isFinite(pitch) ? pitch : 10) * .9);
    const candidates = [];
    pins.forEach((pin, pinIndex) => texts.forEach((text, textIndex) => {
        const distance = Math.hypot(text.x - pin.x, text.y - pin.y);
        if (distance <= reach * 1.6) candidates.push({ pinIndex, textIndex, distance });
    }));
    candidates.sort((a, b) => a.distance - b.distance);
    const usedPins = new Set();
    const usedTexts = new Set();
    const names = new Set(pins.map(pin => pin.name));
    const result = pins.map(pin => ({ ...pin }));
    for (const candidate of candidates) {
        if (usedPins.has(candidate.pinIndex) || usedTexts.has(candidate.textIndex)) continue;
        const text = texts[candidate.textIndex].text;
        if (names.has(text) && result[candidate.pinIndex].name !== text) continue;
        usedPins.add(candidate.pinIndex);
        usedTexts.add(candidate.textIndex);
        names.add(text);
        result[candidate.pinIndex].name = text;
    }
    // A label only counts when most pins found one; a stray word is not a pinout.
    return usedPins.size >= Math.ceil(pins.length / 2) ? result : pins;
}

/**
 * Rows (or columns) of at least two pads that have the same size and a
 * steady spacing, the way header pins and solder pads look. Pads larger than
 * a fifth of the artwork are ignored as board outlines.
 */
export function findPadRows(boxes, size) {
    const limit = Math.min(size.width, size.height) / 5;
    const pads = boxes
        .filter(box => box.width > 0 && box.height > 0 && box.width <= limit && box.height <= limit)
        .filter(box => Math.max(box.width, box.height) / Math.min(box.width, box.height) <= 1.6)
        .map(box => ({ box, ...center(box), d: Math.max(box.width, box.height) }));
    const used = new Set();
    const rows = [];
    const tryAxis = axis => {
        const cross = axis === 'x' ? 'y' : 'x';
        const groups = [];
        for (const pad of pads) {
            if (used.has(pad)) continue;
            const group = groups.find(g => Math.abs(g.d - pad.d) <= g.d * .2 && Math.abs(g[cross] - pad[cross]) <= g.d * .35);
            if (group) group.items.push(pad);
            else groups.push({ d: pad.d, [cross]: pad[cross], items: [pad] });
        }
        for (const group of groups) {
            const items = dedupe(group.items).sort((a, b) => a[axis] - b[axis]);
            if (items.length < 2) continue;
            const gaps = items.slice(1).map((item, i) => item[axis] - items[i][axis]);
            const pitch = Math.min(...gaps);
            if (!(pitch >= group.d * .9)) continue;
            // Allow a missing pin or two, but not unrelated dots far apart.
            if (gaps.some(gap => Math.abs(gap / pitch - Math.round(gap / pitch)) > .15 || gap / pitch > 3.2)) continue;
            items.forEach(item => used.add(item));
            group.items.forEach(item => used.add(item));
            rows.push({ axis, cross: group[cross], items });
        }
    };
    tryAxis('x');
    tryAxis('y');
    rows.sort((a, b) => (a.axis === b.axis ? a.cross - b.cross : a.axis === 'x' ? -1 : 1));
    return rows.map(row => row.items.map(item => item.box));
}

function dedupe(items) {
    const kept = [];
    for (const item of items) {
        if (!kept.some(other => Math.hypot(other.x - item.x, other.y - item.y) < item.d * .5)) kept.push(item);
    }
    return kept;
}

/**
 * Give an SVG explicit pixel width and height, so every browser measures it
 * the same way the pin detector does.
 */
export function withExplicitSvgSize(doc) {
    const svg = doc?.documentElement;
    if (!svg || localName(svg) !== 'svg') return null;
    const frame = svgPixelFrame(svg);
    if (!svg.getAttribute('viewBox')) {
        const w = lengthPx(svg.getAttribute('width'));
        const h = lengthPx(svg.getAttribute('height'));
        if (w && h) svg.setAttribute('viewBox', `0 0 ${Number.parseFloat(svg.getAttribute('width'))} ${Number.parseFloat(svg.getAttribute('height'))}`);
    }
    svg.setAttribute('width', String(roundCoord(frame.width)));
    svg.setAttribute('height', String(roundCoord(frame.height)));
    return { width: roundCoord(frame.width), height: roundCoord(frame.height) };
}
