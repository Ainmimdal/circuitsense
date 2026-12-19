/**
 * Finds header pins and solder pads in a photo or rendered picture of a
 * module (PNG, JPG). Works on raw RGBA pixels so it runs under Node as well
 * as in the browser.
 *
 * A pin on its own looks like any other small blob, so the detector only
 * trusts blobs that line up: three or more blobs of the same size, on one
 * line, at a steady spacing, the way header pins are laid out. Everything it
 * returns is a suggestion for the student to accept or adjust.
 */

const WORK_SIZE = 640;
const MAX_PEAKS = 240;

/**
 * Longest a scan may take, in milliseconds. Some pictures (a grille, the
 * edge of a ring) line up in thousands of ways; past this the scan gives up
 * and the student places the pins by hand.
 */
export const SCAN_TIME_LIMIT = 4000;

/** Thrown inside a scan whose time is up; the scan then returns no pins. */
export class ScanTimedOut extends Error {
    constructor() {
        super('The pin scan took too long.');
        this.name = 'ScanTimedOut';
    }
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** A check to call inside long loops: it throws once `ms` have passed. */
export function scanDeadline(ms = SCAN_TIME_LIMIT) {
    if (!(ms > 0) || ms === Infinity) return () => {};
    const end = now() + ms;
    return () => {
        if (now() > end) throw new ScanTimedOut();
    };
}

function gaveUp(error, empty) {
    if (error instanceof ScanTimedOut) return { ...empty, timedOut: true };
    throw error;
}

/**
 * @param {Uint8ClampedArray|number[]} pixels RGBA bytes, row by row
 * @returns {{ pins: {name:string,x:number,y:number}[], rows: number, pitch: number }}
 *   pins in the coordinates of the given pixels
 */
export function detectPhotoPins(pixels, width, height, { minRowLength = 3, debug = false, timeLimit = SCAN_TIME_LIMIT } = {}) {
    const empty = { pins: [], rows: 0, pitch: 0 };
    if (!(width > 4) || !(height > 4) || pixels.length < width * height * 4) return empty;
    try {
        return detectWithin(pixels, width, height, minRowLength, debug, scanDeadline(timeLimit));
    } catch (error) {
        return gaveUp(error, empty);
    }
}

function detectWithin(pixels, width, height, minRowLength, debug, check) {
    const scale = Math.min(1, WORK_SIZE / Math.max(width, height));
    const work = resample(pixels, width, height, scale);
    const blobs = findBlobs(work);
    const centre = { ...opaqueCentre(work), minSide: Math.min(work.w, work.h) };
    // Pins in a header look alike; a row of printed letters does not.
    check();
    const rows = findBlobRows(blobs, centre, minRowLength, check).filter(row => rowLooksUniform(work, row) >= .5);
    const pins = [];
    for (const row of rows) {
        for (const blob of row.items) {
            const point = pinPoint(blob, row, centre);
            pins.push({ x: round(point.x / scale), y: round(point.y / scale) });
        }
    }
    const pitch = rows.length ? round(Math.min(...rows.map(row => row.pitch)) / scale) : 0;
    return {
        pins: pins.map((pin, index) => ({ name: `PIN${index + 1}`, ...pin })),
        rows: rows.length,
        pitch,
        ...(debug ? { debug: { scale, rows, blobs } } : {}),
    };
}

/**
 * The student clicked one pin: find the other pins that look like it.
 * Template matching (normalised cross-correlation) on the area around the
 * click, then the same row test as above, so stray look-alikes are dropped.
 * Returns the other pins only; the clicked pin is the student's own.
 */
export function findMatchingPins(pixels, width, height, seed, { debug = false, timeLimit = SCAN_TIME_LIMIT } = {}) {
    const empty = { pins: [], rows: 0, pitch: 0 };
    if (!(width > 4) || !(height > 4) || pixels.length < width * height * 4) return empty;
    try {
        return matchWithin(pixels, width, height, seed, debug, scanDeadline(timeLimit), empty);
    } catch (error) {
        return gaveUp(error, empty);
    }
}

function matchWithin(pixels, width, height, seed, debug, check, empty) {
    const scale = Math.min(1, WORK_SIZE / Math.max(width, height));
    const work = resample(pixels, width, height, scale);
    const sx = seed.x * scale;
    const sy = seed.y * scale;
    // The pin's size is unknown: try the blobs under the click and a few
    // common sizes, and keep whichever gives the clearest row through it.
    const side = Math.min(work.w, work.h);
    const under = findBlobs(work).filter(blob => blob.kind === 'spot' && blob.d <= side / 6 &&
        sx >= blob.minX - 1 && sx <= blob.minX + blob.width + 1 && sy >= blob.minY - 1 && sy <= blob.minY + blob.height + 1);
    const sizes = [...under.map(blob => blob.d), side / 40, side / 25, side / 15]
        .filter(size => size >= 3)
        .sort((a, b) => a - b)
        .filter((size, i, list) => i === 0 || size > list[i - 1] * 1.25);
    let best = null;
    for (const pinSize of sizes) {
        const attempt = matchAtSize(pixels, width, height, scale, work, sx, sy, pinSize, check);
        if (attempt && (!best || attempt.seedScore > best.seedScore)) best = attempt;
    }
    if (!best) return { ...empty, ...(debug ? { debug: { sizes } } : {}) };
    const { kept, toOriginal, cx, cy, r } = best;
    const pins = kept.flatMap(row => row.items)
        .filter(item => Math.hypot(item.x - cx, item.y - cy) > r)
        .map(item => ({ x: round(item.x / toOriginal), y: round(item.y / toOriginal) }));
    return {
        pins: pins.map((pin, index) => ({ name: `PIN${index + 2}`, ...pin })),
        rows: kept.length,
        pitch: kept.length ? round(Math.min(...kept.map(row => row.pitch)) / toOriginal) : 0,
        ...(debug ? { debug: { sizes, pinSize: best.pinSize, peaks: best.peaks } } : {}),
    };
}

function matchAtSize(pixels, width, height, scale, baseWork, sx, sy, pinSize, check) {
    // Context around the pin helps; keep the template small enough to be quick.
    let radius = Math.max(3, pinSize * .75);
    let factor = 1;
    let work = baseWork;
    if (radius > 8) {
        factor = 8 / radius;
        work = resample(pixels, width, height, scale * factor);
        radius = 8;
    }
    const r = Math.round(radius);
    const cx = Math.round(sx * factor);
    const cy = Math.round(sy * factor);
    const score = matchTemplate(work, cx, cy, r, check);
    if (!score) return null;
    // Strict matching first; looser matching only if it finds a clearer row.
    let best = null;
    let lastCount = -1;
    for (const minScore of [.75, .65, .55]) {
        const peaks = findPeaks(score, work, r, minScore, Math.max(2.5, pinSize * factor), check);
        // A lower bar that finds no new peaks finds the same rows again.
        if (peaks.length === lastCount) continue;
        lastCount = peaks.length;
        const rows = findBlobRows(peaks, null, 3, check);
        const seedRow = rows.find(row => row.items.some(item => Math.hypot(item.x - cx, item.y - cy) <= r));
        if (!seedRow || (best && seedRow.score <= best.seedScore)) continue;
        const kept = rows.filter(row => Math.abs(row.pitch / seedRow.pitch - 1) <= .2);
        best = { kept, toOriginal: scale * factor, cx, cy, r, pinSize, peaks, seedScore: seedRow.score };
    }
    return best;
}

function findPeaks(score, { w, h }, r, minScore, d, check = () => {}) {
    const peaks = [];
    for (let y = r; y < h - r; y++) {
        check();
        for (let x = r; x < w - r; x++) {
            const v = score[y * w + x];
            if (v < minScore) continue;
            let isPeak = true;
            for (let dy = -r; dy <= r && isPeak; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                    if ((dx || dy) && score[(y + dy) * w + x + dx] > v) { isPeak = false; break; }
                }
            }
            if (isPeak) {
                peaks.push({
                    x: x + .5, y: y + .5, d, fill: 1, kind: 'spot', area: d * d,
                    width: d, height: d, minX: x - d / 2, minY: y - d / 2, match: v,
                });
            }
        }
    }
    // No module has hundreds of pins. A template that matches everywhere
    // (an edge, a plain patch) would bury the rows in look-alikes and make
    // the row search crawl, so only the closest matches go on.
    if (peaks.length > MAX_PEAKS) peaks.sort((a, b) => b.match - a.match).length = MAX_PEAKS;
    return peaks;
}

