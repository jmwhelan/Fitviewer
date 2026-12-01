'use strict';

const { randomBytes } = require('crypto');
const { monotonicMs } = require('./park-monitor');

const SCREEN = 'PASSENGER_VIEWING';
const HIDE_DELAY_MS = 2000;

function startPassengerViewing(ctx, now = monotonicMs) {
    const { app, ui } = ctx;
    const listeners = [];
    let grant = null;
    let foreground = true;
    let closed = false;
    let hideTimer = null;

    function render() {
        ui.text('PASSENGER_STATUS', grant ? 'On for this session' : 'Off', 0, 'Text', { literal: true });
        ui.enabled('PASSENGER_ENABLE', !grant);
        ui.enabled('PASSENGER_DISABLE', !!grant);
    }
    function setGrant(value) {
        if (grant === value) return;
        grant = value;
        if (ui.isVisible(SCREEN)) render();
        listeners.forEach((listener) => listener());
    }
    function visible() {
        return !closed && foreground && ui.isVisible(SCREEN) && ui.hasFocus(SCREEN) &&
            (!ui.topScreen || ui.topScreen() === SCREEN);
    }
    function cancelHide() {
        clearTimeout(hideTimer);
        hideTimer = null;
    }
    function reset() {
        cancelHide();
        setGrant(null);
    }
    function show() {
        foreground = true;
        cancelHide();
    }
    function scheduleHide() {
        if (!grant || hideTimer) return;
        // iDrive can hide one screen before it reports the next one.
        hideTimer = setTimeout(reset, HIDE_DELAY_MS);
        hideTimer.unref();
    }

    ui.onClick('OPEN_PASSENGER_VIEWING', () => ui.open(SCREEN));
    ui.onClick('PASSENGER_ENABLE', () => {
        if (visible() && !grant) setGrant(randomBytes(12).toString('hex'));
    });
    ui.onClick('PASSENGER_DISABLE', () => { if (visible()) reset(); });
    ui.onVisible((name, shown) => {
        if (!shown) return;
        show();
        if (name === SCREEN) render();
    });
    if (ui.onTop) ui.onTop((top) => {
        if (top) show();
        else scheduleHide();
    });
    app.on('entryPointExecute', () => { foreground = true; reset(); });
    app.on('changeVisibility', (event) => {
        if (event && event.visible === true) {
            if (!ui.topScreen || ui.topScreen()) show();
        } else if (event && event.visible === false) {
            foreground = false;
            scheduleHide();
        }
    });
    app.on('shutdown', () => { closed = true; reset(); });

    return {
        evidence() {
            if (!grant || closed || !foreground || (ui.topScreen && !ui.topScreen())) return null;
            return { passengerSession: grant, passengerMs: now() };
        },
        onChange(listener) { listeners.push(listener); },
    };
}

module.exports = { startPassengerViewing };
