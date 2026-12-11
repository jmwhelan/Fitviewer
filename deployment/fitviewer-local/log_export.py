"""Export only bounded, sanitized Fit Viewer diagnostics to already-mounted media."""

import datetime
import errno
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import secrets
import socket
import stat
import struct
import subprocess
import time

MAX_BYTES = 128 * 1024
MAX_FILES = 10
CODES = set(('controller_unavailable app_started app_shutdown playback_start helper_connected video_ready playback_paused playback_resumed '
             'playback_ended playback_stopped lease_expired decoder_failed unsupported recording_unconfirmed too_large cache_unavailable '
             'media_failed renderer_lost visibility_lost startup_timeout ipc_stalled invalid_reply helper_error helper_disconnected '
             'camera_error wifi_error settings_error export_started export_done export_error logging_enabled logging_disabled logs_cleared').split())
FIELDS = {
    'mode': {'sample', 'recording', 'live'},
    'stage': {'configuration', 'download', 'prepare', 'worker'},
    'detail': set('connecting headers_received checking_space opening_file receiving worker_exception worker_exit started downloaded invalid_path http_status response_encoding non_video_response invalid_length empty_response incomplete_download download_timeout http_protocol download_network local_io invalid_configuration size_or_space playback_stalled initialization container_open stream_info no_video unsupported_video bitstream_filter packet_read'.split()),
    'step': {'started', 'connecting', 'headers_received', 'checking_space', 'opening_file', 'receiving'},
    'codec': {'h264', 'hevc', 'other', 'unknown'},
    'exception': {'AttributeError', 'TypeError', 'MemoryError', 'RuntimeError', 'NotImplementedError', 'ImportError', 'OtherError'},
    'reason': {'protocol_sequence', 'heartbeat_timeout', 'session_limit'},
    'operation': {'identity', 'recordings', 'stream', 'format', 'export', 'status', 'connect', 'restore', 'pair'},
    'errorCode': set(('timeout network camera xml path size http endpoint rtsp cancelled unknown io projection unavailable '
                      'network_changed camera_unsaved no_previous busy rejected invalid protocol_sequence').split()),
    'errno': set('EACCES EPERM EHOSTUNREACH ENETUNREACH ECONNREFUSED ECONNRESET ETIMEDOUT EPIPE ENOENT'.split()),
}
FOLDER = 'FitViewer-logs'
FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
REMOUNT_FILESYSTEMS = frozenset(('vfat', 'msdos', 'exfat', 'texfat', 'ntfs', 'fuseblk'))


def unescape(value):
    return re.sub(r'\\([0-7]{3})', lambda match: chr(int(match[1], 8)), value)


def block_source(device):
    # Kernel mount metadata may name a vendor node or /dev/disk alias.
    # Verify the backing node, rather than assuming an sd* name or filesystem driver.
    if not device.startswith('/dev/') or not os.path.realpath(device).startswith('/dev/'):
        return False
    try:
        return stat.S_ISBLK(os.stat(device).st_mode)
    except OSError:
        return False


def drives(mounts='/proc/self/mountinfo', root='/media', summary=None):
    # Match Store's direct /media children, including service-namespace bind mounts.
    if summary is None:
        summary = {}
    summary.update(mounted=0, unsupported=0, readonly=0)
    with open(mounts, 'rb') as source:
        body = source.read(1024 * 1024 + 1)
    if len(body) > 1024 * 1024:
        return []
    result = []
    for line in body.decode('utf-8', 'replace').splitlines():
        fields = line.split()
        try:
            separator = fields.index('-')
            mount = unescape(fields[4])
            filesystem, device = fields[separator + 1:separator + 3]
            major, minor = map(int, fields[2].split(':'))
            if os.path.dirname(mount) != root:
                continue
            summary['mounted'] += 1
            if not block_source(unescape(device)):
                summary['unsupported'] += 1
                continue
            readonly = 'ro' in fields[5].split(',') or 'ro' in fields[separator + 3].split(',')
            if readonly:
                summary['readonly'] += 1
            leaf = os.path.basename(mount)
            if not leaf or leaf in ('.', '..') or any(ord(c) < 32 for c in leaf):
                continue
            key = hashlib.sha256((fields[2] + '\0' + device + '\0' + mount).encode()).hexdigest()[:16]
            result.append({'id': 'usb-' + key, 'label': ''.join(c if 32 <= ord(c) <= 126 else '?' for c in leaf)[:40],
                           'leaf': leaf, 'dev': os.makedev(major, minor), 'readonly': readonly,
                           'device': unescape(device), 'filesystem': filesystem, 'mount_id': fields[0],
                           'options': fields[5].split(',') + fields[separator + 3].split(',')})
        except (IndexError, ValueError):
            continue
    return sorted(result, key=lambda row: row['leaf'])[:4]


