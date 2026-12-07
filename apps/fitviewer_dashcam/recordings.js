'use strict';

const { watchScreen } = require('./screen-visibility');
const { recordingCache, key } = require('./recording-cache');
const { newestFirst } = require('./recording-order');

const SCREEN = 'RECORDINGS';
const PAGE_SIZE = 5;
const READY = 'Select Refresh to read the camera SD card.';
const clipButton = (row) => 'RECORDING_' + row;

function columns(clip) {
    let file; try { file = decodeURIComponent(clip.path.slice(clip.path.lastIndexOf('/') + 1)); } catch (error) { file = 'Invalid filename'; }
    const date = clip.time && /^[\d /:TZ+.-]{1,40}$/.test(clip.time) ? clip.time : 'Unknown date/time';
    return { date, file: (/\/EMR\//i.test(clip.path) ? '[Emergency] ' : '') + file.slice(0, 100) };
}

function startRecordings(ctx, camera, playback, cache = recordingCache(ctx.dataDir)) {
    const { ui } = ctx;
    let pending = null, wasVisible = false, clips = [], page = 0, cached = false;
    const text = (id, value) => ui.text(id, value, 0, 'Text', { literal: true });
    const status = (value) => text('RECORDINGS_STATUS', value);
    const visible = watchScreen(ctx, SCREEN, sync);
    function render() {
        for (let i = 0; i < PAGE_SIZE; i++) {
            const clip = clips[page * PAGE_SIZE + i];
            const row = clip && columns(clip);
            text(clipButton(i), row ? row.date + '  ' + row.file : '');
            text(clipButton(i) + '_DATE', row ? row.date : '');
            text(clipButton(i) + '_FILE', row ? row.file : '');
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
            const saved = shown ? cache.get(key(camera)) : null;
            clips = saved || [];
            cached = saved !== null;
            page = 0;
            if (cached) showPage(); else status(READY);
            render();
            if (shown) refresh();
        }
        return shown;
    }
    function showPage() {
        status(clips.length ? (page * PAGE_SIZE + 1) + '–' + Math.min((page + 1) * PAGE_SIZE, clips.length) +
            ' of ' + clips.length + ' recordings' + (cached ? pending ? ' — cached; refreshing…' : ' — cached' : '') : cached ? pending ? 'Cached list is empty; refreshing…' : 'Cached list is empty.' : 'No recordings found.');
        render();
    }
    ui.onClick('OPEN_RECORDINGS', () => ui.open(SCREEN));
    async function refresh() {
        if (!sync() || pending) return;
        const request = pending = camera.listRecordings();
        const cameraKey = key(camera);
        if (!clips.length && !cached) status('Reading the SD card…');
        else { cached = true; showPage(); }
        render();
        try {
            const result = await request.result;
            if (!sync() || pending !== request || key(camera) !== cameraKey) return;
            clips = newestFirst(result.filter((item) => /\.(mp4|mov|ts)$/i.test(item.path)));
            cached = false;
            page = Math.min(page, Math.max(0, Math.ceil(clips.length / PAGE_SIZE) - 1));
            cache.put(cameraKey, clips);
            showPage();
        } catch (error) {
            if (sync() && pending === request) status(cached ? 'Showing cached recordings. Could not refresh; check camera Wi-Fi.' : error.code === 'size' ?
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
    cache.ready.then(() => {
        if (!visible() || !pending || clips.length || cached) return;
        const saved = cache.get(key(camera));
        if (saved !== null) { clips = saved; cached = true; showPage(); }
    });
    sync();
}

module.exports = { startRecordings };
