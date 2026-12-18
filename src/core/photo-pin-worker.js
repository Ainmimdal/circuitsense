import { runPhotoPinTask } from './photo-pin-scanner.js';

// Scans photos for pins off the main thread, so the builder never freezes.
self.addEventListener('message', event => {
    const { id, ...task } = event.data || {};
    try {
        self.postMessage({ id, result: runPhotoPinTask(task) });
    } catch (error) {
        self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
    }
});
