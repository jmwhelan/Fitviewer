'use strict';
const { requestWifi } = require('./wifi-screen');
const { watchScreen } = require('./screen-visibility');
function networkName(value) {
    return typeof value === 'string' && value.length && Buffer.byteLength(value, 'utf8') <= 32 &&
        !/[\x00-\x1f\x7f-\x9f\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u206f\ufeff]/.test(value) ? value : null;
}
function startWifiStatus(ctx, changed, send = requestWifi) {
    let active = null, timer = null, next = 0;
    const visible = watchScreen(ctx, 'MAIN', sync);
    function publish(value) {
        let label = 'Unavailable';
        if (value && value.code === 'ok' && Object.prototype.hasOwnProperty.call(value, 'current')) {
            const current = networkName(value.current), joining = networkName(value.joining);
            if ((value.current !== null && value.current !== '' && !current) ||
                (value.joining && !joining)) label = 'Unavailable';
            else label = current || (joining ? 'Connecting…' : 'Not connected');
        }
        changed(label);
    }
    function sync() {
        if (visible()) {
            if (!timer) { timer = setInterval(poll, 1000); timer.unref(); next = 0; poll(); }
        } else {
            if (timer) clearInterval(timer);
            timer = null;
            const previous = active; active = null;
            if (previous) previous.cancel();
            changed('Checking…');
        }
    }
    function poll() {
        if (!visible() || active || Date.now() < next) return;
        next = Date.now() + 5000;
        let request;
        try { request = active = send({ op: 'status' }); }
        catch (error) { publish(null); return; }
        request.result.then(value => {
            if (active === request && visible()) publish(value);
        }, () => { if (active === request && visible()) publish(null); }).then(() => {
            if (active === request) active = null;
        });
    }
    changed('Checking…'); sync();
    return { poll };
}
module.exports = { startWifiStatus, networkName };
