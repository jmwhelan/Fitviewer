"use strict";
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { newestFirst } = require('./recording-order');
const LIMIT = 2 * 1024 * 1024, COUNT = 5000;
function key(camera) {
    const c = camera.configuration ? camera.configuration() : {};
    return crypto.createHash('sha256').update(JSON.stringify([c.apiUrl || '', c.recordingsUrl || ''])).digest('hex');
}
function clean(clips) {
    if (!Array.isArray(clips) || clips.length > COUNT) throw Error('invalid cache');
    return newestFirst(clips.map((clip) => {
        if (!clip || typeof clip.path !== 'string' || clip.path.length > 3072 ||
            !/^\/(CARDV|NOVATEK|DCIM)\//i.test(clip.path)) throw Error('invalid path');
        const parts = clip.path.slice(1).split('/');
        if (parts.length < 3 || parts.some((part) => {
            let p; try { p = decodeURIComponent(part); } catch (error) { return true; }
            return !p || p !== p.trim() || p === '.' || p === '..' || p.endsWith('.') ||
                /[\\/<>:"|?*%#\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(p);
        }) || !/\.(mp4|mov|ts)$/i.test(clip.path)) throw Error('invalid path');
        if (clip.size !== null && (!Number.isSafeInteger(clip.size) || clip.size < 0)) throw Error('invalid size');
        const time = typeof clip.time === 'string' && /^[\d /:TZ+.-]{1,40}$/.test(clip.time) ? clip.time : null;
        return { path: clip.path, size: clip.size, time };
    }));
}
function recordingCache(directory) {
    const file = directory && path.join(directory, 'fitviewer-recordings.json');
    let value = null, saving = Promise.resolve();
    const ready = !file ? Promise.resolve() : new Promise((resolve) => {
        const load = () => fs.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK, (error, fd) => {
            if (error) return resolve();
            const finish = () => fs.close(fd, () => resolve());
            fs.fstat(fd, (err, info) => {
                if (err || !info.isFile() || info.nlink !== 1 || info.size > LIMIT ||
                    (process.getuid && info.uid !== process.getuid())) return finish();
                const bytes = Buffer.alloc(LIMIT + 1);
                fs.read(fd, bytes, 0, bytes.length, 0, (failure, length) => {
                    try {
                        if (failure || length > LIMIT) return;
                        const data = JSON.parse(bytes.slice(0, length).toString('utf8'));
                        if (data.schema !== 1 || !/^[a-f0-9]{64}$/.test(data.key) ||
                            !Number.isSafeInteger(data.updated) || data.updated < 0 || data.updated > Date.now() + 60000) return;
                        value = { key: data.key, updated: data.updated, clips: clean(data.clips) };
                    } catch (ignored) {} finally { finish(); }
                });
            });
        });
        // Remove only our private staging name after an interrupted save.
        // unlink never follows a symlink to another file.
        fs.unlink(file + '.new', load);
    });
    function persist(data) {
        if (!file) return Promise.resolve();
        const body = JSON.stringify(data);
        if (Buffer.byteLength(body) > LIMIT) return Promise.resolve();
        return new Promise((resolve) => {
            const draft = file + '.new';
            fs.open(draft, 'wx', 0o600, (err, fd) => {
                if (err) return resolve();
                fs.writeFile(fd, body, (error) => fs.close(fd, () => {
                    if (error) return fs.unlink(draft, () => resolve());
                    fs.rename(draft, file, (failure) => {
                        if (failure) fs.unlink(draft, () => resolve()); else resolve();
                    });
                }));
            });
        });
    }
    return { ready, get(k) { return value && value.key === k ? clean(value.clips) : null; },
        put(k, clips) {
            let data;
            try { data = { schema: 1, key: k, updated: Date.now(), clips: clean(clips) }; }
            catch (error) { return Promise.resolve(); }
            if (Buffer.byteLength(JSON.stringify(data)) > LIMIT) return Promise.resolve();
            saving = saving.then(() => ready).then(() => { value = data; return persist(data); });
            return saving;
        } };
}
module.exports = { recordingCache, key, clean, LIMIT };
