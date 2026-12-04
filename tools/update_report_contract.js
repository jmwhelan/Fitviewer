// Regenerate public contract docs/fixtures from the shared runtime allowlist.
'use strict';
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const policy = require(path.join(root, 'apps/fitviewer_dashcam/diagnostic-schema'));
const contract = require(path.join(root, 'apps/fitviewer_dashcam/report-contract'));
const folder = path.join(root, 'docs/reporting'); fs.mkdirSync(folder, { recursive: true });
fs.mkdirSync(path.join(folder, 'fixtures'), { recursive: true });
const semver = { type: 'string', pattern: '^(?:0|[1-9][0-9]{0,2})\\.(?:0|[1-9][0-9]{0,2})\\.(?:0|[1-9][0-9]{0,2})$' };
const properties = { id: { type: 'string', pattern: '^[a-f0-9]{32}$' }, appVersion: { anyOf: [semver, { const: 'unknown' }] },
    time: { type: 'string', format: 'date-time', pattern: '^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\.\\d{3}Z$' },
    elapsedMs: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, code: { enum: policy.CODES }, level: { enum: ['info', 'error'] } };
Object.keys(policy.ALLOWED).forEach((key) => { properties[key] = { enum: policy.ALLOWED[key] }; });
properties.httpStatus = { type: 'integer', minimum: 100, maximum: 599 };
policy.NUMERIC.forEach(([key, max]) => { properties[key] = { type: 'integer', minimum: 0, maximum: max }; });
const schema = { $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'https://raw.githubusercontent.com/jmwhelan/Fitviewer/main/docs/reporting/report-v1.schema.json',
    title: 'Fit Viewer public issue report, schema 1', type: 'object', additionalProperties: false,
    $comment: 'Also enforce 16 KiB UTF-8 limits on the request and rendered body, actual calendar validity and unique event IDs. Runtime report-contract.js is normative.',
    required: ['schemaVersion', 'reportId', 'appVersion', 'helperVersion', 'event', 'context'], properties: {
        schemaVersion: { const: 1 }, reportId: { type: 'string', pattern: '^[a-f0-9]{32}$' }, appVersion: semver,
        helperVersion: { anyOf: [semver, { const: 'unknown' }] },
        event: { allOf: [{ $ref: '#/$defs/event' }, { properties: { level: { const: 'error' } } }] },
        context: { type: 'array', maxItems: 5, items: { $ref: '#/$defs/event' } } },
    $defs: { event: { type: 'object', additionalProperties: false, required: ['id', 'appVersion', 'time', 'elapsedMs', 'code', 'level'], properties,
        oneOf: [{ properties: { code: { enum: policy.INFO }, level: { const: 'info' } } },
            { properties: { code: { enum: policy.CODES.filter((code) => policy.INFO.indexOf(code) < 0) }, level: { const: 'error' } } }] } } };
const raw = { schemaVersion: 1, reportId: 'a'.repeat(32), appVersion: '0.4.11', helperVersion: 'unknown',
    event: { id: '3'.repeat(32), appVersion: '0.4.10', time: '2026-12-04T12:00:03.000Z', elapsedMs: 3000, code: 'unsupported', level: 'error',
        mode: 'recording', stage: 'prepare', detail: 'unsupported_video', codec: 'h264', width: 2560, height: 1440 },
    context: [{ id: '1'.repeat(32), appVersion: '0.4.10', time: '2026-12-04T12:00:01.000Z', elapsedMs: 1000, code: 'playback_start', level: 'info', mode: 'recording' },
        { id: '2'.repeat(32), appVersion: '0.4.10', time: '2026-12-04T12:00:02.000Z', elapsedMs: 2000, code: 'helper_connected', level: 'info', mode: 'recording' }] };
const sample = contract.normalize(raw), issue = contract.format(sample);
fs.writeFileSync(path.join(folder, 'report-v1.schema.json'), JSON.stringify(schema, null, 2) + '\n');
fs.writeFileSync(path.join(folder, 'fixtures/report-v1.json'), JSON.stringify(sample, null, 2) + '\n');
fs.writeFileSync(path.join(folder, 'fixtures/issue-v1.md'), '# ' + issue.title + '\n\n' + issue.body + '\n');
console.log('Generated schema and synthetic canonical preview fixtures');
