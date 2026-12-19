/**
 * Runs photo pin detection in a Web Worker so the page stays responsive on
 * slow phones and tablets. Where workers are missing or fail, the same work
 * runs on the main thread after the browser has had a chance to paint, with
 * a much shorter time limit so the page can only pause briefly.
 *
 * Every scan ends: the detector gives up after its time limit, a worker that
 * does not answer in time is stopped, and the caller can cancel at any point.
 * A scan that gives up answers `{ pins: [], timedOut: true }`, so the builder
 * can ask the student to place the pins by hand.
 */
import { detectPhotoPins, findMatchingPins, SCAN_TIME_LIMIT } from './photo-pin-detection.js';

/** Time a scan may take on the page itself, where it blocks clicks and drawing. */
export const PAGE_SCAN_TIME_LIMIT = 1500;
/** Time to wait for the worker before stopping it, on top of the scan's own limit. */
const WORKER_GRACE = 4000;

const timedOut = () => ({ pins: [], rows: 0, pitch: 0, timedOut: true });

/** One scan: `detect` looks over the whole photo, `match` looks for pins like the one at `seed`. */
export function runPhotoPinTask({ kind, pixels, width, height, seed, timeLimit = SCAN_TIME_LIMIT }) {
    if (kind === 'match') return findMatchingPins(pixels, width, height, seed, { timeLimit });
    return detectPhotoPins(pixels, width, height, { timeLimit });
}

/** The scan was cancelled by the student or by a newer scan. */
export class ScanCancelled extends Error {
    constructor() {
        super('The pin scan was cancelled.');
        this.name = 'ScanCancelled';
    }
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
    constructor({ workerFactory = browserWorkerFactory, timeLimit = SCAN_TIME_LIMIT, pageTimeLimit = PAGE_SCAN_TIME_LIMIT,
        workerGrace = WORKER_GRACE } = {}) {
        this._workerFactory = workerFactory;
        this.timeLimit = timeLimit;
        this.pageTimeLimit = pageTimeLimit;
        this.workerGrace = workerGrace;
        this.broken = false;
        this.generation = 0;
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
        const generation = this.generation;
        const worker = this._startWorker();
        if (worker) {
            try {
                return await this._ask(worker, { ...task, timeLimit: this.timeLimit });
            } catch (error) {
                if (error instanceof ScanCancelled) throw error;
                if (error?.name === 'ScanWorkerTimeout') return timedOut();
                // A worker that cannot load (old browser, blocked script) is
                // not retried; the scan still runs, just on the page itself.
                console.warn('[Elera] Photo pin worker failed; scanning on the page instead.', error);
                this.broken = true;
                this._stopWorker(worker);
            }
        }
        await nextPaint();
        if (generation !== this.generation) throw new ScanCancelled();
        return runPhotoPinTask({ ...task, timeLimit: this.pageTimeLimit });
    }

    /** Stop every scan in progress; their callers get ScanCancelled. */
    cancel() {
        this.generation++;
        if (this.worker) this._stopWorker(this.worker, new ScanCancelled());
        else this._failAll(new ScanCancelled());
    }

    _startWorker() {
        if (this.broken) return null;
        if (this.worker) return this.worker;
        try {
            this.worker = this._workerFactory() || null;
        } catch {
            this.worker = null;
        }
        if (!this.worker) {
            this.broken = true;
            return null;
        }
        const worker = this.worker;
        worker.addEventListener('message', event => this._receive(event.data));
        worker.addEventListener('error', event => {
            event?.preventDefault?.();
            this._failAll(event?.error || new Error(event?.message || 'Photo pin worker failed.'));
        });
        return worker;
    }

    _ask(worker, task) {
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            // A worker that stays silent (a stuck scan, a starved slow PC) is
            // stopped, which also frees the CPU; the next scan starts a fresh one.
            const timer = setTimeout(() => {
                const error = new Error('The photo pin worker did not answer in time.');
                error.name = 'ScanWorkerTimeout';
                this._stopWorker(worker, error);
            }, this.timeLimit + this.workerGrace);
            const done = () => clearTimeout(timer);
            this.pending.set(id, {
                resolve: value => { done(); resolve(value); },
                reject: error => { done(); reject(error); },
            });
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
        const requests = [...this.pending.values()];
        this.pending.clear();
        for (const { reject } of requests) reject(error);
    }

    _stopWorker(worker, error = new Error('Photo pin worker was stopped.')) {
        if (this.worker !== worker) return;
        worker.terminate?.();
        this.worker = undefined;
        this._failAll(error);
    }

    destroy() {
        this.cancel();
    }
}

let shared = null;

/** One scanner for the whole page; the worker starts on first use. */
export function photoPinScanner() {
    shared ??= new PhotoPinScanner();
    return shared;
}
