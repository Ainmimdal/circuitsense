import test from 'node:test';
import assert from 'node:assert/strict';
import { splitFencedCode, toolDisplayName } from '../src/ai/message-format.js';

test('plain text stays a single text part', () => {
    assert.deepEqual(splitFencedCode('Hello there'), [{ type: 'text', text: 'Hello there' }]);
});

test('fenced code is split out with its language', () => {
    const parts = splitFencedCode('Upload this:\n```cpp\nvoid setup() {}\n```\nThen press Run.');
    assert.deepEqual(parts, [
        { type: 'text', text: 'Upload this:' },
        { type: 'code', lang: 'cpp', text: 'void setup() {}' },
        { type: 'text', text: 'Then press Run.' },
    ]);
});

test('an unclosed fence (still streaming) runs to the end', () => {
    const parts = splitFencedCode('Code:\n```\nint led = 13;');
    assert.deepEqual(parts, [
        { type: 'text', text: 'Code:' },
        { type: 'code', lang: '', text: 'int led = 13;' },
    ]);
});

test('two code blocks keep their order', () => {
    const parts = splitFencedCode('```js\na\n```\nmid\n```py\nb\n```');
    assert.deepEqual(parts.map(p => p.type), ['code', 'text', 'code']);
    assert.equal(parts[2].lang, 'py');
});

test('tool ids read as plain words', () => {
    assert.equal(toolDisplayName('place_components'), 'Place components');
    assert.equal(toolDisplayName('validate_circuit'), 'Validate circuit');
    assert.equal(toolDisplayName(''), 'Tool');
});

test('replies render as Markdown blocks with inline bold and code', async () => {
    const { parseMarkdownBlocks, parseInline } = await import('../src/ai/message-format.js');
    const blocks = parseMarkdownBlocks('## Wiring\nThe LED goes on **pin 9**.\n\n- Long leg to `D9`\n- Short leg to GND\n\n1. Upload\n2. Watch');
    assert.deepEqual(blocks.map(block => block.type), ['heading', 'paragraph', 'list', 'list']);
    assert.equal(blocks[2].ordered, false);
    assert.deepEqual(blocks[3].items, ['Upload', 'Watch']);
    assert.deepEqual(parseInline('on **pin 9** via `D9`'), [
        { type: 'text', text: 'on ' }, { type: 'bold', text: 'pin 9' }, { type: 'text', text: ' via ' }, { type: 'code', text: 'D9' },
    ]);
});

test('Arduino code is split into coloured tokens and whole sketches are recognised', async () => {
    const { highlightCode, isWholeSketch } = await import('../src/ai/message-format.js');
    const tokens = highlightCode('// blink\nconst int LED = 9; // pin\nvoid setup() { pinMode(LED, OUTPUT); Serial.print("hi"); }');
    assert.equal(tokens.map(token => token.text).join(''), '// blink\nconst int LED = 9; // pin\nvoid setup() { pinMode(LED, OUTPUT); Serial.print("hi"); }');
    assert.deepEqual(tokens.filter(token => token.type === 'comment').map(token => token.text), ['// blink', '// pin']);
    assert.ok(tokens.some(token => token.type === 'keyword' && token.text === 'const'));
    assert.ok(tokens.some(token => token.type === 'number' && token.text === '9'));
    assert.ok(tokens.some(token => token.type === 'function' && token.text === 'pinMode'));
    assert.ok(tokens.some(token => token.type === 'string' && token.text === '"hi"'));
    assert.equal(isWholeSketch('void setup() {}\nvoid loop() {}'), true);
    assert.equal(isWholeSketch('digitalWrite(9, HIGH);'), false);
});

test('Markdown tables become table blocks without the separator line', async () => {
    const { parseMarkdownBlocks } = await import('../src/ai/message-format.js');
    const blocks = parseMarkdownBlocks('Wires:\n| From | To |\n|---|:---:|\n| D9 | LED |\nDone.');
    assert.deepEqual(blocks.map(block => block.type), ['paragraph', 'table', 'paragraph']);
    assert.deepEqual(blocks[1].rows, [['From', 'To'], ['D9', 'LED']]);
});