/** Normalised cross-correlation of the patch around (cx, cy) with every place. */
function matchTemplate({ w, h, lum }, cx, cy, r, check = () => {}) {
    if (cx - r < 0 || cy - r < 0 || cx + r >= w || cy + r >= h) return null;
    const size = 2 * r + 1;
    const n = size * size;
    const template = new Float32Array(n);
    let mean = 0;
    for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) mean += template[(dy + r) * size + dx + r] = lum[(cy + dy) * w + cx + dx];
    }
    mean /= n;
    let norm = 0;
    for (let i = 0; i < n; i++) {
        template[i] -= mean;
        norm += template[i] * template[i];
    }
    norm = Math.sqrt(norm);
    if (norm < 1e-3) return null;
    // Window sums through summed-area tables.
    const sum = new Float64Array((w + 1) * (h + 1));
    const sq = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
        let rowSum = 0;
        let rowSq = 0;
        for (let x = 0; x < w; x++) {
            const v = lum[y * w + x];
            rowSum += v;
            rowSq += v * v;
            const i = (y + 1) * (w + 1) + x + 1;
            sum[i] = sum[i - w - 1] + rowSum;
            sq[i] = sq[i - w - 1] + rowSq;
        }
    }
    const box = (table, x0, y0, x1, y1) => table[y1 * (w + 1) + x1] - table[y0 * (w + 1) + x1] -
        table[y1 * (w + 1) + x0] + table[y0 * (w + 1) + x0];
    const out = new Float32Array(w * h);
    for (let y = r; y < h - r; y++) {
        check();
        for (let x = r; x < w - r; x++) {
            const s1 = box(sum, x - r, y - r, x + r + 1, y + r + 1);
            const s2 = box(sq, x - r, y - r, x + r + 1, y + r + 1);
            const variance = s2 - s1 * s1 / n;
            if (variance < 1e-3) continue;
            let dotSum = 0;
            for (let dy = -r, t = 0; dy <= r; dy++) {
                const base = (y + dy) * w + x - r;
                for (let dx = 0; dx < size; dx++, t++) dotSum += lum[base + dx] * template[t];
            }
            out[y * w + x] = dotSum / (Math.sqrt(variance) * norm);
        }
    }
    return out;
}

