'use strict';
// Shared allowlist: no filesystem, transport, credentials or platform dependencies.
const LIMIT = 128 * 1024, COUNT = 200;
const CODES = ('controller_unavailable app_started app_shutdown playback_start helper_connected video_ready playback_paused playback_resumed ' +
    'playback_ended playback_stopped lease_expired decoder_failed unsupported recording_unconfirmed too_large cache_unavailable ' +
    'media_failed renderer_lost visibility_lost startup_timeout ipc_stalled invalid_reply helper_error helper_disconnected ' +
    'camera_error wifi_error settings_error export_started export_done export_error logging_enabled logging_disabled logs_cleared').split(' ');
const INFO = ('app_started app_shutdown playback_start helper_connected video_ready playback_paused playback_resumed ' +
    'playback_ended playback_stopped visibility_lost export_started export_done logging_enabled logging_disabled logs_cleared').split(' ');
const ALLOWED = {
    mode: ['sample', 'recording', 'live'],
    stage: ['configuration', 'download', 'prepare', 'worker'],
    detail: 'connecting headers_received checking_space opening_file receiving worker_exception worker_exit started downloaded invalid_path http_status response_encoding non_video_response invalid_length empty_response incomplete_download download_timeout http_protocol download_network local_io invalid_configuration size_or_space playback_stalled initialization container_open stream_info no_video unsupported_video bitstream_filter packet_read'.split(' '),
    step: ['started', 'connecting', 'headers_received', 'checking_space', 'opening_file', 'receiving'],
    codec: ['h264', 'hevc', 'other', 'unknown'],
    exception: ['AttributeError', 'TypeError', 'MemoryError', 'RuntimeError', 'NotImplementedError', 'ImportError', 'OtherError'],
    reason: ['protocol_sequence', 'heartbeat_timeout', 'session_limit'],
    operation: ['identity', 'recordings', 'stream', 'format', 'view', 'export', 'status', 'connect', 'restore', 'pair'],
    errorCode: ['timeout', 'network', 'camera', 'xml', 'path', 'size', 'http', 'endpoint', 'rtsp', 'cancelled', 'recordingUnconfirmed', 'view', 'unknown',
        'io', 'projection', 'unavailable', 'network_changed', 'camera_unsaved', 'no_previous', 'busy', 'rejected', 'invalid', 'protocol_sequence'],
    errno: ['EACCES', 'EPERM', 'EHOSTUNREACH', 'ENETUNREACH', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOENT'],
};
const ID = /^[a-f0-9]{32}$/;
const VERSION = /^(?:0|[1-9][0-9]{0,2})\.(?:0|[1-9][0-9]{0,2})\.(?:0|[1-9][0-9]{0,2})$/;
const NUMERIC = [['decodedFrames', 36000], ['shownFrames', 36000], ['positionMs', 2147483647], ['presentedMs', 610000], ['bufferedBytes', 2 * 1024 * 1024 * 1024], ['releasedBytes', 2 * 1024 * 1024 * 1024], ['bytes', 256 * 1024 * 1024], ['totalBytes', 256 * 1024 * 1024], ['workerExit', 255], ['workerSignal', 64], ['width', 16384], ['height', 16384]];
const isId = (value) => typeof value === 'string' && ID.test(value);
const isVersion = (value) => typeof value === 'string' && VERSION.test(value);
function clean(event) {
    if (!event || CODES.indexOf(event.code) < 0 || typeof event.time !== 'string' ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(event.time) ||
        !Number.isSafeInteger(event.elapsedMs) || event.elapsedMs < 0) return null;
    const row = { time: event.time, elapsedMs: event.elapsedMs, code: event.code, level: INFO.indexOf(event.code) < 0 ? 'error' : 'info' };
    if (isId(event.id)) row.id = event.id;
    if (isVersion(event.appVersion) || event.appVersion === 'unknown') row.appVersion = event.appVersion;
    Object.keys(ALLOWED).forEach((key) => { if (ALLOWED[key].indexOf(event[key]) >= 0) row[key] = event[key]; });
    if (Number.isInteger(event.httpStatus) && event.httpStatus >= 100 && event.httpStatus <= 599) row.httpStatus = event.httpStatus;
    for (const [key, limit] of NUMERIC) {
        if (Number.isInteger(event[key]) && event[key] >= 0 && event[key] <= limit) row[key] = event[key];
    }
    return row;
}

module.exports = { clean, CODES, INFO, ALLOWED, NUMERIC, LIMIT, COUNT, isId, isVersion };
