'use strict';
const CONTENT_TOP = 72;
function playbackLayout(extra) {
    const height = 520 + Math.max(0, Math.min(600, Number(extra) || 0));
    return { height, video: { x: 408, y: CONTENT_TOP, w: 1160, h: height - CONTENT_TOP - 36 },
        status: { x: 328, y: height - 10 }, controls: { x: 320, y: CONTENT_TOP + (height - CONTENT_TOP - 36) / 2, size: 64, gap: 20 } };
}
module.exports = { playbackLayout, CONTENT_TOP };
