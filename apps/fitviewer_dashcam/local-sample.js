'use strict';

const net = require('net');
const { mediaGuard } = require('./media-guard');
const { watchScreen } = require('./screen-visibility');
const { describeFailure } = require('./camera');
const { playbackLayout } = require('./playback-layout');
const { mediaFields } = require('./diagnostics');

const SCREEN = 'LOCAL_SAMPLE';
const SOCKET = '/run/fitviewer-local.sock';
const VIDEO_PATH = '/dev/shm/mgu-video-fitviewer-media';
const VIDEO_ID = 1;
const NO_RENDERER = 'The local test requires the MGU Store renderer.';
const TERMINAL = {
    lease_expired: 'Playback helper heartbeat timed out. Select Play to retry.',
    ended: 'Sample finished. Select Play to replay.',
    stopped: 'Stopped.',
    decoder_failed: 'Decoder could not play this video. Codec/profile or hardware support may be incompatible.',
    unsupported: 'This video format is unsupported. Try 8-bit H.264 up to 2560x1440.',
    recording_unconfirmed: 'Preview stopped because recording could not be confirmed.',
    too_large: 'Video reached the buffer limit or available space.',
    cache_unavailable: 'BMW temporary video storage is unavailable. The local test clip is still available.',
    media_failed: 'The camera video could not be read. Check the camera Wi-Fi.',
};
const SOCKET_FAILURES = {
    ENOENT: 'Playback helper is missing. Check the Fit Viewer update in MGU Store.',
    ECONNREFUSED: 'Playback helper is inactive. Check its status in MGU Store.',
    EACCES: 'Fit Viewer could not access the playback helper.',
    EPERM: 'Fit Viewer could not access the playback helper.',
};

function recordingFailure(event, fields) {
    if (fields.detail === 'playback_stalled') return 'Recording playback stopped advancing. See Logs for frame and cache measurements.';
    if (fields.stage === 'worker' && fields.detail === 'size_or_space') return 'Playback cache feedback could not be updated: temporary storage is full or over quota. See Logs.';
    if (fields.stage === 'worker' && fields.detail === 'local_io') return 'Playback helper could not update local playback state. See Logs.';
    if (event === 'decoder_failed' && fields.workerSignal) return 'Video decoder stopped (signal ' + fields.workerSignal + '). See Logs.';
    if (event === 'decoder_failed' && Number.isInteger(fields.workerExit)) return 'Video decoder exited (' + fields.workerExit + '). See Logs.';
    const guard = mediaGuard(fields);
    if (guard) return guard[1] + ' See Logs (guard ' + fields.workerExit + ').';
    if (fields.workerSignal) return 'Recording worker stopped (signal ' + fields.workerSignal + '). See Logs.';
    if (fields.detail === 'worker_exception') return 'Recording worker error: ' + (fields.exception || 'unknown') + '. See Logs.';
    if (fields.workerExit && ['started', 'connecting', 'headers_received', 'checking_space', 'opening_file', 'receiving', 'worker_exit'].indexOf(fields.detail) >= 0)
        return 'Recording worker exited (' + fields.workerExit + ') during ' + fields.detail.replace(/_/g, ' ') + '. See Logs.';
    if (fields.codec === 'hevc') return 'This recording uses H.265/HEVC. Playback currently requires H.264.';
    if (fields.width > 2560 || fields.height > 1440) return 'Recording is ' + fields.width + 'x' + fields.height + '. Playback currently accepts up to 2560x1440.';
    const messages = {
        http_status: fields.httpStatus ? 'Recording download returned HTTP ' + fields.httpStatus + '. Check the camera address or try another clip.' : 'Camera rejected the recording download.',
        response_encoding: 'Camera used an unsupported recording download encoding.',
        non_video_response: 'Camera returned a web/XML reply instead of the recording.',
        invalid_path: 'The selected recording path is unsupported.',
        invalid_length: 'Camera returned an invalid recording size.',
        empty_response: 'Camera returned an empty recording.',
        incomplete_download: 'Recording download was incomplete. Try another completed clip.',
        download_timeout: 'Recording download timed out. Check camera Wi-Fi and retry.',
        download_network: 'Camera connection failed during the recording download.',
        http_protocol: 'Camera returned an invalid recording download response.',
        container_open: 'Recording stream could not be opened as video. Try an older completed clip.',
        stream_info: 'Could not read the recording stream format.',
        no_video: 'The recording has no supported video track.',
        bitstream_filter: 'Could not prepare the recording video for playback.',
        packet_read: 'Could not read the recording video packets. Try another completed clip.',
        local_io: 'Could not prepare local recording files.',
        invalid_configuration: 'Camera address settings were rejected by the helper.',
    };
    return messages[fields.detail] || TERMINAL[event];
}

