'use strict';

const net = require('net');
const { watchPark } = require('./park-monitor');
const { describeFailure } = require('./camera');

const SCREEN = 'LOCAL_SAMPLE';
const SOCKET = '/run/fitviewer-local.sock';
const VIDEO_PATH = '/dev/shm/mgu-video-fitviewer-media';
const VIDEO_ID = 1;
const LOCKED = 'Waiting for fresh Park and zero-speed readings.';
const NO_RENDERER = 'The local test requires the MGU Store renderer.';
const TERMINAL = {
    ended: 'Sample finished. Select Play to replay.',
    stopped: 'Stopped.',
    decoder_failed: 'The local decoder stopped with an error.',
    unsupported: 'This video format is unsupported. Try an H.264 recording up to 1080p.',
    recording_unconfirmed: 'Preview stopped because recording could not be confirmed.',
    too_large: 'This recording exceeds the cache limit or available space.',
    cache_unavailable: 'BMW temporary video storage is unavailable. The local test clip is still available.',
    media_failed: 'The camera video could not be read. Check the camera Wi-Fi.',
};
const SOCKET_FAILURES = {
    ENOENT: 'Playback helper is missing. Check the Fit Viewer update in MGU Store.',
    ECONNREFUSED: 'Playback helper is inactive. Check its status in MGU Store.',
    EACCES: 'Fit Viewer could not access the playback helper.',
    EPERM: 'Fit Viewer could not access the playback helper.',
};

