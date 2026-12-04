// Step 1 capture/preview only. Nothing in this module uploads a report.
'use strict';
const crypto = require('crypto');
const contract = require('./report-contract');
function preview(snapshot, eventId, helperVersion = 'unknown') {
    if (!snapshot || !Array.isArray(snapshot.events)) contract.fail('invalid_snapshot');
    const matches = snapshot.events.filter((row) => row.id === eventId);
    if (matches.length !== 1) contract.fail('event_not_found');
    const index = snapshot.events.indexOf(matches[0]);
    const report = contract.normalize({ schemaVersion: contract.SCHEMA, reportId: crypto.randomBytes(16).toString('hex'),
        appVersion: snapshot.version, helperVersion, event: contract.event(matches[0], false),
        context: snapshot.events.slice(Math.max(0, index - contract.MAX_CONTEXT), index).map((row) => contract.event(row, false)) });
    const json = JSON.stringify(report), issue = contract.format(report);
    return contract.freeze({ report, json, sha256: crypto.createHash('sha256').update(json).digest('hex'),
        title: issue.title, body: issue.body, repository: contract.REPOSITORY,
        notice: 'Sending will create a PUBLIC issue in ' + contract.REPOSITORY + '.' });
}
function capture(log, eventId, helperVersion) {
    // Caller awaits log.ready first. Capture synchronously before any I/O or UI changes.
    const selected = preview(log.snapshot(), eventId, helperVersion);
    return log.flush().then((ok) => { if (!ok) contract.fail('identity_not_durable'); return selected; });
}
module.exports = { preview, capture };
