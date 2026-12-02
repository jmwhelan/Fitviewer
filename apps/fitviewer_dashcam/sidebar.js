'use strict';

const NAV = [['live', 'Live'], ['recordings', 'Recordings'], ['settings', 'Settings']];
const BACKGROUND = '#101318', PANEL = '#171d25', BLUE = '#409cff', WHITE = '#f3f6fa', MUTED = '#aab5c4';
const BAR = ['NAV_LIVE', 'NAV_RECORDINGS', 'NAV_SETTINGS', 'SAMPLE_PLAY', 'SAMPLE_PAUSE', 'SAMPLE_STOP',
    'BAR_REFRESH', 'BAR_PREV', 'BAR_NEXT', 'SETTINGS_URLS', 'OPEN_SETTINGS_TOOLS'];
function icon(cv, type, x, y, color) {
    if (type === 'live') {
        cv.strokeRoundRect(x, y, 31, 23, 5, 2, color);
        cv.circle(x + 15, y + 11, 6, color);
        cv.line(x + 31, y + 7, x + 40, y + 2, 2, color);
        cv.line(x + 40, y + 2, x + 40, y + 22, 2, color);
        cv.line(x + 40, y + 22, x + 31, y + 17, 2, color);
    } else if (type === 'recordings') {
        cv.strokeRoundRect(x, y, 36, 27, 4, 2, color);
        for (let i = 0; i < 3; i++) cv.line(x + 8, y + 7 + i * 6, x + 28, y + 7 + i * 6, 2, color);
    } else {
        cv.circle(x + 18, y + 14, 12, color);
        cv.circle(x + 18, y + 14, 5, PANEL);
        for (let i = 0; i < 8; i++) {
            const a = Math.PI * i / 4;
            cv.line(x + 18 + Math.cos(a) * 12, y + 14 + Math.sin(a) * 12,
                x + 18 + Math.cos(a) * 18, y + 14 + Math.sin(a) * 18, 4, color);
        }
    }
}
function shorten(text, limit) {
    text = String(text || '');
    return text.length > limit ? text.slice(0, limit - 3) + '...' : text;
}
function button(cv, x, y, w, label, action, key, enabled = true) {
    cv.roundRect(x, y, w, 54, 9, enabled ? '#253447' : '#1a2028');
    cv.text(shorten(label, 70), x + 20, y + 35, 24, enabled ? WHITE : MUTED);
    if (enabled) cv.target(x, y, w, 54, action, key, 9);
}
function drawSidebar(cv, active, select) {
    cv.fillRect(0, 0, 304, 520, PANEL);
    cv.text('FIT VIEWER', 32, 49, 25, WHITE, { font: 'bold', spacing: 2 });
    cv.text('DASHCAM', 33, 77, 17, MUTED, { spacing: 2 });
    NAV.forEach(([key, label], i) => {
        const y = 126 + i * 96, selected = key === active;
        if (selected) {
            cv.roundRect(16, y, 270, 76, 12, '#223c59');
            cv.roundRect(16, y + 17, 4, 42, 2, BLUE);
        }
        icon(cv, key, 38, y + 25, selected ? BLUE : MUTED);
        cv.text(label, 98, y + 47, 27, selected ? WHITE : MUTED);
        cv.target(16, y, 270, 76, () => select(key), 'nav:' + key, 12);
    });
}

