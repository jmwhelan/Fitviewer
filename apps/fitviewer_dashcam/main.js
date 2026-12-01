'use strict';

const mgu = require('./kit/mgu');
const { createCamera } = require('./camera');
const { start } = require('./connection-screen');
const { startVehicleSignals } = require('./vehicle-signals');
const { startLocalSample } = require('./local-sample');
const { startCameraChecks } = require('./camera-checks');
const { startRecordings } = require('./recordings');
const { startWifiScreen } = require('./wifi-screen');

mgu.run({ start(ctx) {
    const camera = createCamera(ctx.spec.config);
    start(ctx, camera);
    startVehicleSignals(ctx);
    const playback = startLocalSample(ctx, undefined, undefined, camera);
    startRecordings(ctx, camera, playback);
    startCameraChecks(ctx, camera);
    startWifiScreen(ctx, camera);
} });
