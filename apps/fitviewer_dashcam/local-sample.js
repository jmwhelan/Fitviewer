'use strict';

const net = require('net');
const { watchPark } = require('./park-monitor');

const SCREEN = 'LOCAL_SAMPLE';
const SOCKET = '/run/fitviewer-local.sock';
const VIDEO_PATH = '/dev/shm/mgu-video-fitviewer';
const VIDEO_ID = 1;
const LOCKED = 'Waiting for fresh Park and zero-speed readings.';
const NO_RENDERER = 'The local test requires the MGU Store renderer.';
const TERMINAL = {
    ended: 'Sample finished. Press Play sample to replay.',
    locked: LOCKED,
    stopped: 'Stopped.',
    decoder_failed: 'The local decoder stopped with an error.',
};

function startLocalSample(ctx, connect = () => net.createConnection(SOCKET), observePark = watchPark) {
    const { ui } = ctx;
    let park = null;
    let session = null;
    let closed = false;
    let appForeground = true;
    let status = '';

    function visible() {
        return !closed && appForeground && ui.isVisible(SCREEN) && ui.hasFocus(SCREEN);
    }
    function renderer() {
        const gpu = ctx.display && ctx.display.gpu;
        return gpu && gpu.native && gpu.ready && gpu.onScreen === true && gpu.info && gpu.info.video ? gpu : null;
    }
    function stop(message) {
        const previous = session;
        session = null;
        if (previous) {
            clearTimeout(previous.connectTimer);
            previous.gpu.dropVideo(VIDEO_ID);
            previous.socket.destroy();
        }
        status = message;
    }
    function sync() {
        if (!visible()) {
            if (park) park.stop();
            park = null;
            stop('');
            return null;
        }
        if (!park) park = observePark(ctx.signals, sync);
        const evidence = park.evidence();
        const gpu = renderer();
        if (session && (!evidence || session.gpu !== gpu)) stop(!evidence ? LOCKED : NO_RENDERER);
        return evidence;
    }
    function write(current, op, evidence) {
        if (!current.socket.write(JSON.stringify(Object.assign({ op }, evidence)) + '\n')) {
            stop('Playback service connection stalled.');
        }
    }

    const timer = setInterval(() => {
        const evidence = sync();
        if (session && session.connected) write(session, 'lease', evidence);
    }, 200);
    timer.unref();

    ui.onClick('OPEN_LOCAL_SAMPLE', () => ui.open(SCREEN));
    ui.onClick('SAMPLE_STOP', () => stop('Stopped.'));
    ui.onClick('SAMPLE_PAUSE', () => {
        const evidence = sync();
        if (session && session.ready && !session.pending) {
            session.pending = true;
            write(session, session.paused ? 'resume' : 'pause', evidence);
        }
    });
    ui.onClick('SAMPLE_PLAY', () => {
        const evidence = sync();
        const gpu = renderer();
        if (!visible() || session || !evidence || !gpu) return;
        const socket = connect();
        const current = session = { socket, gpu, buf: '', connected: false, ready: false, paused: false, pending: false };
        status = 'Starting the local decoder…';
        current.connectTimer = setTimeout(() => {
            if (session === current && !current.ready) stop('The local decoder did not start.');
        }, 4000);
        socket.on('connect', () => {
            const initial = sync();
            if (session !== current) return;
            current.connected = true;
            write(current, 'start', initial);
        });
        socket.on('data', (chunk) => {
            sync();
            if (session !== current) return;
            current.buf += chunk.toString('ascii');
            if (current.buf.length > 2048) return stop('Invalid playback service reply.');
            let newline;
            while (session === current && (newline = current.buf.indexOf('\n')) !== -1) {
                const line = current.buf.slice(0, newline);
                current.buf = current.buf.slice(newline + 1);
                let event;
                try { event = JSON.parse(line).event; } catch (error) { return stop('Invalid playback service reply.'); }
                if (event === 'ready' && !current.ready) {
                    clearTimeout(current.connectTimer);
                    current.ready = true;
                    status = 'Playing local test clip.';
                } else if (current.ready && current.pending && (event === 'paused' || event === 'resumed')) {
                    current.pending = false;
                    current.paused = event === 'paused';
                    status = current.paused ? 'Paused.' : 'Playing local test clip.';
                } else if (Object.prototype.hasOwnProperty.call(TERMINAL, event)) stop(TERMINAL[event]);
                else stop('Invalid playback service reply.');
            }
        });
        const lost = () => { if (session === current) stop('Local playback service disconnected.'); };
        socket.on('error', lost);
        socket.on('close', lost);
    });
    ui.onVisible((name) => { if (name === SCREEN) sync(); });
    ui.onFocus((name) => { if (name === SCREEN) sync(); });
    ctx.app.on('changeVisibility', (event) => {
        if (event && typeof event.visible === 'boolean') appForeground = event.visible;
        sync();
    });
    ctx.app.on('shutdown', () => { closed = true; clearInterval(timer); sync(); });
    ctx.loop(SCREEN, 10, () => {
        const evidence = sync();
        if (!visible()) return;
        const gpu = renderer();
        const cv = ctx.canvas(1600, 520).clear('#101010');
        if (session && session.ready && evidence && gpu === session.gpu) {
            gpu.video(VIDEO_ID, VIDEO_PATH);
            cv.video(VIDEO_ID, 480, 42, 640, 360, 0);
        }
        const message = !evidence ? LOCKED : !gpu ? NO_RENDERER : status || 'Press Play sample.';
        cv.text(message, 100, 426, 26, '#ffffff');
        return ui.image('LOCAL_SAMPLE_GFX', cv);
    });
}

module.exports = { startLocalSample };