/** Median correlation of each pin's patch with a typical pin of the row. */
export function rowLooksUniform({ w, h, lum }, row) {
    const sizes = row.items.map(item => item.d).sort((a, b) => a - b);
    const r = Math.max(2, Math.round(sizes[Math.floor(sizes.length / 2)] * .75));
    const patch = item => {
        const cx = Math.round(item.x);
        const cy = Math.round(item.y);
        if (cx - r < 0 || cy - r < 0 || cx + r >= w || cy + r >= h) return null;
        const values = [];
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) values.push(lum[(cy + dy) * w + cx + dx]);
        const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
        const centred = values.map(v => v - mean);
        const norm = Math.sqrt(centred.reduce((sum, v) => sum + v * v, 0));
        return norm > 1e-3 ? centred.map(v => v / norm) : null;
    };
    const patches = row.items.map(patch).filter(Boolean);
    if (patches.length < 2) return 1;
    const correlations = patches.map((a, i) => {
        const others = patches.filter((_, j) => j !== i).map(b => a.reduce((sum, v, k) => sum + v * b[k], 0));
        return others.sort((x, y) => x - y)[Math.floor(others.length / 2)];
    }).sort((x, y) => x - y);
    return correlations[Math.floor(correlations.length / 2)];
}

function opaqueCentre({ w, h, alpha }) {
    let sx = 0, sy = 0, n = 0;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            if (alpha[y * w + x] <= 128) continue;
            sx += x; sy += y; n++;
        }
    }
    return n ? { x: sx / n, y: sy / n } : { x: w / 2, y: h / 2 };
}

function round(value) {
    return Math.round(value * 10) / 10;
}

// ---------------------------------------------------------------- pixels

/** Luminance, saturation and alpha on a smaller grid (box filtered). */
function resample(pixels, width, height, scale) {
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const lum = new Float32Array(w * h);
    const sat = new Float32Array(w * h);
    const alpha = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
        const y0 = Math.floor(y / scale);
        const y1 = Math.max(y0 + 1, Math.min(height, Math.floor((y + 1) / scale)));
        for (let x = 0; x < w; x++) {
            const x0 = Math.floor(x / scale);
            const x1 = Math.max(x0 + 1, Math.min(width, Math.floor((x + 1) / scale)));
            let r = 0, g = 0, b = 0, a = 0, n = 0;
            for (let sy = y0; sy < y1; sy++) {
                for (let sx = x0; sx < x1; sx++) {
                    const i = (sy * width + sx) * 4;
                    const pa = pixels[i + 3];
                    r += pixels[i] * pa;
                    g += pixels[i + 1] * pa;
                    b += pixels[i + 2] * pa;
                    a += pa;
                    n++;
                }
            }
            const k = y * w + x;
            alpha[k] = a / n;
            if (a > 0) {
                r /= a; g /= a; b /= a;
                const max = Math.max(r, g, b);
                const min = Math.min(r, g, b);
                lum[k] = .299 * r + .587 * g + .114 * b;
                sat[k] = max > 0 ? (max - min) / max : 0;
            }
        }
    }
    return { w, h, lum, sat, alpha };
}

