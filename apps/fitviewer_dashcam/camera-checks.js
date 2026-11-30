'use strict';

const { watchPark } = require('./park-monitor');

const SCREEN = 'CAMERA_CHECKS';
const LOCKED = 'Waiting for fresh Park and zero-speed readings.';
const READY = 'Select Run checks while connected to the camera Wi-Fi.';
const ERRORS = {
    timeout: 'Timed out', network: 'Camera unreachable', camera: 'Camera rejected the request',
    noEndpoint: 'Camera supplied no live stream address', endpoint: 'Invalid live stream address',
    rtsp: 'Stream description unavailable', xml: 'Unrecognized camera reply',
    path: 'Unrecognized recording path', size: 'Response exceeded the size limit',
};

function startCameraChecks(ctx, camera, observePark = watchPark) {
    const { ui } = ctx;
    let park = null;
    let timer = null;
    let active = null;
    let allowed = false;
    let foreground = true;
    let closed = false;
    const text = (id, value) => ui.text(id, value, 0, 'Text', { literal: true });

    function sync() {
        const visible = !closed && foreground && ui.isVisible(SCREEN) && ui.hasFocus(SCREEN);
        if (visible && !park) {
            park = observePark(ctx.signals, sync);
            timer = setInterval(sync, 200);
            timer.unref();
        } else if (!visible && park) {
            park.stop();
            park = null;
            clearInterval(timer);
        }
        const safe = !!(park && park.evidence());
        if (!safe && active) {
            const request = active;
            active = null;
            if (request.pending) request.pending.cancel();
        }
        if (safe !== allowed) {
            allowed = safe;
            text('CHECKS_STATUS', safe ? READY : LOCKED);
            text('CHECKS_CODEC', '');
            text('CHECKS_SD', '');
        }
        return safe;
    }

    async function read(session, operation, row, label, format) {
        let value;
        try {
            session.pending = operation();
            value = format(await session.pending.result);
        }
        catch (error) { value = ERRORS[error.code] || 'Check failed'; }
        if (sync() && active === session) text(row, label + value);
    }

    ui.onClick('OPEN_CAMERA_CHECKS', () => ui.open(SCREEN));
    ui.onClick('RUN_CAMERA_CHECKS', async () => {
        if (!sync() || active) return;
        const session = active = {};
        text('CHECKS_STATUS', 'Reading camera information…');
        text('CHECKS_CODEC', '');
        text('CHECKS_SD', '');
        try {
            await read(session, camera.probeStreamFormat, 'CHECKS_CODEC', 'Live format: ',
                (format) => format || 'No supported format advertised');
            if (!sync() || active !== session) return;
            await read(session, camera.listRecordings, 'CHECKS_SD', 'SD recordings: ', (records) => String(records.length));
            if (active === session) text('CHECKS_STATUS', 'Camera checks complete.');
        } finally {
            if (active === session) active = null;
        }
    });
    ui.onVisible((name) => { if (name === SCREEN) sync(); });
    ui.onFocus((name) => { if (name === SCREEN) sync(); });
    ctx.app.on('changeVisibility', (event) => {
        if (event && typeof event.visible === 'boolean') foreground = event.visible;
        sync();
    });
    ctx.app.on('shutdown', () => { closed = true; sync(); });
}

module.exports = { startCameraChecks };
