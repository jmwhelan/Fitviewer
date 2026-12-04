// Run explicitly on host or owner-approved MGU. Synthetic data only, never issues.
'use strict';
const path = require('path');
const app = path.resolve(process.env.FITVIEWER_APP_DIR || path.join(__dirname, '../apps/fitviewer_dashcam'));
const { probe } = require(path.join(app, 'report-connectivity'));
let pending;
try {
    pending = probe(process.argv[2]);
    pending.result.then((value) => console.log(JSON.stringify(value)), (error) => {
        console.error(JSON.stringify({ ok: false, code: error.code || 'probe_failed' })); process.exitCode = 1;
    });
    process.on('SIGINT', () => pending.cancel());
} catch (error) { console.error(JSON.stringify({ ok: false, code: 'invalid_configuration' })); process.exitCode = 1; }
