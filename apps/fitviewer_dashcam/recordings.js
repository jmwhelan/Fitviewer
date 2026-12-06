'use strict';

const { watchScreen } = require('./screen-visibility');

const SCREEN = 'RECORDINGS';
const PAGE_SIZE = 5;
const READY = 'Select Refresh to read the camera SD card.';
const clipButton = (row) => 'RECORDING_' + row;

function label(clip) {
    const file = decodeURIComponent(clip.path.slice(clip.path.lastIndexOf('/') + 1)).slice(0, 52);
    const date = clip.time && /^[\d /:TZ+.-]{1,40}$/.test(clip.time) ? clip.time + '  ' : '';
    const size = clip.size === null ? '' : '  ' + (clip.size / (1024 * 1024)).toFixed(1) + ' MB';
    const emergency = /\/EMR\//i.test(clip.path) ? '[Emergency] ' : '';
    return emergency + date + file + size;
}

function startRecordings(ctx, camera, playback) {
    const { ui } = ctx;
    let pending = null, wasVisible = false, clips = [], page = 0;
    const text = (id, value) => ui.text(id, value, 0, 'Text', { literal: true });
    const status = (value) => text('RECORDINGS_STATUS', value);
    const visible = watchScreen(ctx, SCREEN, sync);
    function render() {
        for (let i = 0; i < PAGE_SIZE; i++) {
            const clip = clips[page * PAGE_SIZE + i];
            text(clipButton(i), clip ? label(clip) : '');
            ui.visible(clipButton(i), !!clip);
        }
        ui.enabled('RECORDINGS_PREV', wasVisible && page > 0);
        ui.enabled('RECORDINGS_NEXT', wasVisible && (page + 1) * PAGE_SIZE < clips.length);
    }
    function sync() {
        const shown = visible();
        if (wasVisible !== shown) {
            wasVisible = shown;
            if (pending) pending.cancel();
            pending = null;
            clips = [];
            page = 0;
            status(READY);
            render();
            if (shown) refresh();
        }
        return shown;
    }
    function showPage() {
        status(clips.length ? (page * PAGE_SIZE + 1) + '–' + Math.min((page + 1) * PAGE_SIZE, clips.length) +
            ' of ' + clips.length + ' recordings' : 'No recordings found.');
        render();
    }
    ui.onClick('OPEN_RECORDINGS', () => ui.open(SCREEN));
    async function refresh() {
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
    }
    ui.onClick('RECORDINGS_REFRESH', refresh);
    ui.onClick('RECORDINGS_PREV', () => { if (sync() && page > 0) { page--; showPage(); } });
    ui.onClick('RECORDINGS_NEXT', () => {
        if (sync() && (page + 1) * PAGE_SIZE < clips.length) { page++; showPage(); }
    });
    for (let i = 0; i < PAGE_SIZE; i++) {
        ui.onClick(clipButton(i), () => {
            if (!sync()) return;
            const clip = clips[page * PAGE_SIZE + i];
            if (clip && clip.size > 2 * 1024 * 1024 * 1024) return status('This recording exceeds the 2 GiB playback session budget.');
            if (clip) { playback.open('recording', clip.path); playback.play(); }
        });
    }
    sync();
}

module.exports = { startRecordings };
