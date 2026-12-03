'use strict';

const sax = require('sax');
const MAX_DEPTH = 16;
const MAX_ELEMENTS = 50000;
const MAX_LEAF = 4096;
const MAX_RECORDS = 5000;
const MEDIA_ROOTS = ['CARDV', 'NOVATEK', 'DCIM'];

function cameraError(code) {
    const err = new Error('FITCAMX ' + code);
    err.code = code;
    return err;
}

function invalid() { throw cameraError('xml'); }

function parseDocument(bytes) {
    const source = bytes.toString('utf8');
    if (!Buffer.from(source, 'utf8').equals(bytes)) invalid();
    const parser = sax.parser(true, { strictEntities: true, position: false });
    const stack = [];
    let root;
    let elements = 0;
    let declaration = false;

    parser.onerror = invalid;
    parser.ondoctype = invalid;
    parser.onsgmldeclaration = invalid;
    parser.onprocessinginstruction = (pi) => {
        if (root || declaration || pi.name !== 'xml') invalid();
        declaration = true;
        const encoding = /\bencoding\s*=\s*(['"])([^'"]+)\1/i.exec(pi.body);
        if (encoding && !/^utf-8$/i.test(encoding[2])) invalid();
    };
    parser.onopentag = (tag) => {
        if (++elements > MAX_ELEMENTS || stack.length >= MAX_DEPTH) invalid();
        const node = { name: tag.name.toUpperCase(), text: '', children: [] };
        if (stack.length) stack[stack.length - 1].children.push(node);
        else {
            if (root) invalid();
            root = node;
        }
        stack.push(node);
    };
    parser.onclosetag = () => stack.pop();
    parser.oncdata = parser.ontext = (text) => {
        if (!stack.length) {
            if (text.trim()) invalid();
            return;
        }
        const node = stack[stack.length - 1];
        if (!text.trim() && node.children.length) return;
        if (node.text.length + text.length > MAX_LEAF || /[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(text)) invalid();
        node.text += text;
    };
    try { parser.write(source).close(); }
    catch (err) { invalid(); }
    if (!root || stack.length) invalid();
    return root;
}

function field(node, name) {
    const matches = node.children.filter((child) => child.name === name);
    if (matches.length > 1 || (matches.length && matches[0].children.length)) invalid();
    return matches.length ? matches[0].text.trim() : null;
}

function number(text, signed) {
    if (!(signed ? /^-?\d+$/ : /^\d+$/).test(text)) invalid();
    const value = Number(text);
    if (!Number.isSafeInteger(value)) invalid();
    return value;
}

function checkReply(node, command) {
    const cmd = field(node, 'CMD');
    const status = field(node, 'STATUS');
    if (cmd !== null && number(cmd) !== command) invalid();
    if (status !== null && number(status, true) !== 0) throw cameraError('camera');
    return cmd !== null && status !== null;
}

function label(node, names) {
    for (const name of names) {
        const value = field(node, name);
        if (value && value.length <= 80 && !/[\x00-\x1F\x7F-\x9F\u202A-\u202E\u2066-\u2069]/.test(value)) return value;
    }
    return null;
}

function parseViewAck(bytes) {
    const root = parseDocument(bytes);
    if (root.name !== 'FUNCTION' || !checkReply(root, 3028)) invalid();
    return true;
}

function parseRecordingActive(bytes) {
    const root = parseDocument(bytes);
    if (root.name !== 'FUNCTION') invalid();
    const matches = [];
    root.children.forEach((node, i) => {
        if (node.name !== 'CMD' || node.text.trim() !== '2016') return;
        const status = root.children[i + 1];
        if (node.children.length || !status || status.name !== 'STATUS' || status.children.length) invalid();
        matches.push(status.text.trim());
    });
    if (matches.length !== 1 || matches[0] !== '1') throw cameraError('recordingUnconfirmed');
    return true;
}

function parseIdentity(bytes, command = 3504) {
    const root = parseDocument(bytes);
    if (root.name !== 'FUNCTION') invalid();
    const acknowledged = checkReply(root, command);
    const model = label(root, ['MODEL', 'PRODUCT', 'CHIPSET']) ||
        (command === 3012 ? label(root, ['STRING']) : null);
    const firmware = label(root, ['FIRMWARE', 'FIRMWAREVERSION', 'FWVERSION', 'VERSION']);
    if (!acknowledged && !model && !firmware) invalid();
    return { model, firmware };
}

function parseStreamEndpoint(bytes, host) {
    const root = parseDocument(bytes);
    if (root.name !== 'FUNCTION') invalid();
    checkReply(root, 2019);
    const fields = ['MOVIELIVEVIEWLINK', 'LIVEVIEWLINK', 'STREAMURL', 'URL', 'STRING', 'VALUE'];
    const value = fields.map((name) => field(root, name)).find((item) => item);
    if (!value) throw cameraError('noEndpoint');
    const match = /^rtsp:\/\/([0-9.]+)(?::([1-9][0-9]{0,4}))?(\/[A-Za-z0-9._~/-]+)$/.exec(value);
    if (!match || match[1] !== host || Number(match[2]) > 65535 || match[3].length > 240 ||
        match[3].slice(1).split('/').some((segment) => !segment || segment === '.' || segment === '..')) {
        throw cameraError('endpoint');
    }
    return { host, port: Number(match[2] || 554), uri: value };
}

function recordingPath(raw) {
    if (typeof raw !== 'string' || !/^[a-z]:[\\/]/i.test(raw) || raw.length > 1024) throw cameraError('path');
    const parts = raw.slice(3).split(/[\\/]/);
    if (parts.length < 3 || MEDIA_ROOTS.indexOf(parts[0].toUpperCase()) === -1 ||
        parts.some((s) => !s || s !== s.trim() || s.endsWith('.') ||
            /[<>:"|?*%#\x00-\x1F\x7F-\x9F\u202A-\u202E\u2066-\u2069]/.test(s))) throw cameraError('path');
    return '/' + parts.map(encodeURIComponent).join('/');
}

function parseRecordings(bytes) {
    const root = parseDocument(bytes);
    if (['LIST', 'ALLFILE', 'FUNCTION'].indexOf(root.name) === -1) invalid();
    checkReply(root, 3015);
    const wrappers = ['LIST', 'ALLFILE'];
    const metadata = ['CMD', 'STATUS'];
    const records = [];
    let recognized = root.name !== 'FUNCTION';
    function walk(node) {
        if (node.text.trim()) invalid();
        for (const child of node.children) {
            if (wrappers.indexOf(child.name) !== -1) {
                recognized = true;
                walk(child);
            } else if (child.name === 'FILE') {
                if (records.length >= MAX_RECORDS) invalid();
                const path = recordingPath(field(child, 'FPATH'));
                const size = field(child, 'SIZE');
                const time = field(child, 'TIME');
                const attr = field(child, 'ATTR');
                records.push({
                    path,
                    size: size === null ? null : number(size),
                    time: time && time.length <= 64 ? time : null,
                    attributes: attr === null ? null : number(attr),
                });
                recognized = true;
            } else if (metadata.indexOf(child.name) === -1) invalid();
        }
    }
    walk(root);
    if (!recognized) invalid();
    return records;
}

module.exports = { parseViewAck, parseRecordingActive, cameraError, parseIdentity, parseRecordings, parseStreamEndpoint };