function startLocalSample(ctx, camera, connect = () => net.createConnection(SOCKET)) {
    const { ui } = ctx;
    let session = null;
    let status = '';
    let selection = { mode: ctx.initialPlaybackMode || 'sample' };
    let lookup = null;
    let view = null;
    const viewNames = ['Front', 'Rear', 'Dual'];
    function note(code, extra) {
        if (ctx.diagnostics) ctx.diagnostics.record(code, Object.assign({ mode: selection.mode }, extra));
    }
    const visible = watchScreen(ctx, SCREEN, sync);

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
            if (session || lookup) note('visibility_lost');
            stop('');
            return null;
        }
        const gpu = renderer();
        if ((session || lookup) && (!gpu || (session && session.gpu !== gpu))) { note('renderer_lost'); stop(NO_RENDERER); }
        return gpu;
    }
    function write(current, op, extra) {
        // Sequence freshness is checked on this socket; only the helper measures time.
        const sequence = ++current.sequence;
        if (!current.socket.write(JSON.stringify(Object.assign({ op, sequence }, extra, op === 'start' && camera && camera.configuration ? { camera: camera.configuration() } : {})) + '\n')) {
            note('ipc_stalled');
            stop('Playback service connection stalled.');
        }
    }

    const timer = setInterval(() => {
        sync();
        if (session && session.connected) write(session, 'lease');
    }, 200);
    timer.unref();

    function open(mode, target) {
        stop('');
        selection = { mode, target };
        if (ui.visible) { ui.visible('SAMPLE_PAUSE', mode !== 'live'); ui.visible('SAMPLE_VIEW', mode === 'live'); }
        if (ctx.hideButton) ctx.hideButton('SAMPLE_PAUSE', mode === 'live');
        ui.open(SCREEN);
    }
    ui.onClick('OPEN_LOCAL_SAMPLE', () => open('sample'));
    ui.onClick('OPEN_LIVE_PREVIEW', () => open('live'));
    ui.onClick('SAMPLE_STOP', () => { note('playback_stopped'); stop('Stopped.'); });
    ui.onClick('SAMPLE_PAUSE', () => {
        sync();
        if (selection.mode !== 'live' && session && session.ready && !session.pending) {
            session.pending = true;
            write(session, session.paused ? 'resume' : 'pause');
        }
    });
    function play() {
        const gpu = sync();
        if (session || lookup || !gpu) return;
        if (selection.mode !== 'live') return start(gpu, selection);
        const request = lookup = camera.streamDetails();
        status = 'Checking the live video format…';
        request.result.then(({ endpoint, format }) => {
            const currentRenderer = sync();
            if (lookup !== request || !currentRenderer) return;
            lookup = null;
            if (format !== 'H.264') {
                note('unsupported');
                status = format ? 'Live preview requires H.264. Camera advertises ' + format + '.' :
                    'Camera did not advertise a supported live video format.';
                return;
            }
            start(currentRenderer, { mode: 'live', target: endpoint.uri });
        }, (error) => {
            if (lookup !== request) return;
            lookup = null;
            status = describeFailure(error);
        });
    }
    ui.onClick('SAMPLE_PLAY', play);
    ui.onClick('SAMPLE_VIEW', () => {
        const gpu = sync();
        if (!gpu || selection.mode !== 'live' || lookup || (session && !session.ready)) return;
        const resume = !!session;
        const next = view === null ? 0 : (view + 1) % 3;
        stop('Switching to ' + viewNames[next] + ' view…');
        const request = lookup = camera.switchView(next);
        request.result.then(() => {
            if (!sync() || lookup !== request) return;
            lookup = null;
            view = next;
            status = viewNames[view] + ' view selected. Select Play to preview.';
            if (resume) play();
        }, (error) => {
            if (lookup !== request) return;
            lookup = null;
            status = error.code === 'recordingUnconfirmed' ? 'View switch stopped: camera recording could not be confirmed.' :
                error.code === 'camera' ? 'Camera refused this view. The view may be unsupported.' :
                'View switch could not be confirmed. Check camera Wi-Fi and retry.';
        });
    });
    if (ui.visible) ui.visible('SAMPLE_VIEW', selection.mode === 'live');
    function start(gpu, playback) {
        note('playback_start');
        const isSample = playback.mode === 'sample';
        const socket = connect();
        const current = session = { socket, gpu, sequence: 0, buf: '', connected: false, ready: false, paused: false, pending: false };
        status = isSample ? 'Starting the local decoder…' :
            playback.mode === 'live' ? 'Confirming recording and opening the stream…' : 'Opening recording stream…';
        current.connectTimer = setTimeout(() => {
            if (session === current && !current.ready) { note('startup_timeout'); stop('The local decoder did not start.'); }
        }, isSample ? 4000 : playback.mode === 'live' ? 20000 : 110000);
        socket.on('connect', () => {
            sync();
            if (session !== current) return;
            current.connected = true;
            note('helper_connected');
            write(current, 'start', playback);
        });
        socket.on('data', (chunk) => {
            sync();
            if (session !== current) return;
            current.buf += chunk.toString('ascii');
            let newline;
            while (session === current && (newline = current.buf.indexOf('\n')) !== -1) {
                if (newline > 2048) { note('invalid_reply'); return stop('Invalid playback service reply.'); }
                const line = current.buf.slice(0, newline);
                current.buf = current.buf.slice(newline + 1);
                let event, reply;
                try { reply = JSON.parse(line); event = reply.event; } catch (error) { note('invalid_reply'); return stop('Invalid playback service reply.'); }
                if (event === 'progress' && playback.mode === 'recording') {
                    // Preparation continues while the decoder tails the growing recording.
                    if (current.ready) continue;
                    const fields = mediaFields(reply.diagnostic);
                    status = fields.detail === 'receiving' ? 'Downloading recording: ' + (Number(fields.bytes || 0) / 1048576).toFixed(1) +
                        (fields.totalBytes ? ' / ' + (fields.totalBytes / 1048576).toFixed(1) : '') + ' MB' :
                        fields.stage === 'prepare' ? 'Preparing recording stream…' : 'Opening recording stream…';
                    continue;
                }
                if (Object.prototype.hasOwnProperty.call(TERMINAL, event)) note(event === 'ended' ? 'playback_ended' : event === 'stopped' ? 'playback_stopped' : event,
                    Object.assign({ reason: reply.reason }, mediaFields(reply.diagnostic)));
                if (event === 'ready' && !current.ready) {
                    note('video_ready');
                    clearTimeout(current.connectTimer);
                    current.ready = true;
                    status = isSample ? 'Playing local test clip.' : playback.mode === 'live' ? 'Live preview' + (view === null ? '.' : ': ' + viewNames[view] + '.') : 'Playing recording.';
                } else if (current.ready && current.pending && (event === 'paused' || event === 'resumed')) {
                    note(event === 'paused' ? 'playback_paused' : 'playback_resumed');
                    current.pending = false;
                    current.paused = event === 'paused';
                    status = current.paused ? 'Paused.' : isSample ? 'Playing local test clip.' : 'Playing recording.';
                } else if (event === 'ended' && !isSample) stop('Recording finished.');
                else if (event === 'lease_expired' && reply.reason === 'protocol_sequence')
                    stop('Playback protocol mismatch. Update both Fit Viewer and its helper.');
                else if (event === 'lease_expired' && reply.reason === 'session_limit')
                    stop('Viewing session ended. Select Play to start another session.');
                else if (Object.prototype.hasOwnProperty.call(TERMINAL, event)) stop(selection.mode === 'recording' ?
                    recordingFailure(event, mediaFields(reply.diagnostic)) : TERMINAL[event]);
                else { note('invalid_reply'); stop('Invalid playback service reply.'); }
            }
            if (session === current && current.buf.length > 2048) { note('invalid_reply'); stop('Invalid playback service reply.'); }
        });
        socket.on('error', (error) => {
            if (session === current) { note('helper_error', { errno: error.code }); stop(SOCKET_FAILURES[error.code] || disconnected(current)); }
        });
        socket.on('close', () => { if (session === current) { note('helper_disconnected'); stop(disconnected(current)); } });
    }
    function disconnected(current) {
        if (!current.connected) return 'Could not connect to the playback helper.';
        if (!current.ready) return 'Playback helper closed before video started.';
        return 'Playback helper disconnected during playback.';
    }
    ctx.app.on('entryPointExecute', () => {
        selection = { mode: ctx.initialPlaybackMode || 'sample' };
        view = null;
        stop('');
    });
    ctx.app.on('shutdown', () => clearInterval(timer));
    ctx.loop(SCREEN, 10, () => {
        const gpu = sync();
        if (!visible()) return;
        const cv = ctx.canvas(1600, 520).clear('#101010');
        const layout = playbackLayout(cv.extra);
        if (ctx.sidebar && cv.roundRect) {
            cv.roundRect(layout.video.x, layout.video.y, layout.video.w, layout.video.h, 10, '#080b10');
            if (!session || !session.ready) cv.text(selection.mode === 'live' ? 'Live camera' :
                selection.mode === 'recording' ? 'Recording' : 'Local test clip', layout.video.x + 40, layout.video.y + layout.video.h / 2, 32, '#aab5c4');
        }
        if (session && session.ready && gpu === session.gpu) {
            gpu.video(VIDEO_ID, VIDEO_PATH);
            cv.video(VIDEO_ID, ctx.sidebar ? layout.video.x : 480, ctx.sidebar ? layout.video.y : 42, ctx.sidebar ? layout.video.w : 640, ctx.sidebar ? layout.video.h : 360, 0);
        }
        const message = !gpu ? NO_RENDERER : status ||
            (selection.mode === 'sample' ? 'Select Play to start the test clip.' : selection.mode === 'live' ? 'Select Play to start live preview.' : 'Select Play to open the recording.');
        cv.text(message, ctx.sidebar ? layout.status.x : 100, ctx.sidebar ? layout.status.y : 426, 24, '#ffffff');
        return ui.image('LOCAL_SAMPLE_GFX', cv);
    });
    return { open, play, stop: () => stop('Stopped.'), mode: () => selection.mode };
}

module.exports = { startLocalSample, recordingFailure };
