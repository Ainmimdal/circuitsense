// Activity log for user testing (UAT). Records timestamped events from the
// moment Elera opens: parts and wires added, Auto Wire, lessons, code runs, AI
// requests, warnings shown and so on. Events are kept on the device first and
// uploaded to the Supabase `uat_events` table once someone is signed in, so a
// lost network or a missed manual note never loses the timing data.
//
// Every event carries a session id (one per page load), a sequence number, the
// signed-in user's id (set by the database) and the UAT task it belongs to.

const env = import.meta.env || {};

export const ACTIVITY_LOG_ENABLED = env.VITE_ACTIVITY_LOG !== '0';

export const ACTIVITY_QUEUE_KEY = 'elera_activity_queue_v1';
export const ACTIVITY_HISTORY_KEY = 'elera_activity_history_v1';
const PARTICIPANT_KEY = 'elera_uat_participant';
const TASK_KEY = 'elera_uat_task';
const MAX_QUEUE = 4000;
const MAX_HISTORY = 6000;
const UPLOAD_BATCH = 200;

function newSessionId() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    return `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function readList(storage, key) {
    try {
        const value = JSON.parse(storage?.getItem(key) || '[]');
        return Array.isArray(value) ? value : [];
    } catch {
        return [];
    }
}

function writeList(storage, key, list) {
    try {
        storage?.setItem(key, JSON.stringify(list));
    } catch {
        // Storage full or blocked: the events still upload from memory.
    }
}

// Keeps a detail object small and JSON-safe.
function cleanDetail(detail) {
    if (!detail || typeof detail !== 'object') return {};
    try {
        const text = JSON.stringify(detail, (_key, value) => (typeof value === 'string' && value.length > 400 ? `${value.slice(0, 400)}…` : value));
        return text.length > 4000 ? { truncated: text.slice(0, 4000) } : JSON.parse(text);
    } catch {
        return {};
    }
}

const csvCell = value => {
    const text = value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

// Works out which UAT task an event belongs to. Task 1 starts with the Blink
// lesson, Tasks 2 to 4 with opening their starter project from Projects, Task 5
// with the part builder. Task 3b starts with the first part added to the Task 3
// circuit after Auto Wire or Auto Layout ran (the card asks for two new parts).
export function inferUatTask(current, event, detail = {}, state = {}) {
    if (event === 'lesson_started' && /blink/i.test(`${detail.lessonId || ''} ${detail.title || ''}`)) return 'T1';
    if (event === 'project_opened' && detail.uatTask) return detail.uatTask;
    if (event === 'part_builder_opened') return 'T5';
    if (current === 'T3' && event === 'part_added' && state.t3Automated) return 'T3b';
    return current;
}

export class ActivityLog {
    constructor({
        storage = globalThis.localStorage,
        now = () => Date.now(),
        sessionId = newSessionId(),
        enabled = ACTIVITY_LOG_ENABLED,
        uploadDelay = 4000,
    } = {}) {
        this.storage = storage;
        this.now = now;
        this.sessionId = sessionId;
        this.enabled = enabled;
        this.uploadDelay = uploadDelay;
        this.seq = 0;
        this.task = '';
        this._taskState = { t3Automated: false };
        this.user = null;
        this.client = null;
        this.startedAt = now();
        this.queue = readList(storage, ACTIVITY_QUEUE_KEY);
        this.history = readList(storage, ACTIVITY_HISTORY_KEY);
        this._timer = null;
        this._uploading = null;
        this._failures = 0;
        this.participant = this.#readParticipant();
        // A reload in the middle of a task stays in that task.
        try { this.task = storage?.getItem(TASK_KEY) || ''; } catch { this.task = ''; }
    }

    // ?p=P3 in the address labels this device's events with a participant number.
    #readParticipant() {
        try {
            const fromUrl = new URLSearchParams(globalThis.location?.search || '').get('p');
            if (fromUrl && /^[A-Za-z0-9_-]{1,12}$/.test(fromUrl)) {
                this.storage?.setItem(PARTICIPANT_KEY, fromUrl.toUpperCase());
            }
            return this.storage?.getItem(PARTICIPANT_KEY) || '';
        } catch {
            return '';
        }
    }

    setTask(task) {
        if (!this.enabled || !task || task === this.task) return;
        const previous = this.task;
        this.task = task;
        try { this.storage?.setItem(TASK_KEY, task); } catch { /* the task label is a convenience */ }
        this.log('task_changed', { from: previous || null, to: task });
    }

    log(event, detail = {}) {
        if (!this.enabled) return null;
        const nextTask = inferUatTask(this.task, event, detail, this._taskState);
        if (nextTask !== this.task) {
            this._taskState.t3Automated = false;
            this.setTask(nextTask);
        }
        if (this.task === 'T3' && (event === 'auto_wire' || event === 'auto_layout')) this._taskState.t3Automated = true;
        const at = this.now();
        const entry = {
            session_id: this.sessionId,
            seq: ++this.seq,
            event: String(event).slice(0, 60),
            task: this.task || null,
            participant: this.participant || null,
            detail: cleanDetail(detail),
            client_at: new Date(at).toISOString(),
            elapsed_s: Math.round((at - this.startedAt) / 100) / 10,
        };
        this.queue.push(entry);
        if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
        this.history.push({ ...entry, user_email: this.user?.email || null });
        if (this.history.length > MAX_HISTORY) this.history.splice(0, this.history.length - MAX_HISTORY);
        writeList(this.storage, ACTIVITY_QUEUE_KEY, this.queue);
        writeList(this.storage, ACTIVITY_HISTORY_KEY, this.history);
        this.#scheduleUpload();
        return entry;
    }

    /** Signed-in user and Supabase client; null user stops uploads until sign-in. */
    setAccount(user, client) {
        const changed = (user?.id || null) !== (this.user?.id || null);
        this.user = user || null;
        this.client = client || null;
        if (changed) this.log(user ? 'signed_in' : 'signed_out', user ? { email: user.email } : {});
        this.#scheduleUpload(0);
    }

    #scheduleUpload(delay = this.uploadDelay) {
        if (!this.user || !this.client || this.uploadDelay === null) return;
        clearTimeout(this._timer);
        const backoff = Math.min(60000, this._failures * 5000);
        this._timer = setTimeout(() => this.upload(), Math.max(delay, backoff));
    }

    /** Sends queued events to Supabase. Safe to call often; resends are ignored by the database. */
    async upload() {
        if (!this.user || !this.client || !this.queue.length) return;
        if (this._uploading) return this._uploading;
        this._uploading = (async () => {
            try {
                while (this.queue.length && this.user && this.client) {
                    const batch = this.queue.slice(0, UPLOAD_BATCH);
                    const rows = batch.map(entry => ({
                        session_id: entry.session_id,
                        seq: entry.seq,
                        event: entry.event,
                        task: entry.task,
                        participant: entry.participant,
                        email: this.user.email || null,
                        detail: entry.detail,
                        client_at: entry.client_at,
                    }));
                    const { error } = await this.client.from('uat_events')
                        .upsert(rows, { onConflict: 'session_id,seq', ignoreDuplicates: true });
                    if (error) throw error;
                    const sent = new Set(batch.map(entry => `${entry.session_id}:${entry.seq}`));
                    this.queue = this.queue.filter(entry => !sent.has(`${entry.session_id}:${entry.seq}`));
                    writeList(this.storage, ACTIVITY_QUEUE_KEY, this.queue);
                }
                this._failures = 0;
            } catch (error) {
                this._failures += 1;
                console.warn('[Elera] Activity log upload failed; it stays on this device and retries.', error?.message || error);
                this.#scheduleUpload();
            } finally {
                this._uploading = null;
            }
        })();
        return this._uploading;
    }

    /** Every event recorded on this device (all sessions), as CSV text. */
    toCsv() {
        const columns = ['client_at', 'elapsed_s', 'session_id', 'seq', 'participant', 'user_email', 'task', 'event', 'detail'];
        return [columns.join(','), ...this.history.map(entry => columns.map(column => csvCell(entry[column])).join(','))].join('\r\n');
    }

    downloadCsv() {
        const doc = globalThis.document;
        if (!doc) return;
        const link = doc.createElement('a');
        link.href = URL.createObjectURL(new Blob(['\ufeff' + this.toCsv()], { type: 'text/csv' }));
        link.download = `elera-activity-${new Date(this.now()).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
}

export const activityLog = new ActivityLog();

export function logActivity(event, detail) {
    return activityLog.log(event, detail);
}
