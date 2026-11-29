'use strict';

const mgu = require('./kit/mgu');
const { createCamera } = require('./camera');
const { start } = require('./connection-screen');

mgu.run({ start: (ctx) => start(ctx, createCamera(ctx.spec.config)) });
