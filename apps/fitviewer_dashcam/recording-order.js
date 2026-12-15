"use strict";
function stamp(text, filename) {
    const match = typeof text === 'string' && (filename ?
        /(?:^|[^0-9])(20[0-9]{2})[_-]?([01][0-9])[_-]?([0-3][0-9])[_-]?([0-2][0-9])[_-]?([0-5][0-9])[_-]?([0-5][0-9])(?:[^0-9]|$)/.exec(text) :
        /^(20[0-9]{2})[-/]([01]?[0-9])[-/]([0-3]?[0-9])[ T]([0-2]?[0-9]):([0-5][0-9]):([0-5][0-9])(?:\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})?$/.exec(text));
    if (!match) return null;
    const parts = match.slice(1, 7).map(Number);
    const at = Date.UTC(parts[0], parts[1]-1, parts[2], parts[3], parts[4], parts[5]);
    const d = new Date(at);
    if (d.getUTCFullYear() !== parts[0] || d.getUTCMonth()+1 !== parts[1] || d.getUTCDate() !== parts[2] ||
        d.getUTCHours() !== parts[3] || d.getUTCMinutes() !== parts[4] || d.getUTCSeconds() !== parts[5]) return null;
    if (!filename && match[7] && match[7] !== 'Z') {
        const zone = /^([+-])([0-9]{2}):([0-9]{2})$/.exec(match[7]);
        if (+zone[2] > 23 || +zone[3] > 59) return null;
        return at - (zone[1] === '+' ? 1 : -1) * (+zone[2]*60 + +zone[3])*60000;
    }
    return at;
}
function newestFirst(clips) {
    return clips.map((clip, i) => {
        const fileAt = stamp(clip.path.slice(clip.path.lastIndexOf('/') + 1), true);
        let at = stamp(clip.time, false);
        if (at === null) at = fileAt;
        return {clip, at, fileAt, i};
    }).sort((a,b) => {
        if (a.at === null || b.at === null) return a.at === b.at ? a.i-b.i : a.at === null ? 1 : -1;
        if (a.at !== b.at) return b.at-a.at;
        if (a.fileAt === null || b.fileAt === null)
            return a.fileAt === b.fileAt ? a.i-b.i : a.fileAt === null ? 1 : -1;
        return b.fileAt-a.fileAt || a.i-b.i;
    }).map((entry) => entry.clip);
}
module.exports = { newestFirst, stamp };
