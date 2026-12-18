import { css, svg, nothing } from 'lit';

// Small looping pictures for the tour steps whose control is a gesture rather
// than a button: drawing a wire with bends, reshaping it, picking a colour,
// box-selecting and panning. They are SVG with SMIL animation, so they need no
// script, and with `still` they show their last frame without movement.

const DURATION = '4.8s';
const CURSOR = 'M0 0 L0 13 L3.6 9.6 L6.2 15 L8.4 14 L5.8 8.8 L10.4 8.8 Z';

// One SMIL animation, or nothing when motion is off (the base attributes then
// show the finished picture).
function anim(still, attributeName, values, keyTimes, extra = {}) {
    if (still) return nothing;
    return svg`<animate attributeName=${attributeName} values=${values} keyTimes=${keyTimes}
        dur=${DURATION} repeatCount="indefinite" calcMode=${extra.calcMode || 'linear'}></animate>`;
}

function move(still, values, keyTimes) {
    if (still) return nothing;
    return svg`<animateTransform attributeName="transform" type="translate" values=${values} keyTimes=${keyTimes}
        dur=${DURATION} repeatCount="indefinite"></animateTransform>`;
}

// A ring that pops at each click time. `times` are fractions of the loop.
function clicks(still, x, y, times) {
    if (still) return nothing;
    const keys = [0];
    const radius = [0];
    const opacity = [0];
    for (const time of times) {
        keys.push(time, Math.min(time + 0.05, 0.999));
        radius.push(2, 11);
        opacity.push(0.9, 0);
    }
    keys.push(1);
    radius.push(0);
    opacity.push(0);
    const keyTimes = keys.join(';');
    return svg`<circle class="click" cx=${x} cy=${y} r="0">
        <animate attributeName="r" values=${radius.join(';')} keyTimes=${keyTimes} dur=${DURATION} repeatCount="indefinite"></animate>
        <animate attributeName="opacity" values=${opacity.join(';')} keyTimes=${keyTimes} dur=${DURATION} repeatCount="indefinite"></animate>
    </circle>`;
}

function cursor(still, points, keyTimes, rest) {
    const values = points.map(([x, y]) => `${x} ${y}`).join(';');
    const [x, y] = rest ?? points[points.length - 1];
    return svg`<g transform=${`translate(${x} ${y})`}>
        ${move(still, values, keyTimes)}
        <path class="cursor" d=${CURSOR}></path>
    </g>`;
}

function pin(x, y, label) {
    return svg`<rect class="pin" x=${x - 5} y=${y - 5} width="10" height="10" rx="2"></rect>
        ${label ? svg`<text class="label" x=${x} y=${y - 10} text-anchor="middle">${label}</text>` : nothing}`;
}

// Click a pin, click twice in empty space for two bends, finish on a pin.
function wireDemo(still) {
    const a = [34, 78];
    const b1 = [132, 78];
    const b2 = [132, 30];
    const b = [232, 30];
    const length = 98 + 48 + 100;
    const times = '0;0.08;0.3;0.36;0.5;0.56;0.76;1';
    return svg`
        ${pin(...a, 'D13')}
        ${pin(...b, 'LED')}
        <polyline class="wire" points=${[a, b1, b2, b].map(p => p.join(',')).join(' ')}
            stroke="#43a047" stroke-dasharray=${length} stroke-dashoffset="0">
            ${anim(still, 'stroke-dashoffset', `${length};${length};${length - 98};${length - 98};100;100;0;0`, times)}
        </polyline>
        <circle class="bend" cx=${b1[0]} cy=${b1[1]} r="3.4">${anim(still, 'opacity', '0;0;0;1;1', '0;0.29;0.3;0.31;1', { calcMode: 'discrete' })}</circle>
        <circle class="bend" cx=${b2[0]} cy=${b2[1]} r="3.4">${anim(still, 'opacity', '0;0;1;1', '0;0.5;0.51;1', { calcMode: 'discrete' })}</circle>
        ${clicks(still, ...a, [0.04])}
        ${clicks(still, ...b1, [0.3])}
        ${clicks(still, ...b2, [0.5])}
        ${clicks(still, ...b, [0.76])}
        ${cursor(still, [a, a, b1, b1, b2, b2, b, b], times)}
        <text class="caption" x="132" y="104" text-anchor="middle">click pin · click to bend · click pin</text>
    `;
}

