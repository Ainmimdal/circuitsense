import test from 'node:test';
import assert from 'node:assert/strict';

import {
    LOAD_FAILED_MESSAGE, reloadAfterFailedLoad, reloadForNewBuild, resetStaleBuildState, takeReopenCode,
} from '../src/utils/stale-build.js';

function fakeStorage() {
    const values = new Map();
    return {
        getItem: key => (values.has(key) ? values.get(key) : null),
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: key => values.delete(key),
    };
}

function fakeLocation() {
    return { reloads: 0, reload() { this.reloads += 1; } };
}

test('a tab from an old build reloads once and reopens the code panel', () => {
    resetStaleBuildState();
    const storage = fakeStorage();
    const location = fakeLocation();
    assert.equal(reloadForNewBuild({ reopenCode: true, storage, location, now: 1000 }), true);
    assert.equal(location.reloads, 1);
    assert.equal(takeReopenCode(storage), true);
    assert.equal(takeReopenCode(storage), false, 'the panel reopens only once');
});

test('two failures from one old build reload only once', () => {
    resetStaleBuildState();
    const storage = fakeStorage();
    const location = fakeLocation();
    reloadForNewBuild({ storage, location, now: 1000 });
    reloadForNewBuild({ storage, location, now: 1001 });
    assert.equal(location.reloads, 1);
});

test('a failure right after a reload is a connection problem, so it does not loop', () => {
    resetStaleBuildState();
    const storage = fakeStorage();
    const location = fakeLocation();
    reloadForNewBuild({ storage, location, now: 1000 });
    resetStaleBuildState(); // the page reloaded
    const told = [];
    reloadAfterFailedLoad({ storage, location, now: 5000, notify: (message, tone) => told.push([message, tone]) });
    assert.equal(location.reloads, 1);
    assert.deepEqual(told, [[LOAD_FAILED_MESSAGE, 'error']]);
});

test('a later deploy reloads again', () => {
    resetStaleBuildState();
    const storage = fakeStorage();
    const location = fakeLocation();
    reloadForNewBuild({ storage, location, now: 1000 });
    resetStaleBuildState();
    reloadForNewBuild({ storage, location, now: 1000 + 60 * 60 * 1000 });
    assert.equal(location.reloads, 2);
});
