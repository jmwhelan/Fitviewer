'use strict';

const net = require('net');
const { cameraError } = require('./camera-xml');

const HEAD_LIMIT = 4096;
const SDP_LIMIT = 16 * 1024;

function videoFormat(sdp) {
    let payloads = null;
    const formats = new Set();
    for (const line of sdp.split(/\r?\n/)) {
        if (line.startsWith('m=')) {
            const media = /^m=video \d+ RTP\/AVP(?:\/TCP)? (\d+(?: \d+)*)$/.exec(line);
            payloads = media ? new Set(media[1].split(' ')) : null;
        } else if (payloads) {
            const map = /^a=rtpmap:(\d+) (H264|H265|HEVC)\/90000$/i.exec(line);
            if (map && payloads.has(map[1])) formats.add(map[2].toUpperCase() === 'H264' ? 'H.264' : 'H.265 (HEVC)');
        }
    }
    return formats.size ? Array.from(formats).join(' / ') : null;
}

function describe(endpoint, timeoutMs) {
    const socket = net.createConnection({ host: endpoint.host, port: endpoint.port });
    let done = false;
    let buffer = Buffer.alloc(0);
    let length = null;
    let finish;
    const result = new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish('timeout'), timeoutMs);
        finish = (code, format) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            socket.destroy();
            if (code) reject(cameraError(code));
            else resolve(format);
        };
        socket.on('error', () => finish('network'));
        socket.on('close', () => finish('rtsp'));
        socket.on('connect', () => socket.write(
            'DESCRIBE ' + endpoint.uri + ' RTSP/1.0\r\nCSeq: 1\r\nAccept: application/sdp\r\n\r\n'));
        socket.on('data', (chunk) => {
            if (done) return;
            if (buffer.length + chunk.length > HEAD_LIMIT + 4 + SDP_LIMIT) return finish('size');
            buffer = Buffer.concat([buffer, chunk]);
            if (length === null) {
                const separator = buffer.indexOf('\r\n\r\n');
                if (separator < 0) {
                    if (buffer.length > HEAD_LIMIT + 3) finish('size');
                    return;
                }
                if (separator > HEAD_LIMIT) return finish('size');
                const lines = buffer.slice(0, separator).toString('latin1').split('\r\n');
                if (!/^RTSP\/1\.0 200(?: |$)/.test(lines.shift())) return finish('rtsp');
                const headers = new Map();
                for (const line of lines) {
                    const header = /^([\w-]+):[ \t]*(.*)$/.exec(line);
                    if (!header) return finish('rtsp');
                    const key = header[1].toLowerCase();
                    if (headers.has(key)) return finish('rtsp');
                    headers.set(key, header[2].trim());
                }
                const declared = headers.get('content-length') || '';
                if (headers.get('cseq') !== '1' || !/^application\/sdp(?:\s*;|$)/i.test(headers.get('content-type') || '') ||
                    !/^\d+$/.test(declared)) return finish('rtsp');
                length = Number(declared);
                if (length > SDP_LIMIT) return finish('size');
                buffer = buffer.slice(separator + 4);
            }
            if (buffer.length >= length) finish(null, videoFormat(buffer.slice(0, length).toString('latin1')));
        });
    });
    return { result, cancel: () => finish('cancelled') };
}

module.exports = { describe };
