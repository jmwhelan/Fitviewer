'use strict';

const READY = 'Connect to the camera Wi-Fi, then check the camera.';
const FAILED = {
    timeout: 'Camera timed out. Check the Wi-Fi connection and retry.',
    network: 'Camera unreachable. Check the Wi-Fi connection and retry.',
    camera: 'Camera replied but rejected the information request.',
    http: 'Camera returned an unexpected HTTP response.',
    size: 'Camera replied with more data than expected.',
    xml: 'Camera replied with an unrecognized information format.',
};

function start(ctx, camera) {
    const { ui } = ctx;
    const screen = ctx.connectionScreen || 'MAIN';
    let active = null;
    let closed = false;
    const status = (message) => ui.text('CAMERA_STATUS', message, 0, 'Text', { literal: true });
    const details = (identity) => {
        ui.text('CAMERA_MODEL', identity && identity.model ? 'Model: ' + identity.model : '', 0, 'Text', { literal: true });
        ui.text('CAMERA_FIRMWARE', identity && identity.firmware ? 'Firmware: ' + identity.firmware : '', 0, 'Text', { literal: true });
    };
    function reset() {
        const previous = active;
        active = null;
        if (previous) previous.cancel();
        details(null);
        status(READY);
    }

    ui.onClick('CHECK_CAMERA', async () => {
        if (closed || active || !ui.isVisible(screen) || !ui.hasFocus(screen)) return;
        const request = active = camera.probeIdentity();
        details(null);
        status('Checking camera…');
        try {
            const identity = await request.result;
            if (active !== request) return;
            details(identity);
            status(identity.model || identity.firmware ? 'Camera reachable.' : 'Camera reachable. Model and firmware unavailable.');
        } catch (err) {
            if (active === request) {
                const message = err.code === 'network' && err.networkCode
                    ? 'Camera unreachable (' + err.networkCode + '). Check the camera Wi-Fi.'
                    : FAILED[err.code] || 'Camera check failed.';
                status(message);
            }
        } finally {
            if (active === request) active = null;
        }
    });
    ui.onVisible((name, visible) => { if (name === screen && !visible) reset(); });
    ui.onFocus((name, focused) => { if (name === screen && !focused) reset(); });
    ctx.app.on('changeVisibility', (event) => { if (event && event.visible === false) reset(); });
    ctx.app.on('shutdown', () => { closed = true; reset(); });
}

module.exports = { start };
