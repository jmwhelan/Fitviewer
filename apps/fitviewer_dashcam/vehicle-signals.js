'use strict';

const SCREEN = 'VEHICLE_SIGNALS';
const GROUPS = [
    ['de.bmw.infrastructure.VehicleInformation', ['statusGearboxDrive', 'DataPowerTrain2']],
    ['de.bmw.infotainment.vehicle.Vehicle2', ['statusCarSpeed2'], { pollMs: 2000 }],
];

function enumDisplay(value) {
    if (typeof value === 'string' && /^[A-Za-z0-9_+-]{1,40}$/.test(value)) return value;
    if (Number.isSafeInteger(value) && value >= 0 && value < 65535) return String(value);
    return 'invalid or missing';
}

function speedDisplay(raw) {
    return Number.isInteger(raw) && raw >= 0 && raw < 65535
        ? (raw / 64).toFixed(2) + ' km/h' : 'invalid or missing';
}

function monotonicMs() {
    const [seconds, nanoseconds] = process.hrtime();
    return seconds * 1000 + Math.floor(nanoseconds / 1e6);
}

function startVehicleSignals(ctx, now = monotonicMs) {
    const { ui } = ctx;
    let active = null;
    let closed = false;

    function end() {
        if (!active) return;
        const session = active;
        active = null;
        clearInterval(session.timer);
        for (const sub of session.subs) if (sub && sub.shutdown) sub.shutdown();
    }

    function begin() {
        if (closed || active || !ui.isVisible(SCREEN) || !ui.hasFocus(SCREEN)) return;
        const session = active = { samples: {}, subs: [], failed: [], shown: {} };
        function describe(i, signal, property, format) {
            if (session.failed[i]) return 'unavailable';
            const sub = session.subs[i];
            if (sub && sub.available === false) return 'provider unavailable';
            const sample = session.samples[signal];
            if (!sample) return 'waiting for data';
            return format(sample.value && sample.value[property]) +
                ' (' + Math.max(0, Math.floor((now() - sample.at) / 1000)) + 's ago)';
        }
        function render() {
            if (active !== session) return;
            const put = (id, value) => {
                if (session.shown[id] === value) return;
                session.shown[id] = value;
                ui.text(id, value, 0, 'Text', { literal: true });
            };
            put('SELECTOR_STAGE', 'Selector stage: ' + describe(0, 'statusGearboxDrive', 'statusActualStageDrive', enumDisplay));
            put('CURRENT_GEAR', 'Gear: ' + describe(0, 'statusGearboxDrive', 'statusActualGearDrive', enumDisplay));
            put('POWERTRAIN_SELECTOR', 'Powertrain selector: ' + describe(0, 'DataPowerTrain2', 'statusGearSelectionDrive', enumDisplay));
            put('VEHICLE_SPEED', 'Speed: ' + describe(1, 'statusCarSpeed2', 'speedVehicleCentreOfGravity', speedDisplay));
        }
        render();
        session.timer = setInterval(render, 1000);
        session.timer.unref();
        GROUPS.forEach(([iface, fields, options], i) => {
            Promise.resolve().then(() => {
                if (active !== session) return null;
                const handlers = {};
                fields.forEach((field) => {
                    handlers[field] = (value) => {
                        if (active === session) session.samples[field] = { value, at: now() };
                    };
                });
                return ctx.signals.watch(iface, '1', handlers, undefined, options);
            }).then((sub) => {
                if (!sub) return;
                if (active !== session) {
                    if (sub.shutdown) sub.shutdown();
                    return;
                }
                session.subs[i] = sub;
                session.failed[i] = !!sub.error;
            }).catch(() => {
                if (active === session) session.failed[i] = true;
            });
        });
    }

    ui.onClick('OPEN_VEHICLE_SIGNALS', () => ui.open(SCREEN));
    ui.onVisible((name, visible) => { if (name === SCREEN) (visible ? begin : end)(); });
    ui.onFocus((name, focused) => { if (name === SCREEN) (focused ? begin : end)(); });
    ctx.app.on('changeVisibility', (event) => {
        if (event && event.visible === false) end();
        else if (event && event.visible === true) begin();
    });
    ctx.app.on('shutdown', () => { closed = true; end(); });
    begin();
}

module.exports = { startVehicleSignals };