/** Mean of a square window around every pixel, through a summed-area table. */
function localMean(values, w, h, radius, weights = null) {
    const sum = new Float64Array((w + 1) * (h + 1));
    const count = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
        let rowSum = 0;
        let rowCount = 0;
        for (let x = 0; x < w; x++) {
            const k = y * w + x;
            const weight = weights ? (weights[k] > 128 ? 1 : 0) : 1;
            rowSum += values[k] * weight;
            rowCount += weight;
            const i = (y + 1) * (w + 1) + x + 1;
            sum[i] = sum[i - w - 1] + rowSum;
            count[i] = count[i - w - 1] + rowCount;
        }
    }
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
        const ya = Math.max(0, y - radius);
        const yb = Math.min(h, y + radius + 1);
        for (let x = 0; x < w; x++) {
            const xa = Math.max(0, x - radius);
            const xb = Math.min(w, x + radius + 1);
            const at = (yy, xx) => yy * (w + 1) + xx;
            const s = sum[at(yb, xb)] - sum[at(ya, xb)] - sum[at(yb, xa)] + sum[at(ya, xa)];
            const c = count[at(yb, xb)] - count[at(ya, xb)] - count[at(yb, xa)] + count[at(ya, xa)];
            out[y * w + x] = c > 0 ? s / c : values[y * w + x];
        }
    }
    return out;
}

// ---------------------------------------------------------------- blobs

/**
 * Small, compact blobs from four masks: spots brighter or darker than their
 * surroundings (metal pins, pads, drilled holes) at two strengths, and holes
 * cut out of a transparent PNG.
 */
function findBlobs({ w, h, lum, sat, alpha }) {
    // Small and large neighbourhoods, so both fine pads and big solder joints stand out.
    const masks = [];
    for (const divisor of [24, 9]) {
        const radius = Math.max(4, Math.round(Math.min(w, h) / divisor));
        const mean = localMean(lum, w, h, radius, alpha);
        for (const threshold of [28, 55]) {
            const bright = new Uint8Array(w * h);
            const dark = new Uint8Array(w * h);
            for (let k = 0; k < w * h; k++) {
                if (alpha[k] <= 128) continue;
                if (lum[k] - mean[k] > threshold) bright[k] = 1;
                if (mean[k] - lum[k] > threshold) dark[k] = 1;
            }
            masks.push(bright, dark);
        }
    }
    // Bare metal (tinned joints, pin tips) is grey on a coloured board.
    const metal = new Uint8Array(w * h);
    let colourful = 0;
    for (let k = 0; k < w * h; k++) {
        if (alpha[k] <= 128) continue;
        if (sat[k] > .35) colourful++;
        if (sat[k] < .2 && lum[k] > 85) metal[k] = 1;
    }
    if (colourful > w * h * .15) masks.push(close(metal, w, h));
    const hole = new Uint8Array(w * h);
    let anyOpaque = false;
    let anyClear = false;
    for (let k = 0; k < w * h; k++) {
        if (alpha[k] <= 128) {
            hole[k] = 1;
            anyClear = true;
        } else anyOpaque = true;
    }
    const hasHoleMask = anyOpaque && anyClear;
    if (hasHoleMask) masks.push(hole);

    const maxSide = Math.min(w, h) / 5;
    const blobs = [];
    masks.forEach((mask, maskIndex) => {
        const isHoleMask = maskIndex === masks.length - 1 && hasHoleMask;
        for (const blob of components(mask, w, h)) {
            if (isHoleMask && blob.touchesEdge) continue;
            const thin = Math.min(blob.width, blob.height);
            const long = Math.max(blob.width, blob.height);
            if (thin < 2 || thin > maxSide) continue;
            const fill = blob.area / (blob.width * blob.height);
            const aspect = long / thin;
            if (aspect <= 1.7) {
                if (long > maxSide || fill < .3) continue;
                blobs.push({ ...blob, fill, d: (blob.width + blob.height) / 2, kind: 'spot' });
            } else if (aspect <= 12 && fill >= .55 && long <= Math.max(w, h) / 3) {
                // A pin leg seen from the side: a thin straight bar.
                blobs.push({ ...blob, fill, d: thin, len: long, kind: blob.height > blob.width ? 'vbar' : 'hbar' });
            }
        }
    });
    return mergeTwins(blobs);
}

