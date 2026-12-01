'use strict';

const { randomBytes } = require('crypto');
const { monotonicMs } = require('./park-monitor');

const SCREEN = 'PASSENGER_VIEWING';
const HIDE_DELAY_MS = 800;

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
    function reset() {
        clearTimeout(hideTimer);
        hideTimer = null;
        setGrant(null);
    }

    ui.onClick('OPEN_PASSENGER_VIEWING', () => ui.open(SCREEN));
    ui.onClick('PASSENGER_ENABLE', () => {
        if (visible() && !grant) setGrant(randomBytes(12).toString('hex'));
    });
    ui.onClick('PASSENGER_DISABLE', () => { if (visible()) reset(); });
    ui.onVisible((name, shown) => { if (name === SCREEN && shown) render(); });
    if (ui.onTop) ui.onTop((top) => {
        clearTimeout(hideTimer);
        hideTimer = null;
        if (!top && grant) {
            // RHMI briefly reports no top screen while moving between our own menus.
            hideTimer = setTimeout(reset, HIDE_DELAY_MS);
            hideTimer.unref();
        }
    });
    if (ui.rhmi) ui.rhmi.on('applicationStackChanged', (stack) => {
        if (!stack || !Object.prototype.hasOwnProperty.call(stack, 'ROOT_APP')) reset();
    });
    app.on('entryPointExecute', () => { foreground = true; reset(); });
    app.on('changeVisibility', (event) => {
        if (event && typeof event.visible === 'boolean') foreground = event.visible;
        if (!foreground) reset();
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