def physical_usb(selected):
    # Bind the mounted major/minor to a real USB-backed block node. Internal
    # disks and arbitrary /dev aliases never authorize a remount.
    try:
        source = os.path.realpath(selected['device'])
        node = os.stat(source)
        if (not source.startswith('/dev/') or not stat.S_ISBLK(node.st_mode) or
                (selected['filesystem'] != 'fuseblk' and node.st_rdev != selected['dev'])):
            return False
        system = os.path.realpath('/sys/dev/block/{}:{}'.format(os.major(node.st_rdev), os.minor(node.st_rdev)))
        return system.startswith('/sys/devices/') and bool(re.search(r'/usb[0-9]+/', system))
    except OSError:
        return False


def remount_usb(selected, mount_fd):
    if selected['filesystem'] not in REMOUNT_FILESYSTEMS or not physical_usb(selected):
        return False
    # Pin the target mount by descriptor. No app-supplied path, shell, fstab
    # lookup or global remount. Retain its existing mount/filesystem options.
    options = sorted(set(option for option in selected['options'] if option not in ('ro', 'rw')))
    try:
        subprocess.run(['/bin/mount', '-n', '-o', ','.join(options + ['remount', 'rw']),
                        selected['device'], '/proc/self/fd/' + str(mount_fd)],
                       stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                       pass_fds=(mount_fd,), timeout=4, check=True, env={'PATH': '/usr/bin:/bin'})
        return True
    except (OSError, subprocess.SubprocessError):
        return False


def same_mount(selected, mounts, root):
    current = [row for row in drives(mounts, root) if row['id'] == selected['id']]
    if len(current) != 1 or current[0]['mount_id'] != selected['mount_id']:
        return None
    return current[0]


def report(request):
    if (set(request) != {'op', 'drive', 'version', 'events'} or not isinstance(request['version'], str) or
            not re.fullmatch(r'\d{1,3}\.\d{1,3}\.\d{1,3}', request['version']) or
            not isinstance(request['events'], list) or len(request['events']) > 200):
        raise ValueError('invalid report')
    lines = ['Fit Viewer diagnostic log', 'App version: ' + request['version'], 'USB export format: 1',
             'Times are UTC as reported by the head unit; elapsedMs is per app run.',
             'Camera addresses, network names, credentials and recording paths are excluded.',
             'Native guard exits: 40=timestamp_range 41=duration_limit 42=timestamp_backwards 43=empty_packet 44=packet_limit 45=frame_count_limit 46=output_limit 47=input_limit 48=disk_full 49=disk_quota 50=write_failed 51=cache_failed 52=free_space_check', '']
    for event in request['events']:
        if (not isinstance(event, dict) or event.get('code') not in CODES or
                not isinstance(event.get('time'), str) or not re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z', event['time']) or
                type(event.get('elapsedMs')) is not int or not 0 <= event['elapsedMs'] <= 2**53 - 1):
            raise ValueError('invalid event')
        row = {key: event[key] for key, values in FIELDS.items() if isinstance(event.get(key), str) and event[key] in values}
        row.update(time=event['time'], elapsedMs=event['elapsedMs'], code=event['code'])
        if type(event.get('httpStatus')) is int and 100 <= event['httpStatus'] <= 599:
            row['httpStatus'] = event['httpStatus']
        for key, limit in (('decodedFrames', 36000), ('shownFrames', 36000), ('positionMs', 2147483647), ('presentedMs', 610000), ('bufferedBytes', 2 * 1024 * 1024 * 1024), ('releasedBytes', 2 * 1024 * 1024 * 1024), ('bytes', 256 * 1024 * 1024), ('totalBytes', 256 * 1024 * 1024), ('workerExit', 255), ('workerSignal', 64), ('width', 16384), ('height', 16384)):
            if type(event.get(key)) is int and 0 <= event[key] <= limit:
                row[key] = event[key]
        lines.append(json.dumps(row, sort_keys=True, ensure_ascii=True))
    body = ('\n'.join(lines) + '\n').encode('ascii')
    if len(body) > MAX_BYTES:
        raise ValueError('oversized report')
    return body


