import test from 'node:test';
import assert from 'node:assert/strict';
import { PhotoPinScanner, ScanCancelled, runPhotoPinTask } from '../src/core/photo-pin-scanner.js';
import { detectPhotoPins, findMatchingPins, scanDeadline, ScanTimedOut } from '../src/core/photo-pin-detection.js';

// A board with one header of eight pads.
function headerPhoto() {
    const width = 400;
    const height = 200;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) pixels.set([20, 70, 140, 255], i * 4);
    const pads = [];
    for (let i = 0; i < 8; i++) {
        const cx = 60 + i * 25;
        const cy = 80;
        pads.push({ x: cx, y: cy });
        for (let y = cy - 7; y <= cy + 7; y++) {
            for (let x = cx - 7; x <= cx + 7; x++) {
                const r = Math.hypot(x - cx, y - cy);
                if (r <= 7) pixels.set(r <= 3 ? [25, 25, 25, 255] : [214, 180, 90, 255], (y * width + x) * 4);
            }
        }
    }
    return { pixels, width, height, pads };
}

/** Stands in for a browser Worker: answers on a later tick, like the real one. */
class FakeWorker {
    constructor({ fail = false, silent = false } = {}) {
        this.fail = fail;
        this.silent = silent;
        this.listeners = { message: [], error: [] };
        this.posted = [];
        this.terminated = false;
    }

    addEventListener(type, listener) {
        this.listeners[type].push(listener);
    }

    postMessage(message) {
        this.posted.push(message);
        if (this.silent) return;
        setTimeout(() => {
            if (this.fail) {
                for (const listener of this.listeners.error) listener({ message: 'script failed to load' });
                return;
            }
            const { id, ...task } = message;
            for (const listener of this.listeners.message) listener({ data: { id, result: runPhotoPinTask(task) } });
        });
    }

    terminate() {
        this.terminated = true;
    }
}

test('scans run in the worker and come back with the pins', async () => {
    const photo = headerPhoto();
    const worker = new FakeWorker();
    const scanner = new PhotoPinScanner({ workerFactory: () => worker });
    const result = await scanner.detect(photo.pixels, photo.width, photo.height);
    assert.equal(worker.posted.length, 1);
    assert.equal(worker.posted[0].kind, 'detect');
    assert.deepEqual(result, detectPhotoPins(photo.pixels, photo.width, photo.height));
    assert.equal(result.pins.length, 8);
});

test('two scans at once each get their own answer', async () => {
    const photo = headerPhoto();
    const scanner = new PhotoPinScanner({ workerFactory: () => new FakeWorker() });
    const [whole, matched] = await Promise.all([
        scanner.detect(photo.pixels, photo.width, photo.height),
        scanner.match(photo.pixels, photo.width, photo.height, photo.pads[0]),
    ]);
    assert.equal(whole.pins.length, 8);
    assert.equal(matched.pins.length, 7, 'the clicked pad is not suggested again');
});

test('without workers the scan still runs on the page', async () => {
    const photo = headerPhoto();
    const scanner = new PhotoPinScanner({ workerFactory: () => null });
    const result = await scanner.detect(photo.pixels, photo.width, photo.height);
    assert.equal(result.pins.length, 8);
});

test('a worker that fails to load is dropped and the scan still answers', async () => {
    const photo = headerPhoto();
    const worker = new FakeWorker({ fail: true });
    let started = 0;
    const scanner = new PhotoPinScanner({ workerFactory: () => { started++; return worker; } });
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
        const first = await scanner.match(photo.pixels, photo.width, photo.height, photo.pads[3]);
        const second = await scanner.detect(photo.pixels, photo.width, photo.height);
        assert.equal(first.pins.length, 7);
        assert.equal(second.pins.length, 8);
    } finally {
        console.warn = originalWarn;
    }
    assert.equal(worker.terminated, true);
    assert.equal(started, 1, 'a broken worker is not started again');
});

// A busy picture: a fine lattice of identical dots, like a microphone grille.
function gridPhoto(width = 360, height = 360, pitch = 6) {
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) pixels.set([40, 40, 45, 255], i * 4);
    for (let y = pitch; y < height - pitch; y += pitch) {
        for (let x = pitch; x < width - pitch; x += pitch) {
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) pixels.set([150, 150, 150, 255], ((y + dy) * width + x + dx) * 4);
        }
    }
    return { pixels, width, height };
}

test('a scan that runs out of time gives up with no pins instead of hanging', () => {
    const photo = gridPhoto();
    const started = Date.now();
    const whole = detectPhotoPins(photo.pixels, photo.width, photo.height, { timeLimit: 1 });
    const matched = findMatchingPins(photo.pixels, photo.width, photo.height, { x: 60, y: 60 }, { timeLimit: 1 });
    assert.ok(Date.now() - started < 2000, 'both scans stop soon after their limit');
    for (const result of [whole, matched]) {
        assert.equal(result.timedOut, true);
        assert.deepEqual(result.pins, []);
    }
});

test('the deadline check throws only once its time is up', async () => {
    const check = scanDeadline(20);
    check();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.throws(check, ScanTimedOut);
    assert.doesNotThrow(scanDeadline(Infinity));
});

test('a worker that never answers is stopped and the scan reports it took too long', async () => {
    const photo = headerPhoto();
    const workers = [];
    const scanner = new PhotoPinScanner({
        workerFactory: () => { const worker = new FakeWorker({ silent: workers.length === 0 }); workers.push(worker); return worker; },
        timeLimit: 400,
        workerGrace: 0,
    });
    const result = await scanner.detect(photo.pixels, photo.width, photo.height);
    assert.equal(result.timedOut, true);
    assert.deepEqual(result.pins, []);
    assert.equal(workers[0].terminated, true, 'the stuck worker is stopped so it stops using the CPU');
    const next = await scanner.detect(photo.pixels, photo.width, photo.height);
    assert.equal(workers.length, 2, 'the next scan starts a fresh worker');
    assert.equal(next.pins.length, 8);
});

test('cancelling stops the worker and the waiting scan rejects', async () => {
    const photo = headerPhoto();
    const worker = new FakeWorker({ silent: true });
    const scanner = new PhotoPinScanner({ workerFactory: () => worker });
    const scan = scanner.detect(photo.pixels, photo.width, photo.height);
    scanner.cancel();
    await assert.rejects(scan, ScanCancelled);
    assert.equal(worker.terminated, true);
});

test('the worker is told how long it may scan', async () => {
    const photo = headerPhoto();
    const worker = new FakeWorker();
    const scanner = new PhotoPinScanner({ workerFactory: () => worker, timeLimit: 1234 });
    await scanner.detect(photo.pixels, photo.width, photo.height);
    assert.equal(worker.posted[0].timeLimit, 1234);
});

test('without workers the page scan gets the short limit', async () => {
    const photo = gridPhoto(640, 640, 5);
    const scanner = new PhotoPinScanner({ workerFactory: () => null, pageTimeLimit: 1 });
    const started = Date.now();
    const result = await scanner.match(photo.pixels, photo.width, photo.height, { x: 100, y: 100 });
    assert.ok(Date.now() - started < 2000);
    assert.equal(result.timedOut, true);
});