/** Both thresholds often see the same spot; keep one copy of it. */
function mergeTwins(blobs) {
    const kept = [];
    const index = new Map();
    const cell = 6;
    for (const blob of [...blobs].sort((a, b) => b.area - a.area)) {
        const cx = Math.floor(blob.x / cell);
        const cy = Math.floor(blob.y / cell);
        let twin = false;
        for (let dx = -1; dx <= 1 && !twin; dx++) {
            for (let dy = -1; dy <= 1 && !twin; dy++) {
                twin = (index.get(`${cx + dx},${cy + dy}`) || []).some(other => other.kind === blob.kind &&
                    Math.hypot(other.x - blob.x, other.y - blob.y) < Math.min(other.d, blob.d) * .35 &&
                    Math.abs(other.d - blob.d) <= Math.max(other.d, blob.d) * .25);
            }
        }
        if (twin) continue;
        kept.push(blob);
        const key = `${cx},${cy}`;
        if (!index.has(key)) index.set(key, []);
        index.get(key).push(blob);
    }
    return kept;
}

/** Fill one-pixel gaps so a shiny joint with a dark glint stays one blob. */
function close(mask, w, h) {
    const grown = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const k = y * w + x;
            grown[k] = mask[k] || (x > 0 && mask[k - 1]) || (x < w - 1 && mask[k + 1]) ||
                (y > 0 && mask[k - w]) || (y < h - 1 && mask[k + w]) ? 1 : 0;
        }
    }
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const k = y * w + x;
            out[k] = grown[k] && (x === 0 || grown[k - 1]) && (x === w - 1 || grown[k + 1]) &&
                (y === 0 || grown[k - w]) && (y === h - 1 || grown[k + w]) ? 1 : 0;
        }
    }
    return out;
}

function components(mask, w, h) {
    const label = new Int32Array(w * h);
    const out = [];
    const stack = [];
    let next = 0;
    for (let start = 0; start < w * h; start++) {
        if (!mask[start] || label[start]) continue;
        next++;
        label[start] = next;
        stack.push(start);
        let minX = w, minY = h, maxX = -1, maxY = -1, area = 0, sumX = 0, sumY = 0;
        while (stack.length) {
            const k = stack.pop();
            const x = k % w;
            const y = (k - x) / w;
            area++;
            sumX += x;
            sumY += y;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            if (x > 0 && mask[k - 1] && !label[k - 1]) { label[k - 1] = next; stack.push(k - 1); }
            if (x < w - 1 && mask[k + 1] && !label[k + 1]) { label[k + 1] = next; stack.push(k + 1); }
            if (y > 0 && mask[k - w] && !label[k - w]) { label[k - w] = next; stack.push(k - w); }
            if (y < h - 1 && mask[k + w] && !label[k + w]) { label[k + w] = next; stack.push(k + w); }
        }
        out.push({
            x: sumX / area + .5,
            y: sumY / area + .5,
            minX,
            minY,
            width: maxX - minX + 1,
            height: maxY - minY + 1,
            area,
            touchesEdge: minX === 0 || minY === 0 || maxX === w - 1 || maxY === h - 1,
        });
    }
    return out;
}

// ---------------------------------------------------------------- rows

const dot = (p, v) => p.x * v.x + p.y * v.y;

function similar(a, b) {
    if (a.kind !== b.kind) return false;
    if (Math.abs(a.d - b.d) > Math.max(a.d, b.d) * .25) return false;
    if (Math.abs(a.fill - b.fill) > .2) return false;
    return a.kind === 'spot' || Math.abs(a.len - b.len) <= Math.max(a.len, b.len) * .35;
}

