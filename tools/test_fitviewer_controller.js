'use strict';
const assert = require('assert');
const path = require('path');
const EventEmitter = require('events');
const source = path.resolve(process.argv[2] || 'apps/fitviewer_dashcam');
const { startController } = require(path.join(source, 'controller'));
const { playbackLayout } = require(path.join(source, 'playback-layout'));
const flush = () => new Promise(setImmediate);

async function test() {
    let visible = true, own = true, focused = null, onFocus, watched = [], stopped = 0;
    const application = new EventEmitter(), ui = new EventEmitter();
    const gpu = { onScreen: true, info: { controller: false } };
    const ran = [];
    const targets = [
        { key: 'play', x: 900, y: 0, w: 64, h: 64, run: () => ran.push('play') },
        { key: 'nav:live', x: 0, y: 0, w: 200, h: 64, run: () => ran.push('live') },
        { key: 'nav:recordings', x: 0, y: 100, w: 200, h: 64, run: () => ran.push('recordings') },
    ];
    const ctx = { app: application, display: { own: () => own, gpu },
        ui: { onVisible: (fn) => ui.on('visible', fn), onFocus: (fn) => ui.on('focus', fn), onTop: (fn) => ui.on('top', fn) },
        focus: (key) => { focused = key; if (onFocus) onFocus(key); }, onPageFocus: (fn) => { onFocus = fn; },
        signals: { watch: (name, instance, handlers, log, options) => {
            assert.strictEqual(name, 'de.bmw.infotainment.controlelements.FrontCCU');
            assert.strictEqual(instance, '1');
            watched.push({ handlers, options });
            return Promise.resolve({ shutdown() { stopped++; } });
        } } };
    const controller = startController(ctx, () => visible);
    const canvas = { targets: targets.slice() };
    controller.present(canvas); await flush();
    assert.deepStrictEqual(canvas.targets.map((t) => t.key), ['nav:live', 'nav:recordings', 'play']);
    let receive = watched[0].handlers.statusRotaryEncoderState;
    function event(knob, push = 0, seq = 0, tilt = 0) { receive({ frontRotaryEncoderOperation: knob, frontRotaryEncoderPushButton: push,
        frontSequenceNumberOperatingElement: seq, frontRotaryEncoderDeflection: tilt }); }
    event(100, 1, 1); assert.deepStrictEqual(ran, []);
    event(100, 0); event(101); assert.strictEqual(focused, 'nav:live');
    event(102); assert.strictEqual(focused, 'nav:recordings');
    event(102, 1, 2); event(102, 1, 2); event(102, 15, 99); assert.deepStrictEqual(ran, ['recordings']);
    event(102, 1, 3); assert.deepStrictEqual(ran, ['recordings', 'recordings']);
    event(102, 0); event(103); assert.strictEqual(focused, 'play');
    event(500); assert.strictEqual(focused, 'play'); // Counter reset must not jump.
    event(65535, 15); assert.strictEqual(focused, 'play');
    watched[0].options.onAvailability(false); event(501, 1, 4); assert.strictEqual(ran.length, 2);
    watched[0].options.onAvailability(true); event(1); event(2); event(2, 'DREHGEBER_KURZ_GEDRUECKT', 5);
    assert.strictEqual(ran[ran.length - 1], 'play');
    controller.reset(); event(65534); event(0); assert.strictEqual(focused, 'nav:live');
    event(1); assert.strictEqual(focused, 'nav:recordings');
    controller.reset(); event(20); event(21); assert.strictEqual(focused, 'nav:live');
    event(21, 0, 5, 'OST_KURZ_GEDRUECKT'); assert.strictEqual(focused, 'play');
    gpu.info.controller = true;
    controller.present(canvas); assert.strictEqual(stopped, 1);
    event(22, 1, 6); assert.strictEqual(ran.length, 3); // Renderer gate owns it now.
    gpu.info.controller = false;
    controller.present(canvas); await flush(); assert.strictEqual(watched.length, 2);
    event(23, 1, 7); assert.strictEqual(ran.length, 3); // Late callbacks from old subscription ignored.
    receive = watched[1].handlers.statusRotaryEncoderState;
    event(10); event(11);
    application.emit('changeVisibility', { visible: false });
    controller.present(canvas); await flush(); assert.strictEqual(watched.length, 2); assert.strictEqual(stopped, 2);
    event(12, 1, 8); assert.strictEqual(ran.length, 3);
    application.emit('changeVisibility', { visible: true }); await flush(); assert.strictEqual(watched.length, 3);
    visible = false; ui.emit('focus', 'MAIN', false); assert.strictEqual(stopped, 3);
    visible = true; ui.emit('focus', 'MAIN', true); await flush();
    own = false; controller.present(canvas); assert.strictEqual(stopped, 4);
    own = true; controller.present(canvas); await flush();
    application.emit('shutdown'); assert.strictEqual(stopped, 5);
    controller.present(canvas); await flush(); assert.strictEqual(watched.length, 5);
    assert.strictEqual(playbackLayout(0).video.h, 412);
    assert.strictEqual(playbackLayout(100).video.h, 512);
    const layout = playbackLayout(100);
    assert(layout.controls.x > 304);
    assert(layout.controls.x + layout.controls.size < layout.video.x);
    assert.strictEqual(layout.controls.y, layout.video.y + layout.video.h / 2);
    assert(layout.status.y > layout.video.y + layout.video.h);
    console.log('Rotary fallback navigation, press de-duplication, routing/visibility cleanup and tall video layout passed on ' + process.version);
}
test().catch((error) => { console.error(error); process.exitCode = 1; });
