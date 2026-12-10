"use strict";
// Native media.c's fixed diagnostic exits; no raw camera/OS strings.
const GUARDS = {
    40: ['timestamp_range', 'Recording timestamp is outside the supported numeric range.'],
    41: ['duration_limit', 'Recording timestamp exceeded the 610-second limit.'],
    42: ['timestamp_backwards', 'Recording timestamp moved before the supported start range.'],
    43: ['empty_packet', 'Camera returned an empty video packet.'],
    44: ['packet_limit', 'A video packet exceeds the 4 MiB limit.'],
    45: ['frame_count_limit', 'Recording reached the 36,000-frame limit.'],
    46: ['output_limit', 'Prepared video reached the 2 GiB session limit.'],
    47: ['input_limit', 'Camera reads reached the 2 GiB session limit.'],
    48: ['disk_full', 'Temporary video storage has no space left.'],
    49: ['disk_quota', 'Temporary video storage reached its disk quota.'],
    50: ['write_failed', 'Writing the local video or index failed.'],
    52: ['free_space_check', 'Playback cannot start: temporary storage has less than 384 MiB free.'],
    51: ['cache_failed', 'Video cache feedback or consumed-data reclamation failed.'],
};
function mediaGuard(row) {
    if (row && row.stage === 'configuration' && row.detail === 'size_or_space' && row.workerExit === 52) return GUARDS[52];
    if (!row || row.workerExit === 52 || !Number.isInteger(row.workerExit) || row.stage !== 'prepare' || ['size_or_space','invalid_length','local_io'].indexOf(row.detail) < 0) return null;
    return GUARDS[row.workerExit] || null;
}
module.exports = { mediaGuard, GUARDS };