/** Buckets blobs on a coarse grid so neighbours are cheap to find. */
function spatialIndex(blobs, cell) {
    const map = new Map();
    // Numeric keys: this runs millions of times on a busy picture.
    const key = (cx, cy) => (cx + 32768) * 65536 + cy + 32768;
    for (const blob of blobs) {
        const k = key(Math.floor(blob.x / cell), Math.floor(blob.y / cell));
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(blob);
    }
    return {
        near(x, y, radius) {
            const out = [];
            for (let cx = Math.floor((x - radius) / cell); cx <= Math.floor((x + radius) / cell); cx++) {
                for (let cy = Math.floor((y - radius) / cell); cy <= Math.floor((y + radius) / cell); cy++) {
                    const bucket = map.get(key(cx, cy));
                    if (!bucket) continue;
                    for (const blob of bucket) {
                        const dx = blob.x - x;
                        const dy = blob.y - y;
                        if (dx * dx + dy * dy <= radius * radius) out.push(blob);
                    }
                }
            }
            return out;
        },
    };
}

/**
 * Lines of blobs with the same look and a steady spacing, in any direction,
 * so photos taken at an angle still work. A row may skip one pin but not
 * wander to unrelated blobs. Side-on legs only line up across their length.
 */
export function findBlobRows(blobs, frame = null, minRowLength = 3, check = () => {}) {
    const pool = blobs.filter(blob => blob.d >= 2.5);
    const index = spatialIndex(pool, 24);
    const poolIndex = new Map(pool.map((blob, i) => [blob, i]));
    const seen = new Set();
    // Neighbours already walked as part of a row: walking from them again
    // finds the same row, and on a dense picture that is most of the work.
    const walked = new Set();
    const pairKey = (p, q) => `${poolIndex.get(p)},${poolIndex.get(q)}`;
    const candidates = [];
    for (const a of pool) {
        check();
        for (const b of index.near(a.x, a.y, a.d * 5 + 2)) {
            if (b === a || !similar(a, b)) continue;
            if (b.x < a.x || (b.x === a.x && b.y <= a.y)) continue;
            if (walked.has(pairKey(a, b))) continue;
            const step = { x: b.x - a.x, y: b.y - a.y };
            const pitch = Math.hypot(step.x, step.y);
            if (pitch < Math.max(a.d, b.d) * 1.15) continue;
            if (a.kind === 'vbar' && Math.abs(step.y) > pitch * .25) continue;
            if (a.kind === 'hbar' && Math.abs(step.x) > pitch * .25) continue;
            const items = walkRow(a, b, step, pitch, index);
            for (let i = 1; i < items.length; i++) {
                walked.add(pairKey(items[i - 1], items[i]));
                walked.add(pairKey(items[i], items[i - 1]));
            }
            if (items.length < minRowLength) continue;
            const key = items.map(item => poolIndex.get(item)).sort((x, y) => x - y).join(',');
            if (seen.has(key)) continue;
            seen.add(key);
            const row = describeRun(items, frame);
            if (row) candidates.push(row);
        }
    }
    candidates.sort((a, b) => b.score - a.score);

    const chosen = [];
    for (const row of candidates) {
        check();
        if (isTexture(row, index)) continue;
        const clash = chosen.some(other => row.items.some(item => other.items.includes(item) || other.items.some(o =>
            Math.hypot(o.x - item.x, o.y - item.y) < (o.d + item.d) / 2)));
        if (clash) continue;
        if (chosen.some(other => isInterleaved(other, row))) continue;
        // The cap of a leg and the leg itself are one pin: keep the outer end.
        const twin = chosen.find(other => isLegTwin(other, row));
        if (twin) {
            if (distanceFrom(row, frame) > distanceFrom(twin, frame)) chosen[chosen.indexOf(twin)] = { ...row, score: twin.score };
            continue;
        }
        chosen.push(row);
    }
    // A pinout shares one pitch; drop weak rows far from the best one.
    const best = chosen[0];
    let kept = best ? chosen.filter(row => row === best ||
        (Math.abs(row.pitch / best.pitch - 1) <= .2 && row.score >= best.score * .3)) : [];
    // Printed labels and chip pads often line up beside a header at the same
    // pitch. A second header row looks like the first; a row of letters does not.
    kept = kept.filter(row => !kept.some(other => other !== row && other.score > row.score &&
        isNeighbour(other, row) && !looksAlike(other, row)));
    // Only now, so a row of slivers that wins above still keeps its look-alikes out.
    kept = kept.filter(row => !isFragmentRow(row, index));
    // Reading order: horizontal rows top to bottom, then columns left to right.
    const order = row => (Math.abs(row.u.x) >= Math.abs(row.u.y)
        ? [0, row.centre.y, row.centre.x] : [1, row.centre.x, row.centre.y]);
    kept.sort((a, b) => {
        const [a0, a1, a2] = order(a);
        const [b0, b1, b2] = order(b);
        return a0 - b0 || a1 - b1 || a2 - b2;
    });
    return kept;
}

