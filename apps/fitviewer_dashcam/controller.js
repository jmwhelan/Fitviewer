'use strict';

const IFACE = 'de.bmw.infotainment.controlelements.FrontCCU';
const PUSH = [1, 2, 'DREHGEBER_KURZ_GEDRUECKT', 'DREHGEBER_LANG_GEDRUECKT'];
const RELEASE = [0, 'KEINE_BETAETIGUNG'];
const EAST = [4, 5, 'OST_KURZ_GEDRUECKT', 'OST_LANG_GEDRUECKT'];
const SOUTH = [7, 8, 'SUED_KURZ_GEDRUECKT', 'SUED_LANG_GEDRUECKT'];
const CENTER = [0, 'MITTELSTELLUNG'];

// Public read-only FrontCCU fallback, as used by Store when no renderer controller gate exists.
function startController(ctx, visible) {
    let targets = [], key = null, last = null, active = null, closed = false;
    let provider = true, foreground = true;
    function fallback() {
        const gpu = ctx.display && ctx.display.gpu;
        return !closed && foreground && visible() && ctx.display.own() && gpu && gpu.onScreen === true && gpu.info && !gpu.info.controller;
    }
    function choose(target) {
        key = target ? target.key : null;
        if (ctx.focus) ctx.focus(key);
    }
    function receive(value) {
        if (!active || !provider || !fallback() || !value) return;
        const previous = last;
        const knob = Number.isInteger(value.frontRotaryEncoderOperation) && value.frontRotaryEncoderOperation >= 0 &&
            value.frontRotaryEncoderOperation < 65535 ? value.frontRotaryEncoderOperation : previous ? previous.knob : null;
        const push = PUSH.indexOf(value.frontRotaryEncoderPushButton) >= 0 ? true :
            RELEASE.indexOf(value.frontRotaryEncoderPushButton) >= 0 ? false : !!(previous && previous.push);
        const rawSequence = value.frontSequenceNumberOperatingElement;
        const sequence = Number.isInteger(rawSequence) && rawSequence >= 0 && rawSequence <= 65535 ? rawSequence : undefined;
        const tilt = EAST.indexOf(value.frontRotaryEncoderDeflection) >= 0 ? 'E' :
            SOUTH.indexOf(value.frontRotaryEncoderDeflection) >= 0 ? 'S' :
            CENTER.indexOf(value.frontRotaryEncoderDeflection) >= 0 ? null : previous ? previous.tilt : null;
        last = { knob, push, sequence: PUSH.indexOf(value.frontRotaryEncoderPushButton) >= 0 ? sequence : previous && previous.sequence, tilt };
        if (!previous) return; // Never act on a cached first press or a counter from before entry.
        let at = targets.findIndex((target) => target.key === key);
        let delta = knob !== null && previous.knob !== null ? ((knob - previous.knob + 32768) & 65535) - 32768 : 0;
        if (Math.abs(delta) > 24) delta = 0;
        if (delta && targets.length) {
            at = at < 0 ? 0 : Math.max(0, Math.min(targets.length - 1, at + delta));
            choose(targets[at]);
        }
        // Without the gate, north/west belong to the HMI. Only east/south move our drawn focus.
        if (tilt && tilt !== previous.tilt && targets.length) {
            const from = targets[Math.max(0, at)];
            const x = from.x + from.w / 2, y = from.y + from.h / 2;
            let best = null, distance = Infinity;
            targets.forEach((target) => {
                const dx = target.x + target.w / 2 - x, dy = target.y + target.h / 2 - y;
                if ((tilt === 'E' && dx <= 1) || (tilt === 'S' && dy <= 1)) return;
                const score = tilt === 'E' ? dx + Math.abs(dy) * 3 : dy + Math.abs(dx) * 3;
                if (score < distance) { distance = score; best = target; }
            });
            if (best) choose(best);
        }
        const press = PUSH.indexOf(value.frontRotaryEncoderPushButton) >= 0 && (!previous.push || (sequence !== undefined && sequence !== previous.sequence));
        if (press) {
            const selected = targets.find((target) => target.key === key);
            if (selected && visible() && fallback()) selected.run();
        }
    }
    function stop() {
        const old = active; active = null; last = null;
        if (old && old.sub && old.sub.shutdown) old.sub.shutdown();
    }
    function sync() {
        if (!fallback() || !ctx.signals || !ctx.signals.watch) { stop(); return; }
        if (active) return;
        const session = active = { sub: null };
        provider = true;
        Promise.resolve().then(() => {
            if (active !== session) return null;
            return ctx.signals.watch(IFACE, '1', { statusRotaryEncoderState: (value) => { if (active === session) receive(value); } }, undefined,
                { onAvailability(on) { if (active === session) { provider = on; last = null; } } });
        }).then((sub) => {
            if (!sub) return;
            if (active !== session) { if (sub.shutdown) sub.shutdown(); return; }
            session.sub = sub;
            if (sub.error) {
                provider = false;
                if (ctx.diagnostics) ctx.diagnostics.record('controller_unavailable');
            }
        }).catch(() => { if (active === session) { provider = false; last = null; } });
    }
    if (ctx.onPageFocus) ctx.onPageFocus((focused) => { key = focused; });
    ctx.ui.onVisible((name, on) => { if (name === 'MAIN' && on) foreground = true; sync(); }); ctx.ui.onFocus(sync);
    if (ctx.ui.onTop) ctx.ui.onTop(sync);
    ctx.app.on('changeVisibility', (event) => {
        if (event && typeof event.visible === 'boolean') foreground = event.visible;
        sync();
    });
    ctx.app.on('entryPointExecute', () => { foreground = true; last = null; sync(); });
    ctx.app.on('shutdown', () => { closed = true; stop(); });
    return {
        present(canvas) {
            // Match the visual reading order, including the renderer-gated controller path.
            canvas.targets = canvas.targets.filter((target) => target.key.indexOf('nav:') === 0)
                .concat(canvas.targets.filter((target) => target.key.indexOf('nav:') !== 0));
            targets = canvas.targets;
            if (key && !targets.some((target) => target.key === key)) choose(null);
            sync();
        },
        reset() { last = null; choose(null); },
    };
}
module.exports = { startController };
