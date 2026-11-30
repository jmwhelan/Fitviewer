'use strict';

const mgu = require('./kit/mgu');
const { createCamera } = require('./camera');
const { start } = require('./connection-screen');
const { startVehicleSignals } = require('./vehicle-signals');
const { startLocalSample } = require('./local-sample');
const { startCameraChecks } = require('./camera-checks');

mgu.run({ start(ctx) {
    const camera = createCamera(ctx.spec.config);
    start(ctx, camera);
    startVehicleSignals(ctx);
    startLocalSample(ctx);
    startCameraChecks(ctx, camera);
} });
