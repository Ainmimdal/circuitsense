import test from 'node:test';
import assert from 'node:assert/strict';
import { ActivityLog, ACTIVITY_QUEUE_KEY, inferUatTask } from '../src/persistence/activity-log.js';
import { ProjectLibrary } from '../src/persistence/project-library.js';
import { createMemoryProjectStore } from '../src/persistence/local-project-store.js';
import { UAT_STARTER_PROJECTS } from '../src/persistence/uat-starter-projects.js';

function memoryStorage() {
    const values = new Map();
    return {
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: key => values.delete(key),
    };
}

function fakeClient({ fail = 0 } = {}) {
    const rows = new Map();
    let failures = fail;
    return {
        rows,
        from(table) {
            assert.equal(table, 'uat_events');
            return {
                async upsert(batch, options) {
                    assert.deepEqual(options, { onConflict: 'session_id,seq', ignoreDuplicates: true });
                    if (failures-- > 0) return { error: new Error('offline') };
                    for (const row of batch) if (!rows.has(`${row.session_id}:${row.seq}`)) rows.set(`${row.session_id}:${row.seq}`, row);
                    return { error: null };
                },
            };
        },
    };
}

function makeLog(options = {}) {
    let now = Date.UTC(2026, 11, 18, 12, 0, 0);
    const log = new ActivityLog({ storage: memoryStorage(), now: () => now, sessionId: 'session-a', uploadDelay: null, enabled: true, ...options });
    log.tick = seconds => { now += seconds * 1000; };
    return log;
}

test('events are numbered, timed and kept on the device before anyone signs in', () => {
    const log = makeLog();
    log.log('app_opened');
    log.tick(2.5);
    log.log('part_added', { part: 'led' });
    assert.deepEqual(log.queue.map(entry => [entry.seq, entry.event, entry.elapsed_s]), [[1, 'app_opened', 0], [2, 'part_added', 2.5]]);
    assert.equal(JSON.parse(log.storage.getItem(ACTIVITY_QUEUE_KEY)).length, 2);
});

test('the queue uploads after sign-in, survives a failed upload and is not sent twice', async () => {
    const log = makeLog();
    const client = fakeClient({ fail: 1 });
    log.log('app_opened');
    log.setAccount({ id: 'u1', email: 'tester@example.com' }, client);
    await log.upload();
    assert.equal(client.rows.size, 0, 'first upload failed');
    assert.equal(log.queue.length, 2, 'events stay queued');
    await log.upload();
    assert.equal(client.rows.size, 2);
    assert.equal(log.queue.length, 0);
    assert.equal([...client.rows.values()][1].event, 'signed_in');
    assert.equal([...client.rows.values()][0].email, 'tester@example.com');
});

test('UAT tasks follow lessons, starter projects and the part builder', () => {
    assert.equal(inferUatTask('', 'lesson_started', { lessonId: 'blink' }), 'T1');
    assert.equal(inferUatTask('T1', 'project_opened', { uatTask: 'T2' }), 'T2');
    assert.equal(inferUatTask('T2', 'project_opened', { name: 'Mine' }), 'T2');
    assert.equal(inferUatTask('T4', 'part_builder_opened'), 'T5');

    const log = makeLog();
    log.log('project_opened', { uatTask: 'T3' });
    log.log('part_added', { part: 'led' });
    log.log('auto_wire', { status: 'success' });
    log.log('part_added', { part: 'pushbutton' });
    assert.deepEqual(log.queue.map(entry => `${entry.task}:${entry.event}`), [
        'T3:task_changed', 'T3:project_opened', 'T3:part_added', 'T3:auto_wire', 'T3b:task_changed', 'T3b:part_added',
    ]);
});

test('the CSV export quotes details and has one row per event', () => {
    const log = makeLog();
    log.log('message_shown', { message: 'Pin 13, "LED"', tone: 'warning' });
    const lines = log.toCsv().split('\r\n');
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^client_at,elapsed_s,session_id,seq/);
    assert.match(lines[1], /"\{""message"":""Pin 13, \\""LED\\"""",""tone"":""warning""\}"$/);
});

test('starter projects are added once per account and never duplicate a synced copy', async () => {
    const library = new ProjectLibrary({ store: createMemoryProjectStore(), storage: memoryStorage(), autoSyncDelay: null });
    assert.equal(await library.seedStarterProjects(UAT_STARTER_PROJECTS), 3);
    assert.equal(await library.seedStarterProjects(UAT_STARTER_PROJECTS), 0);
    const names = (await library.list()).map(record => record.name).sort();
    assert.deepEqual(names, ['Task 2 circuit', 'Task 3 circuit', 'Task 4 circuit']);
    const task2 = (await library.list()).find(record => record.name === 'Task 2 circuit');
    assert.equal(task2.data.properties.uatTask, 'T2');
    assert.ok(task2.data.components.length > 0, 'Task 2 starts from the broken Blink circuit');
});
