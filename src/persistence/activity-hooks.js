// Connects the activity log to app-wide signals: circuit edits, sign-in,
// browser errors and tab visibility. Feature code logs its own button presses
// with logActivity(); this file covers what has no single button.

import { activityLog } from './activity-log.js';

const ids = list => new Set((list || []).map(item => item.id));

export function installActivityHooks({ store, account, log = activityLog } = {}) {
    if (!log.enabled || installActivityHooks.installed) return;
    installActivityHooks.installed = true;

    log.log('app_opened', {
        url: globalThis.location?.pathname || '',
        hasShareLink: /^#(p|s)=/.test(globalThis.location?.hash || ''),
        userAgent: globalThis.navigator?.userAgent || '',
        screen: globalThis.screen ? `${globalThis.screen.width}x${globalThis.screen.height}` : '',
        viewport: globalThis.innerWidth ? `${globalThis.innerWidth}x${globalThis.innerHeight}` : '',
    });

    // Circuit edits: compare part and wire ids before and after each command.
    let before = { components: ids(store.project.components), wires: ids(store.project.wires) };
    const definitionOf = id => store.project.components.find(component => component.id === id)?.definitionId || null;
    store.addEventListener('command', event => {
        const type = event.detail?.type || '';
        const after = { components: ids(store.project.components), wires: ids(store.project.wires) };
        const added = [...after.components].filter(id => !before.components.has(id));
        const removed = [...before.components].filter(id => !after.components.has(id));
        const wiresAdded = [...after.wires].filter(id => !before.wires.has(id)).length;
        const wiresRemoved = [...before.wires].filter(id => !after.wires.has(id)).length;
        before = after;
        // Auto Wire and Auto Layout log their own result, so their wires are not repeated here.
        if (/^(auto-wire|auto-layout|arrange-components|route-wires|clean-wire-routes|reset-wire-routes|lesson-start)$/.test(type)) return;
        for (const id of added) log.log('part_added', { part: definitionOf(id), command: type });
        if (removed.length) log.log('part_deleted', { count: removed.length, command: type });
        if (wiresAdded) log.log('wire_added', { count: wiresAdded, command: type });
        if (wiresRemoved) log.log('wire_deleted', { count: wiresRemoved, command: type });
        if (/^(move|mount|rotate)-/.test(type)) log.log('part_moved', { command: type });
    });
    // The store announces a command just before its change event, so any other
    // change (a circuit opened or imported, undo, redo) only moves the baseline.
    store.addEventListener('change', () => {
        before = { components: ids(store.project.components), wires: ids(store.project.wires) };
    });

    const syncAccount = () => log.setAccount(account.user, account._client);
    account.addEventListener('change', syncAccount);
    syncAccount();

    globalThis.addEventListener?.('error', event => {
        log.log('browser_error', { message: event.message || String(event.error || ''), source: event.filename || '', line: event.lineno || 0 });
    });
    globalThis.addEventListener?.('unhandledrejection', event => {
        log.log('browser_error', { message: String(event.reason?.message || event.reason || 'Unhandled promise rejection') });
    });
    globalThis.addEventListener?.('elera-toast', event => log.log('message_shown', event.detail || {}));
    globalThis.document?.addEventListener('visibilitychange', () => {
        const hidden = globalThis.document.visibilityState === 'hidden';
        log.log(hidden ? 'tab_hidden' : 'tab_visible');
        if (hidden) log.upload();
    });
    globalThis.addEventListener?.('pagehide', () => {
        log.log('page_closed');
        log.upload();
    });
}
