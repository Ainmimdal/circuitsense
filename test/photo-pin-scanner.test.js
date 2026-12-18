import test from 'node:test';
import assert from 'node:assert/strict';
import { PhotoPinScanner, runPhotoPinTask } from '../src/core/photo-pin-scanner.js';
import { detectPhotoPins } from '../src/core/photo-pin-detection.js';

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
    constructor({ fail = false } = {}) {
        this.fail = fail;
        this.listeners = { message: [], error: [] };
        this.posted = [];
        this.terminated = false;
    }

    addEventListener(type, listener) {
        this.listeners[type].push(listener);
    }

    postMessage(message) {
        this.posted.push(message);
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
