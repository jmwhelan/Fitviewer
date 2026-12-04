'use strict';

const mgu = require('./kit/mgu');
const { cameraSettings, startCameraSettings } = require('./camera-settings');
const { createSidebar } = require('./sidebar');
const { diagnostics, startLogSettings } = require('./diagnostics');
const { startReporting } = require('./reporting-screen');
const { spell } = require('./speller');
const { start } = require('./connection-screen');
const { startVehicleSignals } = require('./vehicle-signals');
const { startLocalSample } = require('./local-sample');
const { startCameraChecks } = require('./camera-checks');
const { startRecordings } = require('./recordings');
const { startWifiScreen } = require('./wifi-screen');

mgu.run({ start(ctx) {
    const log = diagnostics(ctx.dataDir, ctx.spec.version);
    ctx = Object.assign({}, ctx, { diagnostics: log });
    log.ready.then(() => log.record('app_started'));
    const settings = cameraSettings(ctx.dataDir);
    const camera = log.camera(settings.camera);
    const sidebar = createSidebar(ctx);
    start(Object.assign({}, ctx, { connectionScreen: 'CAMERA_INFO' }), camera);
    startVehicleSignals(ctx);
    const playback = startLocalSample(sidebar.ctx, camera);
    startRecordings(sidebar.ctx, camera, playback);
    startCameraChecks(ctx, camera);
    startWifiScreen(ctx, camera);
    startCameraSettings(sidebar.ctx, settings, spell);
    sidebar.attach(playback, settings);
    const reporting = startReporting(ctx, log);
    startLogSettings(ctx, log, undefined, reporting);
} });
