import Konva from 'konva';
import { componentWorldTransform } from '../physical/model.js';
import { getFootprintDefinition } from '../physical/footprints.js';
import { BREADBOARD_COLORS } from '../core/breadboard-artwork.js';
import { EXPORT_BACKGROUND, imageExportType, planImageExport } from '../core/image-export.js';

// Renders the circuit on a <circuit-canvas> to a PNG or JPEG Blob for documentation.
// The part artwork is DOM (Wokwi elements, images) between two Konva canvases, so a
// plain stage.toDataURL() would leave every part out. This draws the three in order:
// breadboards and chip packages, then each part's SVG/canvas/image, then the wires.
// Editor-only things (dot grid, pin markers, selection, hover glow, lesson ghost,
// drawing previews) are never copied. The live canvas is not touched.

const WIRE_STYLE = { opacity: 1, strokeWidth: .72, shadowColor: '#000', shadowBlur: .55, shadowOffsetY: .28, shadowOpacity: .7 };

function contentRects(host) {
    const rects = [];
    const of = (nodes, layer) => {
        for (const node of nodes) rects.push(node.getClientRect({ relativeTo: layer, skipShadow: true }));
    };
    of(host.boardLayer.getChildren(), host.lowerLayer);
    of(host.componentLayer.getChildren(), host.lowerLayer);
    of(host.wireLayer.getChildren(node => node.id().startsWith('wire:')), host.upperLayer);
    return rects;
}

function exportLayer(plan) {
    const stage = new Konva.Stage({ container: document.createElement('div'), width: 1, height: 1 });
    const layer = new Konva.Layer({
        x: -plan.bounds.x * plan.scale, y: -plan.bounds.y * plan.scale,
        scaleX: plan.scale, scaleY: plan.scale, listening: false,
    });
    stage.add(layer);
    return { stage, layer };
}

function renderLayer(plan, addNodes) {
    const { stage, layer } = exportLayer(plan);
    try {
        addNodes(layer);
        return layer.toCanvas({ x: 0, y: 0, width: plan.width, height: plan.height, pixelRatio: 1 });
    } finally {
        stage.destroy();
    }
}

function lowerNodes(host, layer) {
    const selection = host._themeColor('--primary-hover');
    for (const board of host.boardLayer.getChildren()) {
        const copy = board.clone();
        copy.clearCache();
        copy.findOne('.board-body')?.setAttrs({ stroke: BREADBOARD_COLORS.bodyEdge, strokeWidth: .3 });
        layer.add(copy);
    }
    for (const component of host.componentLayer.getChildren()) {
        const copy = component.clone();
        copy.find('.semantic-terminal').forEach(node => node.destroy());
        // Chip packages draw a highlighted outline while selected.
        for (const body of copy.find('.component-body')) {
            if (body.stroke() === selection) body.setAttrs({ stroke: '#52525b', strokeWidth: .3 });
        }
        layer.add(copy);
    }
}

function upperNodes(host, layer) {
    for (const wire of host.wireLayer.getChildren(node => node.id().startsWith('wire:'))) {
        layer.add(wire.clone(WIRE_STYLE));
    }
}

function shadowStyles(root) {
    const sheets = [...(root.adoptedStyleSheets || [])].map(sheet => {
        try {
            return [...sheet.cssRules].map(rule => rule.cssText).join('\n');
        } catch {
            return '';
        }
    });
    const inline = [...root.querySelectorAll('style')].map(style => style.textContent);
    return [...sheets, ...inline].join('\n');
}

function loadImage(src) {
    const image = new Image();
    image.decoding = 'sync';
    image.src = src;
    return image.decode().then(() => image);
}