/** Follow a row both ways from two neighbouring blobs. */
function walkRow(a, b, step, pitch, index) {
    const tolerance = Math.max(1.5, pitch * .16);
    const follow = (from, dir) => {
        const found = [];
        let last = from;
        let misses = 0;
        let k = 1;
        while (k < 80) {
            const target = { x: last.x + dir.x * k, y: last.y + dir.y * k };
            const hit = index.near(target.x, target.y, tolerance * k)
                .filter(blob => similar(blob, a) && blob !== last && !found.includes(blob))
                .sort((p, q) => Math.hypot(p.x - target.x, p.y - target.y) - Math.hypot(q.x - target.x, q.y - target.y))[0];
            if (hit) {
                found.push(hit);
                last = hit;
                k = 1;
                misses = 0;
            } else if (++misses > 1) break;
            else k = 2;
        }
        return found;
    };
    const forward = follow(b, step);
    const backward = follow(a, { x: -step.x, y: -step.y });
    return [...backward.reverse(), a, b, ...forward];
}

/** One spread value per row: typical relative deviation, ignoring one odd pin. */
function spread(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const deviations = values.map(v => Math.abs(v / median - 1)).sort((a, b) => a - b);
    return { mean: median, spread: deviations[Math.floor((deviations.length - 1) * .8)] };
}

function describeRun(items, frame) {
    // Direction from the end points, refined by the mean step.
    const first = items[0];
    const last = items.at(-1);
    const length = Math.hypot(last.x - first.x, last.y - first.y);
    if (!(length > 0)) return null;
    const u = { x: (last.x - first.x) / length, y: (last.y - first.y) / length };
    const n = { x: -u.y, y: u.x };
    const along = items.map(item => dot(item, u));
    const gaps = along.slice(1).map((value, i) => value - along[i]);
    const pitch = Math.min(...gaps);
    if (!(pitch > 0)) return null;
    const unit = spread(gaps.map(gap => gap / Math.max(1, Math.round(gap / pitch))));
    const size = spread(items.map(item => item.d));
    const fill = spread(items.map(item => item.fill));
    const offsets = items.map(item => dot(item, n));
    const crossSpread = Math.max(...offsets) - Math.min(...offsets);
    const skipped = gaps.filter(gap => Math.round(gap / pitch) > 1).length;
    const quality = (1 - Math.min(.9, unit.spread * 2)) * (1 - Math.min(.9, size.spread * 2)) ** 2 *
        (1 - Math.min(.9, fill.spread)) ** 2 * (1 - Math.min(.9, crossSpread / unit.mean));
    // Chip legs are much finer than the headers a student wires to.
    const tiny = frame?.minSide ? Math.min(1, unit.mean / (frame.minSide * .03)) : 1;
    const centre = {
        x: items.reduce((sum, item) => sum + item.x, 0) / items.length,
        y: items.reduce((sum, item) => sum + item.y, 0) / items.length,
    };
    return {
        items,
        kind: items[0].kind,
        u,
        n,
        pitch: unit.mean,
        centre,
        score: (items.length - skipped * .5) * quality * tiny,
    };
}

function parallel(a, b) {
    return Math.abs(a.u.x * b.u.x + a.u.y * b.u.y) > .985;
}

/**
 * Mesh, grilles and knurling form a lattice of identical spots. A header has
 * at most two rows of pins, so a row with lattice neighbours on both sides,
 * or two more rows on one side, is texture.
 */
