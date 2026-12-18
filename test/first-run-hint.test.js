import test from 'node:test';
import assert from 'node:assert/strict';
import { firstRunHint } from '../src/core/first-run-hint.js';

test('first-run hint points to the plug button when the library is folded away', () => {
    assert.match(firstRunHint(true), /plug button/);
    assert.match(firstRunHint(false), /^Drag a component/);
});