// Double-click a straight wire to add a point, then drag the point.
function reshapeDemo(still) {
    const a = [34, 70];
    const b = [232, 70];
    const flat = `${a.join(',')} 133,70 ${b.join(',')}`;
    const bent = `${a.join(',')} 133,26 ${b.join(',')}`;
    const times = '0;0.2;0.34;0.6;0.88;1';
    return svg`
        ${pin(...a)}
        ${pin(...b)}
        <polyline class="wire" points=${bent} stroke="#1e88e5">
            ${anim(still, 'points', `${flat};${flat};${flat};${bent};${bent};${flat}`, times)}
        </polyline>
        <circle class="handle" cx="133" cy="26" r="5">
            ${anim(still, 'cy', '70;70;70;26;26;70', times)}
            ${anim(still, 'opacity', '0;0;1;1;1;0', '0;0.22;0.24;0.6;0.88;1')}
        </circle>
        ${clicks(still, 133, 70, [0.15, 0.21])}
        ${cursor(still, [[150, 90], [133, 70], [133, 70], [133, 26], [133, 26], [150, 90]], times, [133, 26])}
        <text class="caption" x="132" y="104" text-anchor="middle">double-click · drag the point</text>
    `;
}

// Ground and power wires come black and red; a chosen wire changes colour.
function colourDemo(still) {
    const swatches = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa'];
    const times = '0;0.2;0.32;0.5;0.62;1';
    return svg`
        <line class="wire outline" x1="20" y1="18" x2="120" y2="18"></line>
        <line class="wire" x1="20" y1="18" x2="120" y2="18" stroke="#212121"></line>
        <text class="label" x="126" y="22">GND</text>
        <line class="wire" x1="20" y1="36" x2="120" y2="36" stroke="#e53935"></line>
        <text class="label" x="126" y="40">5V</text>
        <line class="wire selected" x1="20" y1="58" x2="120" y2="58" stroke="#8e24aa">
            ${anim(still, 'stroke', '#fdd835;#fdd835;#1e88e5;#1e88e5;#8e24aa;#8e24aa', times, { calcMode: 'discrete' })}
        </line>
        <text class="label" x="126" y="62">D9</text>
        ${swatches.map((colour, index) => svg`<rect class="swatch" x=${20 + index * 26} y="76" width="18" height="18" rx="4" fill=${colour}></rect>`)}
        ${clicks(still, 133, 85, [0.32])}
        ${clicks(still, 159, 85, [0.62])}
        ${cursor(still, [[210, 60], [210, 60], [133, 85], [133, 85], [159, 85], [210, 60]], times, [159, 85])}
    `;
}

// Drag a box over two parts, they light up, then R turns them.
function selectDemo(still) {
    const times = '0;0.1;0.4;0.55;0.75;1';
    return svg`
        <g>
            <g transform="rotate(90 92 50)">
                ${still ? nothing : svg`<animateTransform attributeName="transform" type="rotate"
                    values="0 92 50;0 92 50;0 92 50;0 92 50;90 92 50;90 92 50" keyTimes=${times} dur=${DURATION} repeatCount="indefinite"></animateTransform>`}
                <rect class="part" x="62" y="38" width="26" height="24" rx="3"></rect>
                <rect class="part" x="96" y="44" width="22" height="12" rx="3"></rect>
                <g class="picked">
                    ${anim(still, 'opacity', '0;0;0;1;1;0', times, { calcMode: 'discrete' })}
                    <rect x="62" y="38" width="26" height="24" rx="3"></rect>
                    <rect x="96" y="44" width="22" height="12" rx="3"></rect>
                </g>
            </g>
        </g>
        <rect class="part" x="200" y="34" width="34" height="32" rx="3"></rect>
        <rect class="marquee" x="48" y="24" width="88" height="54">
            ${anim(still, 'width', '0;0;88;88;88;0', times)}
            ${anim(still, 'height', '0;0;54;54;54;0', times)}
            ${anim(still, 'opacity', '0;1;1;0;0;0', times)}
        </rect>
        ${cursor(still, [[48, 24], [48, 24], [136, 78], [136, 78], [150, 90], [48, 24]], times, [150, 90])}
        <g class="key" transform="translate(170 82)">
            <rect width="18" height="16" rx="3"></rect><text x="9" y="12" text-anchor="middle">R</text>
            ${anim(still, 'opacity', '0.35;0.35;0.35;0.35;1;0.35', '0;0.1;0.4;0.6;0.66;1')}
        </g>
        <g class="key" transform="translate(194 82)"><rect width="30" height="16" rx="3"></rect><text x="15" y="12" text-anchor="middle">Del</text></g>
    `;
}

