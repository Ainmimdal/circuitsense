// Size, framing and file name for "Export image". Pure, so it runs under Node.

// About 400 dpi at real size: sharp in a report or on a slide, still a modest file.
export const EXPORT_PIXELS_PER_MM = 16;
export const EXPORT_MARGIN_MM = 6;
// Browsers refuse canvases past these (Safari caps the area at 16.7M pixels).
export const EXPORT_MAX_SIDE = 8192;
export const EXPORT_MAX_AREA = 16_000_000;
// White reads best pasted into Word or Google Docs; JPEG has no transparency anyway.
export const EXPORT_BACKGROUND = '#ffffff';

const IMAGE_TYPES = Object.freeze({
    png: { mime: 'image/png', extension: 'png' },
    jpg: { mime: 'image/jpeg', extension: 'jpg' },
});

export function imageExportType(format) {
    const key = String(format || '').toLowerCase();
    return IMAGE_TYPES[key === 'jpeg' ? 'jpg' : key] || IMAGE_TYPES.png;
}

/** Union of finite {x, y, width, height} rectangles (millimetres), or null when there are none. */
export function unionBounds(rects) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const rect of rects || []) {
        if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) continue;
        if (rect.width < 0 || rect.height < 0) continue;
        minX = Math.min(minX, rect.x);
        minY = Math.min(minY, rect.y);
        maxX = Math.max(maxX, rect.x + rect.width);
        maxY = Math.max(maxY, rect.y + rect.height);
    }
    if (minX === Infinity) return null;
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * The world area to export and its pixel size: the circuit's bounds plus a margin,
 * at EXPORT_PIXELS_PER_MM, scaled down only when the browser could not hold the canvas.
 */
export function planImageExport(rects, {
    margin = EXPORT_MARGIN_MM,
    pixelsPerMm = EXPORT_PIXELS_PER_MM,
    maxSide = EXPORT_MAX_SIDE,
    maxArea = EXPORT_MAX_AREA,
} = {}) {
    const content = unionBounds(rects);
    if (!content) return null;
    const bounds = {
        x: content.x - margin,
        y: content.y - margin,
        width: Math.max(content.width, 1) + margin * 2,
        height: Math.max(content.height, 1) + margin * 2,
    };
    let scale = pixelsPerMm;
    scale = Math.min(scale, maxSide / bounds.width, maxSide / bounds.height);
    scale = Math.min(scale, Math.sqrt(maxArea / (bounds.width * bounds.height)));
    const width = Math.max(1, Math.floor(bounds.width * scale));
    const height = Math.max(1, Math.floor(bounds.height * scale));
    return { bounds, scale, width, height };
}

/** "Traffic light" + 2026-12-18 -> "traffic-light-2026-12-18.png". */
export function imageExportFilename(name, format = 'png', date = new Date()) {
    const slug = String(name || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60)
        .replace(/-+$/g, '') || 'circuit';
    const pad = value => String(value).padStart(2, '0');
    const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    return `${slug}-${day}.${imageExportType(format).extension}`;
}
