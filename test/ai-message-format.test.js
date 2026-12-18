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
