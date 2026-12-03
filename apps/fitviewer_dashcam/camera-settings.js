'use strict';
const fs = require('fs');
const path = require('path');
const net = require('net');
const { createCamera } = require('./camera');

const DEFAULTS = { apiUrl: 'http://192.168.1.254/', recordingsUrl: '', streamUrl: '', fallbackUrl: '' };
function address(value, protocol) {
    const match = new RegExp('^' + protocol + '://([0-9.]+)(?::([1-9][0-9]{0,4}))?(/[A-Za-z0-9._~/-]*)$').exec(value);
    if (!match || net.isIP(match[1]) !== 4 || Number(match[2] || 1) > 65535 || value.length > 280 ||
        match[3].split('/').slice(1).some((p, i, all) => p === '.' || p === '..' || (!p && i < all.length - 1))) {
        throw new Error('Use a full ' + protocol + ' URL with an IPv4 camera address and no login, query or fragment.');
    }
    return { host: match[1], port: Number(match[2] || (protocol === 'http' ? 80 : 554)), path: match[3], uri: value };
}
function validate(raw) {
    const result = {};
    Object.keys(DEFAULTS).forEach((key) => {
        const value = raw[key] === undefined ? DEFAULTS[key] : raw[key];
        if (typeof value !== 'string') throw new Error('Invalid camera address.');
        result[key] = value.trim();
    });
    const api = address(result.apiUrl, 'http');
    for (const key of ['recordingsUrl', 'streamUrl', 'fallbackUrl']) {
        if (!result[key]) continue;
        const parsed = address(result[key], key === 'recordingsUrl' ? 'http' : 'rtsp');
        if (parsed.host !== api.host) throw new Error('All addresses must use the same camera IP as the HTTP API.');
        if (key !== 'recordingsUrl' && parsed.path.endsWith('/')) throw new Error('Include the RTSP stream path.');
    }
    if (result.recordingsUrl && !result.recordingsUrl.endsWith('/')) throw new Error('The recording base address must end with /.');
    return result;
}
function options(config) {
    const api = address(config.apiUrl, 'http');
    return { host: api.host, port: api.port, apiPath: api.path,
        streamEndpoint: config.streamUrl ? address(config.streamUrl, 'rtsp') : null,
        fallbackEndpoint: address(config.fallbackUrl || 'rtsp://' + api.host + '/xxx.mov', 'rtsp') };
}
function cameraSettings(directory, makeCamera = createCamera) {
    const file = path.join(directory, 'fitviewer-camera.json');
    let saved = Object.assign({}, DEFAULTS);
    try { if (fs.statSync(file).size <= 2048) saved = validate(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (error) { /* safe defaults */ }
    let client = makeCamera(options(saved));
    const pending = new Set(), listeners = [];
    function save(raw) {
        const next = validate(raw);
        const candidate = makeCamera(options(next));
        const draft = file + '.new';
        fs.writeFileSync(draft, JSON.stringify(next) + '\n', { mode: 0o600 });
        fs.renameSync(draft, file);
        pending.forEach((request) => request.cancel());
        pending.clear();
        saved = next;
        client = candidate;
        listeners.forEach((fn) => fn());
    }
    const camera = { configuration: () => Object.assign({}, saved) };
    ['probeIdentity', 'listRecordings', 'streamDetails', 'probeStreamFormat', 'switchView'].forEach((method) => {
        camera[method] = (...args) => {
            const request = client[method](...args);
            pending.add(request);
            request.result.then(() => pending.delete(request), () => pending.delete(request));
            return request;
        };
    });
    return { camera, get: () => Object.assign({}, saved), save, reset: () => save(DEFAULTS),
        onChange: (fn) => listeners.push(fn) };
}
function startCameraSettings(ctx, settings, spell) {
    let editing = false, closed = false;
    const labels = { apiUrl: 'HTTP API address', recordingsUrl: 'Recording base', streamUrl: 'Live RTSP address', fallbackUrl: 'Fallback RTSP' };
    const ids = { apiUrl: 'API', recordingsUrl: 'RECORDINGS', streamUrl: 'STREAM', fallbackUrl: 'FALLBACK' };
    const status = (text) => ctx.ui.text('URL_STATUS', text, 0, 'Text', { literal: true });
    function refresh() {
        const values = settings.get();
        Object.keys(ids).forEach((key) => ctx.ui.text('VALUE_' + ids[key], values[key] ||
            (key === 'recordingsUrl' ? 'Automatic: HTTP API origin' : key === 'streamUrl' ? 'Automatic discovery' :
                'Automatic: rtsp://' + address(values.apiUrl, 'http').host + '/xxx.mov'), 0, 'Text', { literal: true }));
    }
    Object.keys(ids).forEach((key) => ctx.ui.onClick('EDIT_' + ids[key], async () => {
        if (editing || closed || !ctx.ui.isVisible('CAMERA_URLS') || !ctx.ui.hasFocus('CAMERA_URLS')) return;
        editing = true;
        try {
            const value = await spell(ctx.app, labels[key]);
            if (closed || value === null) return;
            const next = settings.get();
            next[key] = value;
            settings.save(next);
            refresh();
            status('Saved. Reopen the video or refresh recordings to use these addresses.');
        } catch (error) { if (ctx.diagnostics) ctx.diagnostics.record('settings_error', { errorCode: 'io' }); if (!closed) status(error.message || 'Could not save camera address.'); }
        finally { editing = false; }
    }));
    ['SETTINGS_URLS', 'SETTINGS_URLS_MENU'].forEach((id) => ctx.ui.onClick(id, () => { refresh(); ctx.ui.open('CAMERA_URLS'); }));
    ctx.ui.onClick('RESET_URLS', () => {
        if (editing || closed || !ctx.ui.isVisible('CAMERA_URLS') || !ctx.ui.hasFocus('CAMERA_URLS')) return;
        try { settings.reset(); refresh(); status('Default camera addresses restored.'); }
        catch (error) { status('Could not save camera addresses.'); }
    });
    ctx.app.on('shutdown', () => { closed = true; });
}
module.exports = { DEFAULTS, address, validate, options, cameraSettings, startCameraSettings };
