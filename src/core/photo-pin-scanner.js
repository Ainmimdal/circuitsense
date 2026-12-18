/**
 * Runs photo pin detection in a Web Worker so the page stays responsive on
 * slow phones and tablets. Where workers are missing or fail, the same work
 * runs on the main thread after the browser has had a chance to paint.
 */
import { detectPhotoPins, findMatchingPins } from './photo-pin-detection.js';

/** One scan: `detect` looks over the whole photo, `match` looks for pins like the one at `seed`. */
export function runPhotoPinTask({ kind, pixels, width, height, seed }) {
    if (kind === 'match') return findMatchingPins(pixels, width, height, seed);
    return detectPhotoPins(pixels, width, height);
}

function browserWorkerFactory() {
    if (typeof Worker !== 'function' || typeof window === 'undefined') return null;
    return new Worker(new URL('./photo-pin-worker.js', import.meta.url), { type: 'module' });
}

function nextPaint() {
    return new Promise(resolve => {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(resolve));
        else setTimeout(resolve);
    });
}

export class PhotoPinScanner {
    constructor({ workerFactory = browserWorkerFactory } = {}) {
        this._workerFactory = workerFactory;
        this.worker = undefined;
        this.nextId = 1;
        this.pending = new Map();
    }

    detect(pixels, width, height) {
        return this._run({ kind: 'detect', pixels, width, height });
    }

    match(pixels, width, height, seed) {
        return this._run({ kind: 'match', pixels, width, height, seed: { x: seed.x, y: seed.y } });
    }

    async _run(task) {
        const worker = this._startWorker();
        if (worker) {
            try {
                return await this._ask(worker, task);
            } catch (error) {
                // A worker that cannot load (old browser, blocked script) is
                // not retried; the scan still runs, just on the page itself.
                console.warn('[Elera] Photo pin worker failed; scanning on the page instead.', error);
                this._stopWorker(worker);
            }
        }
        await nextPaint();
        return runPhotoPinTask(task);
    }

    _startWorker() {
        if (this.worker !== undefined) return this.worker;
        try {
            this.worker = this._workerFactory() || null;
        } catch {
            this.worker = null;
        }
        if (this.worker) {
            this.worker.addEventListener('message', event => this._receive(event.data));
            this.worker.addEventListener('error', event => {
                event?.preventDefault?.();
                this._failAll(event?.error || new Error(event?.message || 'Photo pin worker failed.'));
            });
        }
        return this.worker;
    }

    _ask(worker, task) {
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            worker.postMessage({ id, ...task });
        });
    }

    _receive(message = {}) {
        const request = this.pending.get(message.id);
        if (!request) return;
        this.pending.delete(message.id);
        if (message.error) request.reject(new Error(message.error));
        else request.resolve(message.result);
    }

    _failAll(error) {
        for (const { reject } of this.pending.values()) reject(error);
        this.pending.clear();
    }

    _stopWorker(worker) {
        if (this.worker !== worker) return;
        worker.terminate?.();
        this.worker = null;
        this._failAll(new Error('Photo pin worker was stopped.'));
    }

    destroy() {
        if (this.worker) this._stopWorker(this.worker);
    }
}

let shared = null;

/** One scanner for the whole page; the worker starts on first use. */
export function photoPinScanner() {
    shared ??= new PhotoPinScanner();
    return shared;
}
