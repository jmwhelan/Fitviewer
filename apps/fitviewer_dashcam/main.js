'use strict';

const mgu = require('./kit/mgu');
const { createCamera } = require('./camera');
const { start } = require('./connection-screen');
const { startVehicleSignals } = require('./vehicle-signals');
const { startLocalSample } = require('./local-sample');
const { startCameraChecks } = require('./camera-checks');
const { startRecordings } = require('./recordings');
const { startWifiScreen } = require('./wifi-screen');
const { startPassengerViewing } = require('./passenger-viewing');

mgu.run({ start(ctx) {
    const camera = createCamera(ctx.spec.config);
    start(ctx, camera);
    startVehicleSignals(ctx);
    const passengerViewing = startPassengerViewing(ctx);
    const playback = startLocalSample(ctx, undefined, undefined, camera, passengerViewing);
    startRecordings(ctx, camera, playback, undefined, passengerViewing);
    startCameraChecks(ctx, camera);
    startWifiScreen(ctx, camera);
} });
