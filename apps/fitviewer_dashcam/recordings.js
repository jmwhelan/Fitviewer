'use strict';

const { watchPark } = require('./park-monitor');

const SCREEN = 'RECORDINGS';
const PAGE_SIZE = 5;
const LOCKED = 'Waiting for fresh Park and zero-speed readings.';
const READY = 'Select Refresh to read the camera SD card.';
const clipButton = (row) => 'RECORDING_' + row;

function label(clip) {
    const file = decodeURIComponent(clip.path.slice(clip.path.lastIndexOf('/') + 1)).slice(0, 52);
    const date = clip.time && /^[\d /:TZ+.-]{1,40}$/.test(clip.time) ? clip.time + '  ' : '';
    const size = clip.size === null ? '' : '  ' + (clip.size / (1024 * 1024)).toFixed(1) + ' MB';
    const emergency = /\/EMR\//i.test(clip.path) ? '[Emergency] ' : '';
    return emergency + date + file + size;
}

function startRecordings(ctx, camera, playback, observePark = watchPark, passengerViewing) {
    const { ui } = ctx;
    let park = null, timer = null, pending = null, allowed = false, grant = null;
    let visibleApp = true, closed = false, clips = [], page = 0;
    const text = (id, value) => ui.text(id, value, 0, 'Text', { literal: true });
    const status = (value) => text('RECORDINGS_STATUS', value);
    function render() {
        for (let i = 0; i < PAGE_SIZE; i++) {
            const clip = clips[page * PAGE_SIZE + i];
            text(clipButton(i), clip ? label(clip) : '');
            ui.visible(clipButton(i), !!clip);
        }
        ui.enabled('RECORDINGS_PREV', allowed && page > 0);
        ui.enabled('RECORDINGS_NEXT', allowed && (page + 1) * PAGE_SIZE < clips.length);
    }
    function sync() {
        const visible = !closed && visibleApp && ui.isVisible(SCREEN) && ui.hasFocus(SCREEN) &&
            (!ui.topScreen || ui.topScreen() === SCREEN);
        if (visible && !park) {
            park = observePark(ctx.signals, sync);
            timer = setInterval(sync, 200);
            timer.unref();
            render();
        } else if (!visible && park) {
            park.stop();
            park = null;
            clearInterval(timer);
        }
        const passengerEvidence = visible && passengerViewing && passengerViewing.evidence();
        const next = passengerEvidence ? passengerEvidence.passengerSession : null;
        const safe = !!(passengerEvidence || (park && park.evidence()));
        if (allowed !== safe || grant !== next) {
            allowed = safe;
            grant = next;
            if (pending) pending.cancel();
            pending = null;
            clips = [];
            page = 0;
            status(safe ? READY : LOCKED);
            render();
        }
        return safe;
    }
    function showPage() {
        status(clips.length ? (page * PAGE_SIZE + 1) + '–' + Math.min((page + 1) * PAGE_SIZE, clips.length) +
            ' of ' + clips.length + ' recordings' : 'No recordings found.');
        render();
    }
    ui.onClick('OPEN_RECORDINGS', () => ui.open(SCREEN));
    ui.onClick('RECORDINGS_REFRESH', async () => {
        if (!sync() || pending) return;
        const request = pending = camera.listRecordings();
        clips = [];
        page = 0;
        status('Reading the SD card…');
        render();
        try {
            const result = await request.result;
            if (!sync() || pending !== request) return;
            clips = result.filter((item) => /\.(mp4|mov|ts)$/i.test(item.path));
            showPage();
        } catch (error) {
            if (sync() && pending === request) status(error.code === 'size' ?
                'The camera returned too many recordings.' : 'Could not read the SD card. Check the camera Wi-Fi.');
        } finally {
            if (pending === request) pending = null;
        }
    });
    ui.onClick('RECORDINGS_PREV', () => { if (sync() && page > 0) { page--; showPage(); } });
    ui.onClick('RECORDINGS_NEXT', () => {
        if (sync() && (page + 1) * PAGE_SIZE < clips.length) { page++; showPage(); }
    });
    for (let i = 0; i < PAGE_SIZE; i++) {
        ui.onClick(clipButton(i), () => {
            if (!sync()) return;
            const clip = clips[page * PAGE_SIZE + i];
            if (clip && clip.size > 256 * 1024 * 1024) return status('This recording exceeds the 256 MB cache limit.');
            if (clip) playback.open('recording', clip.path);
        });
    }
    ui.onVisible((name, shown) => {
        if (name !== SCREEN) return;
        if (shown) visibleApp = true;
        sync();
    });
    ui.onFocus((name) => { if (name === SCREEN) sync(); });
    if (ui.onTop) ui.onTop((top) => {
        if (top === SCREEN) visibleApp = true;
        sync();
    });
    if (passengerViewing) passengerViewing.onChange(sync);
    ctx.app.on('entryPointExecute', () => { visibleApp = true; sync(); });
    ctx.app.on('changeVisibility', (event) => {
        if (event && typeof event.visible === 'boolean') visibleApp = event.visible;
        sync();
    });
    ctx.app.on('shutdown', () => { closed = true; sync(); });
}

module.exports = { startRecordings };
