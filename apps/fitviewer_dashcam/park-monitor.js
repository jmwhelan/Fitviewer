'use strict';

const MAX_AGE_MS = 2500;
const MIN_INTERVAL_MS = 250;
const GROUPS = [
    ['de.bmw.infrastructure.VehicleInformation', 'DataPowerTrain2', 'statusGearSelectionDrive', 'P'],
    ['de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', 'speedVehicleCentreOfGravity', 0, 1000],
];

function monotonicMs() {
    const [seconds, nanoseconds] = process.hrtime();
    return seconds * 1000 + Math.floor(nanoseconds / 1e6);
}

function watchPark(signals, changed, now = monotonicMs) {
    let stopped = false;
    const feeds = GROUPS.map(() => ({ available: false, first: null, last: null, sub: null }));
    GROUPS.forEach(([iface, field, member, expected, pollMs], i) => {
        const feed = feeds[i];
        const clear = () => { feed.first = feed.last = null; };
        const availability = (available) => {
            if (stopped || available === feed.available) return;
            feed.available = available;
            clear();
            changed();
        };
        Promise.resolve().then(() => {
            if (stopped) return null;
            return signals.watch(iface, '1', {
                [field](data) {
                    if (stopped || !feed.available) return;
                    const at = now();
                    if (!data || data[member] !== expected) clear();
                    else {
                        if (feed.last === null || at - feed.last > MAX_AGE_MS || at < feed.last) clear();
                        if (feed.first === null) feed.first = at;
                        feed.last = at;
                    }
                    changed();
                },
            }, undefined, { pollMs, onAvailability: availability });
        }).then((sub) => {
            if (!sub) return;
            if (stopped) { sub.shutdown(); return; }
            feed.sub = sub;
            if (sub.error || !sub.available) availability(false);
        }).catch(() => availability(false));
    });
    return {
        evidence() {
            if (stopped) return null;
            const at = now();
            if (feeds.some((feed) => !feed.available || feed.last === null || feed.last - feed.first < MIN_INTERVAL_MS ||
                at < feed.last || at - feed.last > MAX_AGE_MS)) return null;
            return { selector: 'P', selectorMs: feeds[0].last, speed: 0, speedMs: feeds[1].last };
        },
        stop() {
            if (stopped) return;
            stopped = true;
            feeds.forEach((feed) => { if (feed.sub) feed.sub.shutdown(); });
        },
    };
}

module.exports = { watchPark, monotonicMs };
