'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const { watchScreen } = require('./screen-visibility');

const SCREEN = 'WIFI';
const SOCKET = '/run/fitviewer-wifi.sock';
const MESSAGES = {
    projection: 'End the reported wireless CarPlay or Android Auto session to switch here.',
    unavailable: 'Wi-Fi switching is unavailable. Use MGU Store → Settings → Wi-Fi.',
    network_changed: 'Wi-Fi changed outside Fit Viewer. Check the current network and try again.',
    camera_unsaved: 'Save the dashcam network again in MGU Store.',
    no_previous: 'No previous Wi-Fi is available. Use MGU Store to switch.',
    busy: 'Waiting for the current switch to finish.',
    rejected: 'MGU Store could not start the switch.',
    timeout: 'Wi-Fi switch could not be confirmed. Check the current network.',
};

function requestWifi(message, connect = () => net.createConnection(SOCKET)) {
    const socket = connect();
    let done = false, buffer = '', finish;
    const result = new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(), 4000);
        finish = (value) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            socket.destroy();
            if (value && typeof value.code === 'string') resolve(value);
            else reject(new Error('Wi-Fi helper unavailable'));
        };
        socket.on('connect', () => socket.write(JSON.stringify(message) + '\n'));
        socket.on('error', () => finish());
        socket.on('close', () => finish());
        socket.on('data', (chunk) => {
            buffer += chunk.toString('ascii');
            if (buffer.length > 2048) return finish();
            const end = buffer.indexOf('\n');
            if (end === -1) return;
            try { finish(JSON.parse(buffer.slice(0, end))); }
            catch (error) { finish(); }
        });
    });
    return { result, cancel: () => finish() };
}

function pairingFile(directory) {
    const file = path.join(directory, 'fitviewer-wifi.json');
    return {
        read() {
            try {
                if (fs.statSync(file).size > 512) return null;
                const name = JSON.parse(fs.readFileSync(file, 'utf8'));
                return typeof name === 'string' && name.length && Buffer.byteLength(name, 'utf8') <= 32 ? name : null;
            } catch (error) { return null; }
        },
        write(name) {
            const draft = file + '.new';
            fs.writeFileSync(draft, JSON.stringify(name) + '\n', { mode: 0o600 });
            fs.renameSync(draft, file);
        },
    };
}