// Hold Space and drag: the whole board slides with the pointer.
function panDemo(still) {
    const times = '0;0.15;0.5;0.65;1';
    const holes = [];
    for (let row = 0; row < 4; row += 1) {
        for (let col = 0; col < 12; col += 1) holes.push(svg`<circle class="hole" cx=${12 + col * 9} cy=${12 + row * 9} r="1.6"></circle>`);
    }
    return svg`
        <g transform="translate(70 22)">
            ${move(still, '70 22;70 22;10 32;10 32;70 22', times)}
            <rect class="board" width="124" height="48" rx="4"></rect>
            ${holes}
            <rect class="part" x="30" y="18" width="16" height="12" rx="2"></rect>
        </g>
        <g transform="translate(210 46)">
            ${move(still, '210 46;210 46;150 56;150 56;210 46', times)}
            <path class="cursor" d="M0 0 L0 13 L3.6 9.6 L6.2 15 L8.4 14 L5.8 8.8 L10.4 8.8 Z"></path>
        </g>
        <g class="key" transform="translate(16 82)">
            <rect width="44" height="16" rx="3"></rect><text x="22" y="12" text-anchor="middle">Space</text>
            ${anim(still, 'opacity', '0.35;1;1;1;0.35', times)}
        </g>
        <text class="caption" x="150" y="104" text-anchor="middle">hold Space · drag</text>
    `;
}

const DEMOS = { wire: wireDemo, reshape: reshapeDemo, colour: colourDemo, select: selectDemo, pan: panDemo };

export function tourDemo(name, { still = false } = {}) {
    const draw = DEMOS[name];
    if (!draw) return nothing;
    return svg`<svg class="demo" viewBox="0 0 264 110" role="img" aria-hidden="true">${draw(still)}</svg>`;
}

export const tourDemoStyles = css`
  .demo-frame {
    margin: 2px 0 10px;
    border: 1px solid var(--panel-border);
    border-radius: 8px;
    background:
      radial-gradient(circle, color-mix(in srgb, var(--panel-border) 80%, transparent) 1px, transparent 1.4px) 0 0 / 12px 12px,
      color-mix(in srgb, var(--panel) 70%, #000 30%);
  }
  .demo { display: block; width: 100%; height: auto; }
  .demo .pin { fill: #c9a227; stroke: #8a6d12; stroke-width: 1; }
  .demo .wire { fill: none; stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; }
  .demo .wire.outline { stroke: color-mix(in srgb, var(--text) 45%, transparent); stroke-width: 6; }
  .demo .wire.selected { filter: drop-shadow(0 0 3px var(--accent)); }
  .demo .bend, .demo .handle { fill: var(--panel); stroke: var(--accent); stroke-width: 2; }
  .demo .click { fill: none; stroke: var(--accent); stroke-width: 2; }
  .demo .cursor { fill: #fff; stroke: #111; stroke-width: 1; stroke-linejoin: round; }
  .demo .label, .demo .caption, .demo .key text { fill: var(--text-muted, var(--text)); font: 9px var(--font-tech, ui-monospace, monospace); }
  .demo .caption { font-size: 9.5px; }
  .demo .swatch { stroke: var(--panel-border); stroke-width: 1.5; }
  .demo .part { fill: color-mix(in srgb, var(--panel) 60%, #fff 12%); stroke: var(--panel-border); stroke-width: 1.5; }
  .demo .picked rect { fill: none; stroke: var(--accent); stroke-width: 2; }
  .demo .marquee { fill: color-mix(in srgb, var(--accent) 14%, transparent); stroke: var(--accent); stroke-width: 1; stroke-dasharray: 4 3; }
  .demo .key rect { fill: var(--panel); stroke: var(--panel-border); stroke-width: 1; }
  .demo .board { fill: #e9e4d8; stroke: #bdb6a4; stroke-width: 1; }
  .demo .hole { fill: #6d675a; }
`;