// An SVG drawn as an image is rasterized at its width/height, so it is enlarged to the
// export size first and stays sharp.
async function svgImage(svg, root, density) {
    const width = svg.clientWidth || svg.getBoundingClientRect().width;
    const height = svg.clientHeight || svg.getBoundingClientRect().height;
    if (!width || !height) return null;
    const copy = svg.cloneNode(true);
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    copy.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    if (!copy.getAttribute('viewBox')) copy.setAttribute('viewBox', `0 0 ${width} ${height}`);
    copy.setAttribute('width', String(Math.ceil(width * density)));
    copy.setAttribute('height', String(Math.ceil(height * density)));
    const computed = getComputedStyle(svg);
    copy.style.fontFamily = computed.fontFamily;
    copy.style.color = computed.color;
    copy.style.transform = '';
    const css = shadowStyles(root);
    if (css) {
        const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
        style.textContent = css;
        copy.insertBefore(style, copy.firstChild);
    }
    const xml = new XMLSerializer().serializeToString(copy);
    const image = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`);
    return { image, width, height };
}

function layoutOffset(element, host) {
    let x = 0, y = 0;
    for (let node = element; node && node !== host && node instanceof HTMLElement; node = node.offsetParent) {
        x += node.offsetLeft;
        y += node.offsetTop;
        if (!node.offsetParent || !host.shadowRoot?.contains(node.offsetParent)) break;
    }
    return { x, y };
}

async function drawArtwork(context, host, wrapper, plan) {
    const component = host.store.project.components.find(item => item.id === wrapper.dataset.componentId);
    const footprint = getFootprintDefinition(component?.footprintId);
    const artwork = wrapper.querySelector('.component-artwork');
    if (!component || !footprint || !artwork) return;
    const sourceWidth = Number(artwork.dataset.sourceWidth || 120);
    const sourceHeight = Number(artwork.dataset.sourceHeight || 80);
    const transform = componentWorldTransform(host.store.project, component);
    const placement = host._artworkPlacement(component, footprint, sourceWidth, sourceHeight);
    const density = plan.scale * placement.scale;
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.translate(-plan.bounds.x * plan.scale, -plan.bounds.y * plan.scale);
    context.scale(plan.scale, plan.scale);
    context.translate(transform.x, transform.y);
    context.rotate((transform.rotation || 0) * Math.PI / 180);
    context.translate(placement.x, placement.y);
    context.rotate((placement.rotation || 0) * Math.PI / 180);
    context.scale(placement.scale, placement.scale);
    try {
        if (artwork instanceof HTMLImageElement) {
            if (artwork.complete && artwork.naturalWidth) context.drawImage(artwork, 0, 0, sourceWidth, sourceHeight);
            return;
        }
        const root = artwork.shadowRoot || artwork;
        const svgs = [...root.querySelectorAll('svg')].filter(svg => !svg.parentElement?.closest('svg'));
        for (const svg of svgs) {
            const drawn = await svgImage(svg, root, density);
            if (drawn) context.drawImage(drawn.image, 0, 0, drawn.width, drawn.height);
        }
        // OLED and TFT screens paint their pixels into a <canvas> over the SVG.
        for (const canvas of root.querySelectorAll('canvas')) {
            if (!canvas.width || !canvas.height) continue;
            const offset = layoutOffset(canvas, artwork);
            context.imageSmoothingEnabled = !canvas.classList.contains('pixelated');
            context.drawImage(canvas, offset.x, offset.y, canvas.clientWidth || canvas.width, canvas.clientHeight || canvas.height);
            context.imageSmoothingEnabled = true;
        }
    } catch (error) {
        console.warn('Part artwork could not be drawn into the image', component.definitionId, error);
    } finally {
        context.restore();
    }
}

/** Resolves to { blob, width, height }, or null when the canvas is empty. */
export async function renderCircuitImage(host, format = 'png') {
    if (!host?.stage) return null;
    const plan = planImageExport(contentRects(host));
    if (!plan) return null;
    const type = imageExportType(format);
    const output = document.createElement('canvas');
    output.width = plan.width;
    output.height = plan.height;
    const context = output.getContext('2d');
    context.fillStyle = EXPORT_BACKGROUND;
    context.fillRect(0, 0, plan.width, plan.height);
    context.drawImage(renderLayer(plan, layer => lowerNodes(host, layer)), 0, 0);
    for (const wrapper of host.visualLayer?.children || []) {
        if (wrapper.classList.contains('lesson-ghost')) continue;
        await drawArtwork(context, host, wrapper, plan);
    }
    context.drawImage(renderLayer(plan, layer => upperNodes(host, layer)), 0, 0);
    const blob = await new Promise(resolve => output.toBlob(resolve, type.mime, .92));
    return blob ? { blob, width: plan.width, height: plan.height } : null;
}
