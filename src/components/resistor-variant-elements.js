import { LitElement, css, html, svg } from 'lit';

const BAND_COLORS = Object.freeze({
    [-2]: '#c3c7c0', [-1]: '#d8b23a', 0: '#1c1c1c', 1: '#7a3d12', 2: '#d6201b',
    3: '#ef7d10', 4: '#f2d40c', 5: '#1f9a3a', 6: '#1f4fd1', 7: '#8a2bbf',
    8: '#7d7d7d', 9: '#f4f4f4',
});
const TOLERANCE_GOLD = '#d8b23a';
const BREADBOARD_PITCH_MM = 2.54;
const CSS_PX_PER_MM = 96 / 25.4;
// Five occupied hole positions means four 2.54 mm pitch intervals.
const COMPACT_DEFAULT_SPAN_MM = 4 * BREADBOARD_PITCH_MM;
// Off the breadboard the resistor keeps the original six-pitch Wokwi pin
// positions (its free footprint), so only its legs are longer.
const LOOSE_LEAD_SPAN_MM = 15.5575;
const LOOSE_VIEW_WIDTH_MM = 15.645;
const BODY_LENGTH_MM = 2 * BREADBOARD_PITCH_MM;

function resistorBands(value) {
    const resistance = Math.max(0, Number.parseFloat(value) || 0);
    const exponent = resistance >= 1e10 ? 9 : resistance >= 1e9 ? 8 : resistance >= 1e8 ? 7
        : resistance >= 1e7 ? 6 : resistance >= 1e6 ? 5 : resistance >= 1e5 ? 4
            : resistance >= 1e4 ? 3 : resistance >= 1e3 ? 2 : resistance >= 1e2 ? 1
                : resistance >= 1e1 ? 0 : resistance >= 1 ? -1 : -2;
    const base = resistance === 0 ? 0 : Math.round(resistance / 10 ** exponent) % 100;
    return [BAND_COLORS[Math.floor(base / 10)], BAND_COLORS[base % 10], BAND_COLORS[exponent], TOLERANCE_GOLD];
}

function ohmsLabel(value) {
    const ohms = Math.max(0, Number.parseFloat(value) || 0);
    const [scaled, unit] = ohms >= 1e6 ? [ohms / 1e6, 'MΩ'] : ohms >= 1e3 ? [ohms / 1e3, 'kΩ'] : [ohms, 'Ω'];
    return `${Math.round(scaled * 100) / 100} ${unit}`;
}

/*
 * One body for every resistor: a beige 1/4 W "dog bone" two pitches long,
 * drawn lying along x from 0 to BODY_LENGTH_MM and centred on y = 0. The end
 * caps are a little fatter than the waist, as on a real carbon-film resistor.
 * Band one sits on the left cap, two and three in the waist, and the gold
 * tolerance band on the right cap after a gap, so the reading direction shows.
 */
const BODY_PATH = 'M0 0C0-.88.32-1.3.88-1.3c.44 0 .64.16.82.28h1.68c.18-.12.38-.28.82-.28.56 0 .88.42.88 1.3S4.76 1.3 4.2 1.3c-.44 0-.64-.16-.82-.28H1.7c-.18.12-.38.28-.82.28C.32 1.3 0 .88 0 0Z';
const BAND_SLOTS = Object.freeze([
    { x: .72, width: .42 }, { x: 1.86, width: .4 }, { x: 2.46, width: .4 }, { x: 3.96, width: .4 },
]);

