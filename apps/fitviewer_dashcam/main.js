'use strict';

const mgu = require('./kit/mgu');
const { createCamera } = require('./camera');
const { start } = require('./connection-screen');
const { startVehicleSignals } = require('./vehicle-signals');
const { startLocalSample } = require('./local-sample');

mgu.run({ start(ctx) {
    start(ctx, createCamera(ctx.spec.config));
    startVehicleSignals(ctx);
    startLocalSample(ctx);
} });