function startWifiScreen(ctx, camera, send = requestWifi, store = pairingFile(ctx.dataDir)) {
    const { ui } = ctx;
    let timer = null, active = null, view = null;
    let allowed = false, nextPoll = 0, notice = '';
    let paired = store.read();
    const shown = new Map();
    const visible = watchScreen(ctx, SCREEN, sync);

    function set(id, value) {
        if (shown.get(id) === value) return;
        shown.set(id, value);
        if (typeof value === 'boolean') ui.enabled(id, value);
        else ui.text(id, value, 0, 'Text', { literal: true });
    }
    function canConnect() {
        return allowed && view && view.code === 'ok' && !view.blocked && !view.target &&
            view.currentSaved && !!paired && view.current !== paired;
    }
    function canRestore() {
        return allowed && view && view.code === 'ok' && !view.blocked && !view.target && !!view.previous &&
            (!view.current || view.current === view.camera || view.current === view.previous) &&
            (!view.joining || view.joining === view.camera);
    }
    function render() {
        const ready = allowed && view && view.code === 'ok';
        set('WIFI_CURRENT', ready ? 'Current Wi-Fi: ' + (view.current || 'Not connected') : '');
        set('WIFI_CAMERA', ready && paired ? 'Dashcam: ' + paired : '');
        set('WIFI_PREVIOUS', ready && view.previous ? 'Return network: ' + view.previous : '');
        set('WIFI_PAIR', !!(ready && !view.blocked && !view.target && view.currentSaved && view.current !== paired));
        set('WIFI_CONNECT', !!canConnect());
        set('WIFI_RESTORE', !!canRestore());
        let message = '';
        if (allowed) {
            if (notice) message = notice;
            else if (!view) message = 'Checking Wi-Fi…';
            else if (!ready || view.blocked) message = MESSAGES[view.blocked || view.code] || MESSAGES.unavailable;
            else if (view.target) message = 'Switching to ' + view.target + '…';
            else if (view.outcome === 'timeout') message = MESSAGES.timeout;
            else if (!paired) message = 'Join the dashcam in MGU Store, then pair the current Wi-Fi here.';
            else if (!view.current && !view.previous) message = 'Join your usual Wi-Fi in MGU Store first.';
            else if (view.current && view.previous && !canRestore()) message = MESSAGES.network_changed;
            else message = '';
        }
        set('WIFI_STATUS', message);
    }
    function sync() {
        const onScreen = visible();
        if (onScreen && !timer) {
            timer = setInterval(poll, 200);
            timer.unref();
        } else if (!onScreen && timer) {
            clearInterval(timer);
            timer = null;
        }
        if (allowed !== onScreen) {
            allowed = onScreen;
            if (!onScreen) {
                const previous = active;
                active = view = null;
                if (previous && previous.request) previous.request.cancel();
                notice = '';
            }
            nextPoll = 0;
            render();
        }
        return onScreen;
    }
    async function perform(task) {
        if (!sync() || active) return;
        const session = active = {};
        try { await task(session); }
        catch (error) {
            if (active === session && sync()) {
                if (ctx.diagnostics) ctx.diagnostics.record('wifi_error', { errorCode: 'unavailable' });
                view = { code: 'unavailable' };
                notice = '';
                render();
            }
        } finally {
            if (active === session) active = null;
        }
    }
    async function read(session, request) {
        session.request = request;
        const value = await request.result;
        return active === session && sync() ? value : null;
    }
    function poll() {
        if (!sync() || active || Date.now() < nextPoll) return;
        nextPoll = Date.now() + 1500;
        return perform(async (session) => {
            const current = await read(session, send({ op: 'status' }));
            if (!current) return;
            if (current.target || (current.outcome && current.outcome !== (view && view.outcome))) notice = '';
            view = current;
            render();
        });
    }
    async function switchNetwork(op, extra, session) {
        if (!sync()) return;
        const result = await read(session, send(Object.assign({ op }, extra)));
        if (!result) return;
        if (ctx.diagnostics && ['requested', 'uncertain', 'already'].indexOf(result.code) < 0)
            ctx.diagnostics.record('wifi_error', { operation: op, errorCode: result.code });
        notice = result.code === 'requested' || result.code === 'uncertain' ? 'Waiting for Wi-Fi to switch…' :
            result.code === 'already' ? '' : MESSAGES[result.code] || MESSAGES.unavailable;
        nextPoll = 0;
        render();
    }

    ui.onClick('OPEN_WIFI', () => ui.open(SCREEN));
    ui.onClick('WIFI_CONNECT', () => perform((session) => {
        if (canConnect()) return switchNetwork('connect', { camera: paired, current: view.current }, session);
    }));
    ui.onClick('WIFI_RESTORE', () => perform((session) => {
        if (canRestore()) return switchNetwork('restore', {}, session);
    }));
    ui.onClick('WIFI_PAIR', () => perform(async (session) => {
        if (!view || !view.currentSaved || view.blocked || view.target) return;
        const network = view.current;
        notice = 'Checking for the dashcam on this network…';
        render();
        let identity;
        try { identity = await read(session, camera.probeIdentity()); }
        catch (error) { /* no camera verified */ }
        if (active !== session || !sync()) return;
        if (!identity || (!identity.model && !identity.firmware)) {
            notice = 'Join the dashcam Wi-Fi in MGU Store, then try pairing again.';
            render();
            return;
        }
        const current = await read(session, send({ op: 'status' }));
        if (!current) return;
        view = current;
        if (view.current !== network || !view.currentSaved || view.target || view.blocked) {
            notice = MESSAGES.network_changed;
        } else {
            store.write(network);
            paired = network;
            notice = 'Dashcam paired. Use MGU Store to return to your usual Wi-Fi this first time.';
        }
        render();
    }));
}

module.exports = { startWifiScreen, requestWifi };