function resistorBody(id, bands) {
    return svg`
        <defs>
            <linearGradient id=${`${id}-shade`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stop-color="#fff" stop-opacity=".55" />
                <stop offset=".28" stop-color="#fff" stop-opacity=".12" />
                <stop offset=".55" stop-color="#000" stop-opacity="0" />
                <stop offset="1" stop-color="#3a2410" stop-opacity=".38" />
            </linearGradient>
            <clipPath id=${`${id}-clip`}><path d=${BODY_PATH} /></clipPath>
        </defs>
        <path d=${BODY_PATH} fill="#e3c9a2" />
        <g clip-path=${`url(#${id}-clip)`}>
            ${BAND_SLOTS.map((slot, index) => svg`
                <rect x=${slot.x} y="-1.4" width=${slot.width} height="2.8" fill=${bands[index]} />`)}
            <rect x="-.1" y="-1.4" width="5.3" height="2.8" fill=${`url(#${id}-shade)`} />
        </g>
        <path d=${BODY_PATH} fill="none" stroke="#8d6a45" stroke-width=".09" stroke-linejoin="round" />`;
}

function lead(d) {
    return svg`
        <path d=${d} fill="none" stroke="#8a9097" stroke-width=".62" stroke-linecap="round" stroke-linejoin="round" />
        <path d=${d} fill="none" stroke="#d7dbe0" stroke-width=".22" stroke-linecap="round" stroke-linejoin="round" />`;
}

let nextBodyId = 0;

class ResistorVariantElement extends LitElement {
    static properties = {
        value: { type: String },
        leadSpanMm: { type: Number, attribute: 'lead-span-mm' },
    };
    static styles = css`
        :host { display: flex; width: 100%; height: 100%; }
        svg { display: block; width: 100%; height: 100%; overflow: visible; }
    `;

    constructor() {
        super();
        this.value = '220';
        this.leadSpanMm = COMPACT_DEFAULT_SPAN_MM;
        this._bodyId = `elera-resistor-${nextBodyId += 1}`;
    }
}

/** Lying flat: the same body for every lead span; only the legs get longer or shorter. */
class CompactResistorElement extends ResistorVariantElement {
    static properties = {
        ...ResistorVariantElement.properties,
        viewWidthMm: { type: Number, attribute: 'view-width-mm' },
    };

    /** Lead ends in CSS pixels, the same contract as a Wokwi element's pinInfo. */
    get pinInfo() {
        const span = Math.max(3 * BREADBOARD_PITCH_MM, Number(this.leadSpanMm) || COMPACT_DEFAULT_SPAN_MM);
        return [
            { name: '1', x: 0, y: 1.5 * CSS_PX_PER_MM, signals: [] },
            { name: '2', x: span * CSS_PX_PER_MM, y: 1.5 * CSS_PX_PER_MM, signals: [] },
        ];
    }

    render() {
        const span = Math.max(3 * BREADBOARD_PITCH_MM, Number(this.leadSpanMm) || COMPACT_DEFAULT_SPAN_MM);
        const width = Math.max(span, Number(this.viewWidthMm) || 0);
        const bodyLeft = (span - BODY_LENGTH_MM) / 2;
        return html`
            <svg viewBox=${`0 0 ${width} 3`} role="img" aria-label=${`Resistor, ${ohmsLabel(this.value)}`}>
                ${lead(`M0 1.5H${bodyLeft + .3}M${bodyLeft + BODY_LENGTH_MM - .3} 1.5H${span}`)}
                <g transform=${`translate(${bodyLeft} 1.5)`}>${resistorBody(this._bodyId, resistorBands(this.value))}</g>
            </svg>`;
    }
}

/** Standing up on leg 1, with leg 2 bent over the top into the next hole. */
class UprightResistorElement extends ResistorVariantElement {
    render() {
        // Native units: pins are 6 apart, one breadboard pitch.
        const scale = 2.1;
        const half = BODY_LENGTH_MM * scale / 2;
        const centreY = 7.9;
        return html`
            <svg viewBox="0 0 12 18" role="img" aria-label=${`Resistor standing up, ${ohmsLabel(this.value)}`}>
                ${lead(`M3 ${centreY + half - .6}V17`)}
                ${lead(`M3 ${centreY - half + .6}V2.2C3 .4 4.4 .2 6 .2s3 .2 3 2V17`)}
                <g transform=${`translate(3 ${centreY}) rotate(-90) scale(${scale}) translate(${-BODY_LENGTH_MM / 2} 0)`}>
                    ${resistorBody(this._bodyId, resistorBands(this.value))}
                </g>
            </svg>`;
    }
}

export const RESISTOR_PACKAGE_VISUALS = Object.freeze({
    compact: Object.freeze({
        tag: 'elera-compact-resistor',
        defaultSourceSize: Object.freeze({ width: COMPACT_DEFAULT_SPAN_MM, height: 3 }),
    }),
    upright: Object.freeze({
        tag: 'elera-upright-resistor',
        sourceSize: Object.freeze({ width: 12, height: 18 }),
        nativePins: Object.freeze({ '1': Object.freeze({ x: 3, y: 17 }), '2': Object.freeze({ x: 9, y: 17 }) }),
    }),
    // Off the breadboard: the same body, legs straight out. Sized in CSS
    // pixels like the Wokwi artwork it replaces, so the free footprint and
    // its pin calibration stay exactly as they were.
    'wokwi-original': Object.freeze({
        tag: 'elera-compact-resistor',
        leadSpanMm: LOOSE_LEAD_SPAN_MM,
        viewWidthMm: LOOSE_VIEW_WIDTH_MM,
        sourceSize: Object.freeze({ width: LOOSE_VIEW_WIDTH_MM * CSS_PX_PER_MM, height: 3 * CSS_PX_PER_MM }),
    }),
});

export function getResistorPackageVisual(footprint) {
    const visual = RESISTOR_PACKAGE_VISUALS[footprint?.visualVariant];
    if (!visual) return null;
    if (footprint.visualVariant !== 'compact') return visual;
    const width = Math.max(3, Number(footprint.leadSpan || 4)) * BREADBOARD_PITCH_MM;
    return {
        ...visual,
        leadSpanMm: width,
        sourceSize: Object.freeze({ width, height: 3 }),
        nativePins: Object.freeze({
            '1': Object.freeze({ x: 0, y: 1.5 }),
            '2': Object.freeze({ x: width, y: 1.5 }),
        }),
    };
}

if (typeof customElements !== 'undefined') {
    if (!customElements.get('elera-compact-resistor')) customElements.define('elera-compact-resistor', CompactResistorElement);
    if (!customElements.get('elera-upright-resistor')) customElements.define('elera-upright-resistor', UprightResistorElement);
}
