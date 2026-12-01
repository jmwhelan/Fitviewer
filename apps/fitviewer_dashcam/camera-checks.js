'use strict';

const { watchScreen } = require('./screen-visibility');
const { describeFailure } = require('./camera');

const SCREEN = 'CAMERA_CHECKS';
const READY = 'Select Run checks while connected to the camera Wi-Fi.';
const ERRORS = {
    timeout: 'Timed out', network: 'Camera unreachable', camera: 'Camera rejected the request',
    xml: 'Unrecognized camera reply',
    path: 'Unrecognized recording path', size: 'Response exceeded the size limit',
};

function startCameraChecks(ctx, camera) {
    const { ui } = ctx;
    let active = null;
    let wasVisible = false;
    const text = (id, value) => ui.text(id, value, 0, 'Text', { literal: true });
    const visible = watchScreen(ctx, SCREEN, sync);

    function sync() {
        const shown = visible();
        if (!shown && active) {
            const request = active;
            active = null;
            if (request.pending) request.pending.cancel();
        }
        if (shown !== wasVisible) {
            wasVisible = shown;
            text('CHECKS_STATUS', READY);
            text('CHECKS_CODEC', '');
            text('CHECKS_SD', '');
        }
        return shown;
    }

    async function read(session, operation, row, label, format, explain) {
        let value;
        try {
            session.pending = operation();
            value = format(await session.pending.result);
        }
        catch (error) { value = explain ? explain(error) : ERRORS[error.code] || 'Check failed'; }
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
                (format) => format || 'No supported format advertised', describeFailure);
            if (!sync() || active !== session) return;
            await read(session, camera.listRecordings, 'CHECKS_SD', 'SD recordings: ', (records) => String(records.length));
            if (active === session) text('CHECKS_STATUS', 'Camera checks complete.');
        } finally {
            if (active === session) active = null;
        }
    });
}

module.exports = { startCameraChecks };
