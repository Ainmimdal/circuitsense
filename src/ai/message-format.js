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

/**
 * Splits one line of Markdown text into inline parts: plain text, **bold**, *italic* and `code`.
 * @returns {Array<{type: 'text'|'bold'|'italic'|'code', text: string}>}
 */
export function parseInline(text) {
    const source = String(text ?? '');
    const parts = [];
    const pattern = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*/g;
    let last = 0;
    let match;
    while ((match = pattern.exec(source)) !== null) {
        if (match.index > last) parts.push({ type: 'text', text: source.slice(last, match.index) });
        if (match[1] != null) parts.push({ type: 'code', text: match[1] });
        else if (match[2] != null || match[3] != null) parts.push({ type: 'bold', text: match[2] ?? match[3] });
        else parts.push({ type: 'italic', text: match[4] });
        last = pattern.lastIndex;
    }
    if (last < source.length) parts.push({ type: 'text', text: source.slice(last) });
    return parts;
}

/**
 * Turns a plain-text part of a reply into blocks: headings, paragraphs and bullet or numbered lists.
 * @returns {Array<{type: 'heading'|'paragraph'|'list'|'table', text?: string, ordered?: boolean, items?: string[], rows?: string[][]}>}
 */
export function parseMarkdownBlocks(text) {
    const blocks = [];
    let paragraph = [];
    let list = null;
    let table = null;
    const flushTable = () => {
        if (table?.rows.length) blocks.push(table);
        table = null;
    };
    const flushParagraph = () => {
        if (paragraph.length) blocks.push({ type: 'paragraph', text: paragraph.join(' ') });
        paragraph = [];
    };
    const flushList = () => {
        if (list) blocks.push(list);
        list = null;
    };
    for (const raw of String(text ?? '').split('\n')) {
        const line = raw.trim();
        const heading = /^#{1,6}\s+(.*)$/.exec(line);
        const bullet = /^[-*•]\s+(.*)$/.exec(line);
        const numbered = /^\d+[.)]\s+(.*)$/.exec(line);
        if (/^\|.*\|$/.test(line)) {
            flushParagraph();
            flushList();
            const cells = line.slice(1, -1).split('|').map(cell => cell.trim());
            // The |---|---| line under the header only separates it.
            if (cells.every(cell => /^:?-{2,}:?$/.test(cell))) continue;
            table ||= { type: 'table', rows: [] };
            table.rows.push(cells);
            continue;
        }
        flushTable();
        if (!line) {
            flushParagraph();
            flushList();
        } else if (heading) {
            flushParagraph();
            flushList();
            blocks.push({ type: 'heading', text: heading[1] });
        } else if (bullet || numbered) {
            flushParagraph();
            const ordered = Boolean(numbered);
            if (list && list.ordered !== ordered) flushList();
            list ||= { type: 'list', ordered, items: [] };
            list.items.push((bullet || numbered)[1]);
        } else if (list && /^\s{2,}/.test(raw)) {
            list.items[list.items.length - 1] += ` ${line}`;
        } else {
            flushList();
            paragraph.push(line);
        }
    }
    flushParagraph();
    flushList();
    flushTable();
    return blocks;
}

const CPP_KEYWORDS = new Set(('auto bool break byte case char const continue default define do double else enum extern false float for if include '
    + 'int long return short signed sizeof static struct switch true typedef unsigned void volatile while class public private new delete '
    + 'uint8_t uint16_t uint32_t int8_t int16_t int32_t String boolean word HIGH LOW INPUT OUTPUT INPUT_PULLUP LED_BUILTIN').split(' '));

/**
 * Splits Arduino (C++) code into tokens for colouring: comment, string, number, keyword, function, or plain text.
 * @returns {Array<{type: 'comment'|'string'|'number'|'keyword'|'function'|'text', text: string}>}
 */
export function highlightCode(code) {
    const source = String(code ?? '');
    const tokens = [];
    const pattern = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|(#\s*\w+)|\b(\d+(?:\.\d+)?[uUlLfF]*|0x[0-9a-fA-F]+)\b|\b([A-Za-z_]\w*)(?=\s*\()|\b([A-Za-z_]\w*)\b/g;
    let last = 0;
    let match;
    const push = (type, text) => {
        const previous = tokens[tokens.length - 1];
        if (type === 'text' && previous?.type === 'text') previous.text += text;
        else tokens.push({ type, text });
    };
    while ((match = pattern.exec(source)) !== null) {
        if (match.index > last) push('text', source.slice(last, match.index));
        if (match[1]) push('comment', match[1]);
        else if (match[2]) push('string', match[2]);
        else if (match[3]) push('keyword', match[3]);
        else if (match[4]) push('number', match[4]);
        else if (match[5]) push(CPP_KEYWORDS.has(match[5]) ? 'keyword' : 'function', match[5]);
        else push(CPP_KEYWORDS.has(match[6]) ? 'keyword' : 'text', match[6]);
        last = pattern.lastIndex;
    }
    if (last < source.length) push('text', source.slice(last));
    return tokens;
}

/** True when a code block is a whole Arduino sketch (it has setup() and loop()), not a snippet. */
export function isWholeSketch(code) {
    const text = String(code ?? '');
    return /\bvoid\s+setup\s*\(/.test(text) && /\bvoid\s+loop\s*\(/.test(text);
}