// One renderer-owned RHMI canvas, as required by the existing kit Display.
// Logical pages retain their own visibility/cancellation semantics inside it.
function createSidebar(ctx) {
    const actual = ctx.ui, actions = {}, values = {}, enabled = {}, shown = {};
    const pageListeners = [], focusListeners = [], topListeners = [];
    const barVisibility = new Map();
    let page = 'player', playback = null, closed = false;
    const logical = () => page === 'player' ? 'LOCAL_SAMPLE' : page === 'recordings' ? 'RECORDINGS' : 'SETTINGS';
    const primary = (name) => name === 'LOCAL_SAMPLE' || name === 'RECORDINGS';
    const nativeIds = new Set();
    (ctx.spec.screens || []).forEach((screen) => {
        (screen.buttons || []).forEach((b) => nativeIds.add(b[0]));
        (screen.items || []).forEach((b) => nativeIds.add(b[1]));
    });
    function available() { return !closed && actual.isVisible('MAIN') && actual.hasFocus('MAIN') &&
        (!actual.topScreen || actual.topScreen() === 'MAIN'); }
    function invoke(id) { if (available() && enabled[id] !== false && actions[id]) return actions[id](); }
    function bars() {
        BAR.forEach((id) => {
            const show = id.startsWith('NAV_') || (page === 'player' && id.startsWith('SAMPLE_')) ||
                (page === 'recordings' && id.startsWith('BAR_')) || (page === 'settings' && (id === 'SETTINGS_URLS' || id === 'OPEN_SETTINGS_TOOLS'));
            const value = show && shown[id] !== false;
            if (barVisibility.get(id) !== value) { actual.visible(id, value); barVisibility.set(id, value); }
            if (ctx.hideButton) ctx.hideButton(id, ctx.display.own());
        });
    }
    function change(next) {
        if (next !== page) {
            const previous = logical();
            page = next;
            pageListeners.forEach((fn) => fn(previous, false));
            focusListeners.forEach((fn) => fn(previous, false));
            pageListeners.forEach((fn) => fn(logical(), actual.isVisible('MAIN')));
            topListeners.forEach((fn) => fn(logical()));
        }
        bars();
        if (next === 'recordings' && !ctx.display.own()) actual.open('RECORDINGS');
        else if (!actual.isVisible('MAIN') || (actual.topScreen && actual.topScreen() !== 'MAIN')) actual.open('MAIN');
    }
    function select(key) {
        if (!available()) return;
        if (playback) playback.stop();
        if (key === 'live') playback.open('live');
        else change(key);
    }
    const ui = {};
    ['open', 'isVisible', 'hasFocus', 'topScreen', 'onVisible', 'onFocus', 'onTop', 'text', 'visible', 'enabled', 'onClick', 'image'].forEach((name) => {
        if (actual[name]) ui[name] = actual[name].bind(actual);
    });
    ui.isVisible = (name) => primary(name) ? logical() === name && (actual.isVisible('MAIN') || actual.isVisible(name)) : actual.isVisible(name);
    ui.hasFocus = (name) => primary(name) ? logical() === name && (actual.isVisible(name) ? actual.hasFocus(name) : actual.hasFocus('MAIN')) : actual.hasFocus(name);
    ui.topScreen = () => actual.topScreen && actual.topScreen() === 'MAIN' ? logical() : actual.topScreen ? actual.topScreen() : logical();
    ui.open = (name) => {
        if (name === 'LOCAL_SAMPLE') change('player');
        else if (name === 'RECORDINGS') change('recordings');
        else actual.open(name);
    };
    ui.onVisible = (fn) => pageListeners.push(fn);
    ui.onFocus = (fn) => focusListeners.push(fn);
    ui.onTop = (fn) => topListeners.push(fn);
    ui.onClick = (id, fn) => {
        actions[id] = fn;
        if (nativeIds.has(id)) actual.onClick(id, fn);
    };
    ui.text = (id, text, ...rest) => {
        values[id] = text;
        if (nativeIds.has(id)) return actual.text(id, text, ...rest);
    };
    ui.enabled = (id, value) => { enabled[id] = value; if (nativeIds.has(id)) actual.enabled(id, value); };
    ui.visible = (id, value) => { shown[id] = value; if (nativeIds.has(id)) actual.visible(id, value); };
    ui.image = (id, cv) => {
        drawSidebar(cv, page === 'player' ? playback && playback.mode() === 'recording' ? 'recordings' :
            playback && playback.mode() === 'sample' ? 'settings' : 'live' : page, select);
        if (page === 'player') {
            button(cv, 1090, 50, 300, 'Play', () => invoke('SAMPLE_PLAY'), 'play');
            if (!playback || playback.mode() !== 'live') button(cv, 1090, 122, 300, 'Pause / resume', () => invoke('SAMPLE_PAUSE'), 'pause');
            button(cv, 1090, 194, 300, 'Stop', () => invoke('SAMPLE_STOP'), 'stop');
        }
        bars();
        return actual.image('MAIN_GFX', cv);
    };
    actual.onVisible((name, visible) => pageListeners.forEach((fn) => fn(name === 'MAIN' ? logical() : name, visible)));
    actual.onFocus((name, focused) => focusListeners.forEach((fn) => fn(name === 'MAIN' ? logical() : name, focused)));
    if (actual.onTop) actual.onTop((name) => topListeners.forEach((fn) => fn(name === 'MAIN' ? logical() : name)));
    NAV.forEach(([key]) => actual.onClick('NAV_' + key.toUpperCase(), () => select(key)));
    ['REFRESH', 'PREV', 'NEXT'].forEach((key) => actual.onClick('BAR_' + key, () => invoke('RECORDINGS_' + key)));
    actual.onClick('OPEN_SETTINGS_TOOLS', () => actual.open('SETTINGS_TOOLS'));
    actual.onClick('OPEN_CAMERA_INFO', () => actual.open('CAMERA_INFO'));
    ctx.app.on('entryPointExecute', () => { if (!closed) change('player'); });
    ctx.app.on('shutdown', () => { closed = true; });
    const facade = Object.assign({}, ctx, { ui, sidebar: true, initialPlaybackMode: 'live',
        loop(name, fps, fn) { return ctx.loop('MAIN', fps, () => logical() === name ? fn() : undefined); } });
    ctx.loop('MAIN', 10, () => {
        if (!available() || page === 'player') return;
        const cv = ctx.canvas(1600, 520).clear(BACKGROUND);
        cv.text(page === 'recordings' ? 'Recordings' : 'Settings', 350, 52, 32, WHITE, { font: 'bold' });
        if (page === 'recordings') {
            button(cv, 1310, 16, 230, 'Refresh', () => invoke('RECORDINGS_REFRESH'), 'refresh');
            cv.text(shorten(values.RECORDINGS_STATUS, 85), 350, 92, 22, MUTED);
            for (let i = 0; i < 5; i++) {
                const id = 'RECORDING_' + i;
                if (shown[id] && values[id]) button(cv, 350, 110 + i * 64, 1190, values[id], () => invoke(id), id);
            }
            button(cv, 350, 450, 260, 'Previous page', () => invoke('RECORDINGS_PREV'), 'previous', enabled.RECORDINGS_PREV !== false);
            button(cv, 1280, 450, 260, 'Next page', () => invoke('RECORDINGS_NEXT'), 'next', enabled.RECORDINGS_NEXT !== false);
        } else {
            const cards = [
                ['Camera addresses', 'HTTP API and live stream URLs', () => actions.SETTINGS_URLS && actions.SETTINGS_URLS()],
                ['Wi-Fi', 'Connect, pair or return', () => actual.open('WIFI')],
                ['Camera checks', 'Video format and SD card', () => actual.open('CAMERA_CHECKS')],
                ['Camera information', 'Connection and firmware', () => actual.open('CAMERA_INFO')],
                ['Logs', 'View errors or copy to USB', () => actual.open('LOGS')],
                ['Local test clip', 'Check the video player', () => invoke('OPEN_LOCAL_SAMPLE')],
            ];
            cards.forEach(([title, detail, act], i) => {
                const x = 350 + (i % 2) * 605, y = 90 + Math.floor(i / 2) * 133;
                cv.roundRect(x, y, 580, 112, 12, PANEL);
                cv.text(title, x + 24, y + 44, 27, WHITE);
                cv.text(detail, x + 24, y + 78, 21, MUTED);
                cv.target(x, y, 580, 112, () => { if (available()) act(); }, 'setting:' + i, 12);
            });
            cv.text('Fit Viewer ' + ctx.spec.version, 350, 510, 18, MUTED);
            cv.text('More settings  >', 1290, 510, 21, WHITE);
            cv.target(1250, 476, 290, 44, () => { if (available()) actual.open('SETTINGS_TOOLS'); }, 'settings:more', 8);
        }
        return ui.image('MAIN_GFX', cv);
    });
    return { ctx: facade, attach(player, settings) {
        playback = player;
        settings.onChange(() => playback.stop());
    }, actions, select, page: () => page };
}
module.exports = { createSidebar, drawSidebar, button };
