'use strict';
function playbackLayout(extra) {
    const height = 520 + Math.max(0, Math.min(600, Number(extra) || 0));
    return { height, video: { x: 328, y: 0, w: 1160, h: height - 36 },
        status: { x: 328, y: height - 10 }, controls: { x: 1512, y: 20, size: 64, gap: 20 } };
}
module.exports = { playbackLayout };
