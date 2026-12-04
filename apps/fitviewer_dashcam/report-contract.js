// Step 1 shared client/server contract. No network or Node-only dependencies.
'use strict';
const policy = require('./diagnostic-schema');
const SCHEMA = 1, MAX_BYTES = 16 * 1024, MAX_CONTEXT = 5;
const REPOSITORY = 'jmwhelan/Fitviewer';
function fail(code) { const error = new Error(code); error.code = code; throw error; }
function object(value) { return value && typeof value === 'object' && !Array.isArray(value); }
function version(value, unknown) { return policy.isVersion(value) || (unknown && value === 'unknown'); }
function bytes(text) {
    if (typeof text !== 'string') fail('invalid_json');
    try { return encodeURIComponent(text).replace(/%[A-F0-9]{2}/g, '_').length; }
    catch (error) { fail('invalid_encoding'); }
}
function event(value, strict) {
    if (!object(value) || Object.keys(value).length > 64) fail('invalid_event');
    const row = policy.clean(value);
    if (!row || !policy.isId(row.id)) fail('invalid_event_id');
    if (!row.appVersion && !strict) row.appVersion = 'unknown';
    if (!version(row.appVersion, true)) fail('invalid_version');
    let time;
    try { time = new Date(row.time).toISOString(); } catch (error) { fail('invalid_time'); }
    if (time !== row.time) fail('invalid_time');
    if (strict && (Object.keys(value).length !== Object.keys(row).length ||
        Object.keys(value).some((key) => !Object.prototype.hasOwnProperty.call(row, key) || value[key] !== row[key]))) fail('invalid_event');
    return row;
}
function normalize(value) {
    const keys = ['schemaVersion', 'reportId', 'appVersion', 'helperVersion', 'event', 'context'];
    if (!object(value) || Object.keys(value).length !== keys.length || keys.some((key) => !Object.prototype.hasOwnProperty.call(value, key))) fail('invalid_report');
    if (value.schemaVersion !== SCHEMA) fail('unsupported_schema');
    if (!policy.isId(value.reportId)) fail('invalid_report_id');
    if (!version(value.appVersion, false) || !version(value.helperVersion, true)) fail('invalid_version');
    if (!Array.isArray(value.context) || value.context.length > MAX_CONTEXT) fail('invalid_context');
    const selected = event(value.event, true);
    if (selected.level !== 'error') fail('not_an_error');
    const context = value.context.map((row) => event(row, true));
    const seen = new Set([selected.id]);
    context.forEach((row) => { if (seen.has(row.id)) fail('duplicate_event_id'); seen.add(row.id); });
    const report = { schemaVersion: SCHEMA, reportId: value.reportId, appVersion: value.appVersion,
        helperVersion: value.helperVersion, event: selected, context };
    if (bytes(JSON.stringify(report)) > MAX_BYTES) fail('too_large');
    return report;
}
function parse(text) {
    if (typeof text !== 'string' || text.length > MAX_BYTES || bytes(text) > MAX_BYTES) fail('too_large');
    let value;
    try { value = JSON.parse(text); } catch (error) { fail('invalid_json'); }
    return normalize(value);
}
function publicEvent(row) {
    const result = {};
    Object.keys(row).forEach((key) => { if (key !== 'id') result[key] = row[key]; });
    return result;
}
function format(value) {
    const report = normalize(value), selected = report.event;
    const title = '[Fit Viewer ' + report.appVersion + '] ' + selected.code.replace(/_/g, ' ') + (selected.mode ? ' [' + selected.mode + ']' : '');
    const body = ['## Fit Viewer error report', '',
        'Reporting app: ' + report.appVersion, 'Original event app: ' + selected.appVersion,
        'Verified helper version: ' + report.helperVersion, '',
        'Head-unit timestamps may be inaccurate; context is in recorded append order.', '',
        '### Selected error', '```json', JSON.stringify(publicEvent(selected), null, 2), '```', '',
        '### Preceding context (up to five events)', '```json', JSON.stringify(report.context.map(publicEvent), null, 2), '```', '',
        '<!-- fitviewer-report:v1:' + report.reportId + ' -->'].join('\n');
    if (bytes(body) > MAX_BYTES) fail('too_large');
    return { title, body };
}
function freeze(value) {
    if (value && typeof value === 'object') { Object.keys(value).forEach((key) => freeze(value[key])); Object.freeze(value); }
    return value;
}
module.exports = { SCHEMA, MAX_BYTES, MAX_CONTEXT, REPOSITORY, event, normalize, parse, format, freeze, bytes, fail };
