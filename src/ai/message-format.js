/** Pure helpers that shape AI chat messages for display. No DOM. */

/**
 * Splits assistant text into plain-text and fenced-code parts so code shows in a
 * code block instead of raw ``` markers. An unclosed fence runs to the end.
 * @returns {Array<{type: 'text'|'code', text: string, lang?: string}>}
 */
export function splitFencedCode(text) {
    const source = String(text ?? '');
    const parts = [];
    const fence = /```([\w+#.-]*)[^\n]*\n?([\s\S]*?)(?:```|$)/g;
    let last = 0;
    let match;
    while ((match = fence.exec(source)) !== null) {
        if (match.index === source.length) break;
        const before = source.slice(last, match.index).replace(/\n$/, '');
        if (before.trim()) parts.push({ type: 'text', text: before });
        const code = match[2].replace(/\n$/, '');
        if (code.trim()) parts.push({ type: 'code', lang: match[1] || '', text: code });
        last = fence.lastIndex;
        if (fence.lastIndex === match.index) fence.lastIndex++;
    }
    const rest = source.slice(last).replace(/^\n/, '');
    if (rest.trim()) parts.push({ type: 'text', text: rest });
    return parts.length ? parts : [{ type: 'text', text: source }];
}

/** Turns a tool id like `place_components` into a readable label, "Place components". */
export function toolDisplayName(name) {
    const words = String(name ?? '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!words) return 'Tool';
    return words.charAt(0).toUpperCase() + words.slice(1);
}
