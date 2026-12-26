import test from 'node:test';
import assert from 'node:assert/strict';

import { componentLibrary, setCustomComponentRemoved } from '../src/component-library.js';
import { installProjectParts } from '../src/core/project-parts.js';
import { buildGuitarAmpProject, GUITAR_AMP_PARTS } from '../src/lessons/guitar-amp.js';

const project = buildGuitarAmpProject();
installProjectParts(project);
const chipId = GUITAR_AMP_PARTS.lm386.id;

test('deleting a part from My parts keeps its drawing so circuits that use it still open', () => {
    assert.equal(setCustomComponentRemoved(chipId, true), true);
    assert.equal(componentLibrary[chipId].removedFromLibrary, true);
    assert.ok(componentLibrary[chipId].customPins.length > 0);
    setCustomComponentRemoved(chipId, false);
});

test('built-in parts cannot be deleted', () => {
    assert.equal(setCustomComponentRemoved('led', true), false);
    assert.equal(componentLibrary.led.removedFromLibrary, undefined);
});

test('opening a circuit that uses a deleted part brings it back to My parts', () => {
    setCustomComponentRemoved(chipId, true);
    installProjectParts(project);
    assert.equal(componentLibrary[chipId].removedFromLibrary, undefined);
});

test('opening a circuit that does not use a deleted part leaves it deleted', () => {
    setCustomComponentRemoved(chipId, true);
    installProjectParts({ components: [], properties: {} });
    assert.equal(componentLibrary[chipId].removedFromLibrary, true);
    setCustomComponentRemoved(chipId, false);
});