function startLocalSample(ctx, connect = () => net.createConnection(SOCKET), observePark = watchPark, camera, passengerViewing) {
    const { ui } = ctx;
    let park = null;
    let session = null;
    let closed = false;
    let appForeground = true;
    let status = '';
    let selection = { mode: 'sample' };
    let lookup = null;

    function visible() {
        return !closed && appForeground && ui.isVisible(SCREEN) && ui.hasFocus(SCREEN) &&
            (!ui.topScreen || ui.topScreen() === SCREEN);
    }
    function renderer() {
        const gpu = ctx.display && ctx.display.gpu;
        return gpu && gpu.native && gpu.ready && gpu.onScreen === true && gpu.info && gpu.info.video ? gpu : null;
    }
    function stop(message) {
        if (lookup) lookup.cancel();
        lookup = null;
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
        const passengerEvidence = passengerViewing && passengerViewing.evidence();
        const evidence = passengerEvidence || park.evidence();
        const grant = evidence && evidence.passengerSession;
        const gpu = renderer();
        const active = session || lookup;
        if (active && (!evidence || active.grant !== grant || !gpu || (session && session.gpu !== gpu))) {
            stop(!gpu ? NO_RENDERER : evidence ? 'Viewing permission changed. Select Play to restart.' : LOCKED);
        }
        return evidence;
    }
    function write(current, op, evidence, extra) {
        if (!current.socket.write(JSON.stringify(Object.assign({ op }, evidence, extra)) + '\n')) {
            stop('Playback service connection stalled.');
        }
    }

    const timer = setInterval(() => {
        const evidence = sync();
        if (session && session.connected) write(session, 'lease', evidence);
    }, 200);
    timer.unref();

    function open(mode, target) {
        stop('');
        selection = { mode, target };
        if (ui.visible) ui.visible('SAMPLE_PAUSE', mode !== 'live');
        if (ctx.hideButton) ctx.hideButton('SAMPLE_PAUSE', mode === 'live');
        ui.open(SCREEN);
    }
    ui.onClick('OPEN_LOCAL_SAMPLE', () => open('sample'));
    ui.onClick('OPEN_LIVE_PREVIEW', () => open('live'));
    ui.onClick('SAMPLE_STOP', () => stop('Stopped.'));
    ui.onClick('SAMPLE_PAUSE', () => {
        const evidence = sync();
        if (selection.mode !== 'live' && session && session.ready && !session.pending) {
            session.pending = true;
            write(session, session.paused ? 'resume' : 'pause', evidence);
        }
    });
    ui.onClick('SAMPLE_PLAY', () => {
        const evidence = sync();
        const gpu = renderer();
        if (!visible() || session || lookup || !evidence || !gpu) return;
        if (selection.mode !== 'live') return start(gpu, selection, evidence.passengerSession);
        const request = lookup = camera.streamDetails();
        request.grant = evidence.passengerSession;
        status = 'Checking the live video format…';
        request.result.then(({ endpoint, format }) => {
            sync();
            if (lookup !== request) return;
            lookup = null;
            if (format !== 'H.264') {
                status = format ? 'Live preview requires H.264. Camera advertises ' + format + '.' :
                    'Camera did not advertise a supported live video format.';
                return;
            }
            start(renderer(), { mode: 'live', target: endpoint.uri }, request.grant);
        }, (error) => {
            if (lookup !== request) return;
            lookup = null;
            status = describeFailure(error);
        });
    });
    function start(gpu, playback, grant) {
        const isSample = playback.mode === 'sample';
        const socket = connect();
        const current = session = { socket, gpu, grant, buf: '', connected: false, ready: false, paused: false, pending: false };
        status = isSample ? 'Starting the local decoder…' :
            playback.mode === 'live' ? 'Confirming recording and opening the stream…' : 'Downloading and preparing the recording…';
        current.connectTimer = setTimeout(() => {
            if (session === current && !current.ready) stop('The local decoder did not start.');
        }, isSample ? 4000 : playback.mode === 'live' ? 20000 : 110000);
        socket.on('connect', () => {
            const initial = sync();
            if (session !== current) return;
            current.connected = true;
            write(current, 'start', initial, playback);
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
                    status = isSample ? 'Playing local test clip.' : playback.mode === 'live' ? 'Live preview.' : 'Playing recording.';
                } else if (current.ready && current.pending && (event === 'paused' || event === 'resumed')) {
                    current.pending = false;
                    current.paused = event === 'paused';
                    status = current.paused ? 'Paused.' : isSample ? 'Playing local test clip.' : 'Playing recording.';
                } else if (event === 'ended' && !isSample) stop('Recording finished.');
                else if (event === 'locked') stop(current.grant ?
                    'Passenger playback permission expired. Select Play to retry.' : LOCKED);
                else if (Object.prototype.hasOwnProperty.call(TERMINAL, event)) stop(TERMINAL[event]);
                else stop('Invalid playback service reply.');
            }
        });
        socket.on('error', (error) => {
            if (session === current) stop(SOCKET_FAILURES[error.code] || disconnected(current));
        });
        socket.on('close', () => { if (session === current) stop(disconnected(current)); });
    }
    function disconnected(current) {
        if (!current.connected) return 'Could not connect to the playback helper.';
        if (!current.ready) return 'Playback helper closed before video started.';
        return 'Playback helper disconnected during playback.';
    }
    ui.onVisible((name, shown) => {
        if (name !== SCREEN) return;
        if (shown) appForeground = true;
        sync();
    });
    ui.onFocus((name) => { if (name === SCREEN) sync(); });
    if (ui.onTop) ui.onTop((top) => {
        if (top === SCREEN) appForeground = true;
        sync();
    });
    if (passengerViewing) passengerViewing.onChange(sync);
    ctx.app.on('entryPointExecute', () => {
        appForeground = true;
        selection = { mode: 'sample' };
        stop('');
        sync();
    });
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
        if (evidence && evidence.passengerSession) cv.text('Passenger viewing on', 100, 46, 22, '#ffffff');
        const message = !evidence ? LOCKED : !gpu ? NO_RENDERER : status ||
            (selection.mode === 'sample' ? 'Select Play to start the test clip.' : selection.mode === 'live' ? 'Select Play to start live preview.' : 'Select Play to open the recording.');
        cv.text(message, 100, 426, 26, '#ffffff');
        return ui.image('LOCAL_SAMPLE_GFX', cv);
    });
    return { open };
}

module.exports = { startLocalSample };