def export(request, mounts='/proc/self/mountinfo', root='/media'):
    body = report(request)
    if not isinstance(request['drive'], str) or not re.fullmatch(r'usb-[a-f0-9]{16}', request['drive']):
        return {'code': 'invalid'}
    candidates = [row for row in drives(mounts, root) if row['id'] == request['drive']]
    selected = candidates[0] if len(candidates) == 1 else None
    if selected is None:
        return {'code': 'no_usb'}
    with_fd = []
    file_fd = None
    filename = None
    created = False
    try:
        parent = os.open(root, FLAGS); with_fd.append(parent)
        mount_fd = os.open(selected['leaf'], FLAGS, dir_fd=parent); with_fd.append(mount_fd)
        if os.fstat(mount_fd).st_dev != selected['dev']:
            return {'code': 'no_usb'}
        if same_mount(selected, mounts, root) is None:
            return {'code': 'no_usb'}
        space = os.fstatvfs(mount_fd)
        if selected['readonly'] or space.f_flag & os.ST_RDONLY:
            if not remount_usb(selected, mount_fd):
                return {'code': 'readonly'}
            current = same_mount(selected, mounts, root)
            if current is None or os.fstat(mount_fd).st_dev != selected['dev']:
                return {'code': 'no_usb'}
            space = os.fstatvfs(mount_fd)
            if current['readonly'] or space.f_flag & os.ST_RDONLY:
                return {'code': 'readonly'}
        if space.f_bavail * space.f_frsize < 2 * 1024 * 1024:
            return {'code': 'full'}
        try:
            os.mkdir(FOLDER, mode=0o700, dir_fd=mount_fd)
        except FileExistsError:
            pass
        directory = os.open(FOLDER, FLAGS, dir_fd=mount_fd); with_fd.append(directory)
        if os.fstat(directory).st_dev != selected['dev']:
            return {'code': 'invalid'}
        count = 0
        # Bound enumeration and never delete or overwrite existing USB files.
        with os.scandir(directory) as entries:
            for index, entry in enumerate(entries):
                if index >= 64:
                    return {'code': 'quota'}
                if re.fullmatch(r'fitviewer-log-[0-9TZ-]+-[a-f0-9]{8}\.txt', entry.name):
                    count += 1
        if count >= MAX_FILES:
            return {'code': 'quota'}
        if same_mount(selected, mounts, root) is None:
            return {'code': 'no_usb'}
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        filename = 'fitviewer-log-' + stamp + '-' + secrets.token_hex(4) + '.txt'
        file_fd = os.open(filename, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=directory)
        created = True
        view = memoryview(body)
        while view:
            written = os.write(file_fd, view)
            if written <= 0:
                raise OSError('short USB write')
            view = view[written:]
        os.fsync(file_fd)
        os.close(file_fd); file_fd = None
        if same_mount(selected, mounts, root) is None:
            raise OSError('USB removed')
        return {'code': 'saved', 'file': filename}
    except OSError as error:
        if created:
            try:
                os.unlink(filename, dir_fd=directory)
            except OSError:
                pass
        return {'code': 'readonly' if error.errno == errno.EROFS else 'full' if error.errno in (errno.ENOSPC, errno.EDQUOT) else
                'denied' if error.errno in (errno.EACCES, errno.EPERM) else 'io'}
    finally:
        if file_fd is not None:
            os.close(file_fd)
        for fd in reversed(with_fd):
            os.close(fd)


def receive(conn):
    end = time.monotonic() + 2
    data = bytearray()
    while len(data) <= MAX_BYTES:
        remaining = end - time.monotonic()
        if remaining <= 0:
            raise TimeoutError()
        conn.settimeout(remaining)
        chunk = conn.recv(min(8192, MAX_BYTES + 1 - len(data)))
        if not chunk:
            break
        data.extend(chunk)
        if b'\n' in data:
            line, rest = data.split(b'\n', 1)
            if rest or len(line) > MAX_BYTES:
                raise ValueError('oversized request')
            result = json.loads(line)
            if isinstance(result, dict):
                return result
            break
    raise ValueError('invalid request')


def serve(conn, uid, mounts='/proc/self/mountinfo', root='/media'):
    # Check peer credentials before reading a byte of app-supplied data.
    _, peer, _ = struct.unpack('3i', conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
    if peer != uid():
        return
    try:
        request = receive(conn)
        if request == {'op': 'status'}:
            summary = {}
            available = drives(mounts, root, summary)
            result = {'code': 'ok', 'drives': [{k: row[k] for k in ('id', 'label')} for row in available],
                      'reason': 'readonly' if summary['readonly'] else 'unsupported' if summary['mounted'] else 'not_mounted'}
        elif request.get('op') == 'export':
            result = export(request, mounts, root)
        else:
            result = {'code': 'invalid'}
    except (OSError, ValueError, RecursionError, TypeError):
        result = {'code': 'invalid'}
    conn.settimeout(2)
    conn.sendall((json.dumps(result, ensure_ascii=True) + '\n').encode('ascii'))


def main():
    broker = runpy.run_path(str(Path(__file__).with_name('broker.py')))
    with socket.fromfd(0, socket.AF_UNIX, socket.SOCK_STREAM) as conn:
        try:
            serve(conn, lambda: broker['app_uid'](broker['APP_ROOT']))
        except (OSError, ValueError, KeyError):
            pass


if __name__ == '__main__':
    main()