function isTexture(row, index) {
    const p = row.pitch;
    const members = new Set(row.items);
    const memberIndex = spatialIndex(row.items, Math.max(1, p));
    const crowd = row.items.length * 1.5;
    // Crowding: far more look-alike spots around the row than a second header row.
    const around = new Set();
    for (const member of row.items) {
        for (const blob of index.near(member.x, member.y, p * 2.2)) {
            if (members.has(blob) || around.has(blob) || !similar(blob, row.items[0])) continue;
            if (memberIndex.near(blob.x, blob.y, p * .4).length) continue;
            const steps = (dot(blob, row.u) - dot(member, row.u)) / p;
            if (Math.abs(steps - Math.round(steps)) > .2) continue;
            around.add(blob);
            if (around.size > crowd) return true;
        }
    }
    const sides = { '-1': [], '1': [] };
    for (const member of row.items) {
        for (const blob of index.near(member.x, member.y, p * 3.4)) {
            if (members.has(blob) || !similar(blob, row.items[0])) continue;
            const along = dot(blob, row.u) - dot(member, row.u);
            const cross = dot(blob, row.n) - dot(member, row.n);
            if (Math.abs(cross) < p * .5) continue;
            const steps = along / p;
            if (Math.abs(steps - Math.round(steps)) > .2 || Math.abs(steps) > 1.01) continue;
            sides[Math.sign(cross)].push({ member, cross: Math.abs(cross) });
        }
    }
    const layers = list => {
        const near = list.filter(item => item.cross <= p * 1.7);
        const share = new Set(near.map(item => item.member)).size / row.items.length;
        if (share < .5) return 0;
        const spacing = near.map(item => item.cross).sort((a, b) => a - b)[Math.floor(near.length / 2)];
        const far = list.filter(item => Math.abs(item.cross - spacing * 2) <= spacing * .3);
        return new Set(far.map(item => item.member)).size / row.items.length >= .5 ? 2 : 1;
    };
    const below = layers(sides['-1']);
    const above = layers(sides['1']);
    return (below && above) || below === 2 || above === 2;
}

/**
 * Slivers on the rim of bigger blobs (a dot's shadow or highlight) line up
 * whenever the blobs do. A hole centred in its ring is fine; a piece off to
 * one side of a bigger blob is not a pin of its own.
 */
function isFragmentRow(row, index) {
    const pieces = row.items.filter(member => index.near(member.x, member.y, member.d * 4).some(blob => {
        if (blob === member || blob.d < member.d * 1.5) return false;
        const offset = Math.hypot(blob.x - member.x, blob.y - member.y) / blob.d;
        return offset >= .3 && offset <= .7;
    }));
    return pieces.length >= row.items.length * .7;
}

/** Two rows on one line, between each other's pins: only one can be the pins. */
function isInterleaved(a, b) {
    if (!parallel(a, b)) return false;
    if (Math.abs(dot(a.centre, a.n) - dot(b.centre, a.n)) > Math.min(a.pitch, b.pitch) * .5) return false;
    const range = row => {
        const values = row.items.map(item => dot(item, a.u));
        return [Math.min(...values), Math.max(...values)];
    };
    const [a0, a1] = range(a);
    const [b0, b1] = range(b);
    return a0 <= b1 && b0 <= a1;
}

function alignedShare(a, b, tolerance) {
    const matched = b.items.filter(item => a.items.some(other =>
        Math.abs(dot(other, a.u) - dot(item, a.u)) < tolerance));
    return matched.length / b.items.length;
}

function isLegTwin(a, b) {
    if (!parallel(a, b) || (a.kind === 'spot') === (b.kind === 'spot')) return false;
    const leg = a.kind === 'spot' ? b : a;
    if (Math.abs(dot(a.centre, a.n) - dot(b.centre, a.n)) > leg.items[0].len + leg.pitch * 2) return false;
    return Math.min(alignedShare(a, b, a.pitch * .45), alignedShare(b, a, a.pitch * .45)) >= .7;
}

function isNeighbour(a, b) {
    if (!parallel(a, b)) return false;
    const pitch = Math.max(a.pitch, b.pitch);
    if (Math.abs(dot(a.centre, a.n) - dot(b.centre, a.n)) > pitch * 2.2) return false;
    return alignedShare(a, b, pitch * .5) >= .5;
}

function looksAlike(a, b) {
    const median = values => [...values].sort((x, y) => x - y)[Math.floor(values.length / 2)];
    const da = median(a.items.map(i => i.d));
    const db = median(b.items.map(i => i.d));
    const fa = median(a.items.map(i => i.fill));
    const fb = median(b.items.map(i => i.fill));
    return a.kind === b.kind && Math.abs(da - db) <= Math.max(da, db) * .2 && Math.abs(fa - fb) <= .12;
}

function distanceFrom(row, centre) {
    if (!centre) return 0;
    return Math.hypot(row.centre.x - centre.x, row.centre.y - centre.y);
}

/** Where a wire meets the pin: the centre of a spot, or the free tip of a leg. */
function pinPoint(blob, row, centre) {
    if (blob.kind === 'spot') return { x: blob.x, y: blob.y };
    if (blob.kind === 'vbar') {
        const tip = blob.y < centre.y ? blob.minY + .5 : blob.minY + blob.len - .5;
        return { x: blob.x, y: tip };
    }
    const tip = blob.x < centre.x ? blob.minX + .5 : blob.minX + blob.len - .5;
    return { x: tip, y: blob.y };
}
