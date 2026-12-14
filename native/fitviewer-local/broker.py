"""Serve one authenticated, bounded local sample session on a systemd socket."""

import errno
import fcntl
import grp
import json
import os
import selectors
import shutil
import signal
import socket
import stat
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path


APP_ID = 'fitviewer_dashcam'
APP_ROOT = '/var/opt/public/oap'
TOOL_ROOT = Path('/var/opt/fitviewer-local')
MANAGER_UID = 12201
FRAME_FILE = '/dev/shm/mgu-video-fitviewer-media'
HEARTBEAT_MS = 1500
MAX_SESSION_MS = 610000
STALL_MS = 15000
SIZE = (640, 360)
HEADER = struct.Struct('<16I')


def mono_ms():
    return time.monotonic_ns() // 1_000_000


def app_uid(root):
    dflags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    fd = os.open(root, dflags)
    try:
        for name in ('oap_12201', 'security', 'uids.txt'):
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK if name == 'uids.txt' else dflags
            next_fd = os.open(name, flags, dir_fd=fd)
            os.close(fd)
            fd = next_fd
            info = os.fstat(fd)
            kind = stat.S_ISREG if name == 'uids.txt' else stat.S_ISDIR
            # MainApp's standard home is group writable to its own private group.
            writable_by_others = info.st_mode & (0o002 if info.st_gid == MANAGER_UID else 0o022)
            if info.st_uid not in (0, MANAGER_UID) or writable_by_others or not kind(info.st_mode):
                raise ValueError('untrusted app identity file')
        with os.fdopen(os.dup(fd), 'rb') as registry:
            data = registry.read(65537)
        if len(data) > 65536:
            raise ValueError('oversized app identity file')
        pairs = [s.strip().split(b'=', 1) for s in data.splitlines()]
        matches = [x[0].strip() for x in pairs if len(x) == 2 and x[1].strip() == APP_ID.encode()]
        if len(matches) != 1 or not matches[0].isdigit() or not MANAGER_UID < int(matches[0]) < 65534:
            raise ValueError('Fit Viewer app identity unavailable')
        uid = int(matches[0])
        if sum(len(x) == 2 and x[0].strip().isdigit() and int(x[0].strip()) == uid for x in pairs) != 1:
            raise ValueError('ambiguous app identity')
        return uid
    finally:
        os.close(fd)


def drop_privileges(uid):
    os.setgroups([grp.getgrnam('video').gr_gid])
    os.setgid(uid)
    os.setuid(uid)
    os.umask(0o077)


def valid_sequence(value, previous):
    return type(value) is int and value == previous + 1 and 0 < value <= 0x7fffffff


def provision_media_cache(root, uid):
    # The Store owns the tool root and removes it on uninstall. Only the
    # authenticated app UID can read or write its cache after privileges drop.
    info = root.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
        raise OSError('untrusted playback tool directory')
    parent = root / 'media-cache'
    parent.mkdir(mode=0o711, exist_ok=True)
    info = parent.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
        raise OSError('untrusted media cache parent')
    if stat.S_IMODE(info.st_mode) != 0o711:
        parent.chmod(0o711)

    cache = parent / str(uid)
    cache.mkdir(mode=0o700, exist_ok=True)
    info = cache.lstat()
    if not stat.S_ISDIR(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o700:
        raise OSError('untrusted media cache directory')
    if info.st_uid == 0:
        os.chown(cache, uid, uid, follow_symlinks=False)
    elif info.st_uid != uid or info.st_gid != uid:
        raise OSError('unexpected media cache owner')
    return cache


def prepare_media_cache(cache):
    if cache is None:
        raise OSError('media cache unavailable')
    info = cache.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
        raise OSError('invalid media cache')
    for stale in cache.iterdir():
        if stale.name.startswith('fitviewer-media-'):
            try:
                info = stale.lstat()
                if stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid():
                    shutil.rmtree(stale)
            except FileNotFoundError:
                pass
    return tempfile.TemporaryDirectory(prefix='fitviewer-media-', dir=cache)


def blank_frame(path):
    try:
        fd = os.open(path, os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid() or st.st_nlink != 1:
            return
        data = os.pread(fd, HEADER.size, 0)
        if len(data) == HEADER.size:
            magic, version, w, h, seq, slot, slots, _, _, fmt, *_ = HEADER.unpack(data)
            pixels = w * h
            length = pixels * 3 // 2
            if (magic == 0x4656474d and version == 1 and (w, h) == SIZE and
                    slots == 3 and slot < slots and fmt == 0 and st.st_size == HEADER.size + slots * length):
                nxt = (slot + 1) % slots
                black = bytes([16]) * pixels + bytes([128]) * (pixels // 2)
                if os.pwrite(fd, black, HEADER.size + nxt * length) != length:
                    raise OSError('short blank-frame write')
                # Publish to the renderer's held descriptor before unlinking.
                if os.pwrite(fd, struct.pack('<II', (seq + 1) & 0xffffffff, nxt), 16) != 8:
                    raise OSError('short blank-frame header write')
        current = os.lstat(path)
        if (current.st_dev, current.st_ino) == (st.st_dev, st.st_ino):
            os.unlink(path)
    finally:
        os.close(fd)



MEDIA_DETAILS = {'connecting', 'headers_received', 'checking_space', 'opening_file', 'receiving', 'worker_exception', 'worker_exit', 'started', 'downloaded', 'invalid_path', 'http_status', 'response_encoding', 'non_video_response',
                 'invalid_length', 'empty_response', 'incomplete_download', 'download_timeout', 'http_protocol',
                 'download_network', 'local_io', 'invalid_configuration', 'size_or_space', 'initialization',
                 'playback_stalled', 'container_open', 'stream_info', 'no_video', 'unsupported_video', 'bitstream_filter', 'packet_read'}


def media_diagnostic(directory):
    try:
        fd = os.open(str(Path(directory) / 'media-diagnostic.json'), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, 'rb') as source:
            info = os.fstat(source.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_nlink != 1:
                return None
            body = source.read(1025)
        if len(body) > 1024:
            return None
        value = json.loads(body)
        if not isinstance(value, dict) or value.get('stage') not in ('configuration', 'download', 'prepare', 'worker') or value.get('detail') not in MEDIA_DETAILS:
            return None
        result = {key: value[key] for key in ('stage', 'detail')}
        if value.get('codec') in ('h264', 'hevc', 'other', 'unknown'):
            result['codec'] = value['codec']
        for key, limit in (('width', 16384), ('height', 16384), ('bytes', 256 * 1024 * 1024), ('totalBytes', 256 * 1024 * 1024), ('httpStatus', 599), ('bufferedBytes', 2 * 1024 * 1024 * 1024), ('releasedBytes', 2 * 1024 * 1024 * 1024)):
            if type(value.get(key)) is int and 0 <= value[key] <= limit:
                result[key] = value[key]
        if value.get('exception') in ('AttributeError', 'TypeError', 'MemoryError', 'RuntimeError', 'NotImplementedError', 'ImportError', 'OtherError'):
            result['exception'] = value['exception']
        if value.get('step') in ('started', 'connecting', 'headers_received', 'checking_space', 'opening_file', 'receiving'):
            result['step'] = value['step']
        return result
    except (OSError, ValueError, TypeError, RecursionError):
        return None

def open_consumer(directory, now):
    # Allocate the feedback block before video competes for the app quota.
    fd = os.open(str(Path(directory) / 'consumer.bin'),
                 os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        if os.write(fd, struct.pack('<QQQ', 0, now, 0)) != 24:
            raise OSError(errno.EIO, 'short consumer allocation')
        return fd
    except BaseException:
        os.close(fd)
        raise


def write_consumer(fd, offset, now, presented_ms=0):
    # Overwrite the reserved block, never allocate a new file per update.
    # Reader uses the same advisory lock, so it cannot see a torn record.
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return False  # Keep previous feedback; the next stats event retries.
    try:
        if os.pwrite(fd, struct.pack('<QQQ', offset, now, presented_ms), 0) != 24:
            raise OSError(errno.EIO, 'short consumer update')
        return True
    finally:
        fcntl.flock(fd, fcntl.LOCK_UN)


def decoder_diagnostic(child):
    # A real exit/signal only, never the later cleanup kill or raw decoder text.
    value = {'stage': 'worker', 'detail': 'worker_exit'}
    try:
        status = child.wait(timeout=0.1)
    except subprocess.TimeoutExpired:
        return value
    if status < 0:
        value['workerSignal'] = min(-status, 64)
    else:
        value['workerExit'] = min(status, 255)
    return value


def serve(conn, decoder, sample, frame_file=FRAME_FILE, worker=None, cache=None):
    child = None
    job = None
    temporary = None
    consumer_fd = None
    mode = None
    ready = paused = False
    pending = {'client': b'', 'decoder': b''}
    started = mono_ms()
    lease_until = started + 2000
    result = 'stopped'
    sequence = 0
    expiry_reason = 'heartbeat_timeout'
    media_error = None
    last_progress = None
    progress_at = 0
    consumed = 0
    presented_ms = 0
    decoder_stats = {}
    advanced_at = None
    playback_started = started

    def startup(phase):
        # Fixed phase names and elapsed time only; no camera URLs or clip names.
        print(json.dumps(dict(event="playback_startup", phase=phase,
                              elapsedMs=mono_ms() - playback_started)), file=sys.stderr, flush=True)

    def start_decoder(directory, wait):
        nonlocal child
        child = subprocess.Popen(
            [decoder, '--dir', directory, '--rect', '640x360'],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, env={'PATH': '/usr/bin:/bin'},
        )
        os.set_blocking(child.stdin.fileno(), False)
        wait.register(child.stdout, selectors.EVENT_READ, 'decoder')
        startup("decoder_started")

    def send(event):
        message = {'event': event}
        if event == 'lease_expired':
            message['reason'] = expiry_reason
        if media_error and event in ('media_failed', 'unsupported', 'too_large', 'decoder_failed'):
            message['diagnostic'] = dict(media_error, **decoder_stats)
        conn.sendall((json.dumps(message) + '\n').encode('ascii'))

    def command(s):
        if not child or os.write(child.stdin.fileno(), s) != len(s):
            raise OSError('decoder command failed')

    try:
        conn.setblocking(False)
        with selectors.DefaultSelector() as wait:
            wait.register(conn, selectors.EVENT_READ, 'client')
            while True:
                at = mono_ms()
                deadline = min(lease_until, started + MAX_SESSION_MS)
                if at >= deadline:
                    expiry_reason = 'session_limit' if at >= started + MAX_SESSION_MS else 'heartbeat_timeout'
                    result = 'lease_expired'
                    return
                if mode == 'recording' and ready and not paused and advanced_at is not None and at - advanced_at >= STALL_MS:
                    media_error = {'stage': 'worker', 'detail': 'playback_stalled'}
                    if temporary:
                        try:
                            fd = os.open(str(Path(temporary.name) / 'video.h264.part'), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
                            try:
                                info = os.fstat(fd)
                                if stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid():
                                    media_error['bufferedBytes'] = min(info.st_blocks * 512, 2 * 1024 * 1024 * 1024)
                            finally:
                                os.close(fd)
                        except OSError:
                            pass
                    result = 'media_failed'
                    return
                if job:
                    status = job.poll()
                    if status is not None:
                        if status or mode == 'live':
                            if temporary:
                                media_error = media_diagnostic(temporary.name) or {'stage': 'worker', 'detail': 'worker_exit'}
                                if status < 0:
                                    media_error['workerSignal'] = min(-status, 64)
                                else:
                                    media_error['workerExit'] = min(status, 255)
                            result = 'too_large' if 40 <= status <= 49 or status == 52 else {3: 'unsupported', 4: 'recording_unconfirmed', 5: 'too_large'}.get(status, 'media_failed')
                            return
                        if child is None:
                            start_decoder(temporary.name, wait)
                        job = None
                    elif mode == 'recording' and child is None:
                        try:
                            with (Path(temporary.name) / 'index.bin').open('rb') as source:
                                source.seek(16)
                                if int.from_bytes(source.read(4), 'little') >= 12:
                                    start_decoder(temporary.name, wait)
                        except FileNotFoundError:
                            pass
                    elif mode == 'recording' and at >= progress_at:
                        progress_at = at + 250
                        progress = media_diagnostic(temporary.name)
                        if progress and progress != last_progress:
                            last_progress = progress
                            conn.sendall((json.dumps({'event': 'progress', 'diagnostic': progress}) + '\n').encode('ascii'))
                    elif mode == 'live':
                        directory = Path(temporary.name)
                        try:
                            with (directory / 'recording-confirmed').open('rb') as source:
                                confirmed = int(source.read(24))
                            if not 0 <= mono_ms() - confirmed <= 3500:
                                result = 'recording_unconfirmed'
                                return
                            if child is None:
                                # Count is published after a complete packet and index record.
                                with (directory / 'index.bin').open('rb') as source:
                                    source.seek(16)
                                    if int.from_bytes(source.read(4), 'little') >= 12:
                                        start_decoder(temporary.name, wait)
                        except FileNotFoundError:
                            if child is not None:
                                result = 'recording_unconfirmed'
                                return
                for key, _ in wait.select(min(0.1, (deadline - at) / 1000)):
                    source = key.data
                    raw = conn.recv(4096) if source == 'client' else os.read(child.stdout.fileno(), 4096)
                    if not raw:
                        if source == 'decoder':
                            media_error = decoder_diagnostic(child)
                            result = 'decoder_failed'
                        return
                    pending[source] += raw
                    limit = 4096 if source == 'client' else 8192
                    if len(pending[source]) > limit:
                        raise ValueError('oversized message')
                    while b'\n' in pending[source]:
                        line, pending[source] = pending[source].split(b'\n', 1)
                        msg = json.loads(line)
                        if not isinstance(msg, dict):
                            raise ValueError('invalid message')
                        now = mono_ms()
                        if now >= min(lease_until, started + MAX_SESSION_MS):
                            expiry_reason = 'session_limit' if now >= started + MAX_SESSION_MS else 'heartbeat_timeout'
                            result = 'lease_expired'
                            return
                        if source == 'decoder':
                            event = msg.get('ev')
                            if event == 'ready' and not ready:
                                ready = True
                                advanced_at = now
                                startup("video_ready")
                                command(b'play live\n' if mode == 'live' else b'play\n')
                                send('ready')
                            elif event == 'stats':
                                limits = {'decoded': 36000, 'shown': 36000, 'pos_ms': 2147483647, 'shown_ms': 610000}
                                for key, limit in limits.items():
                                    value = msg.get(key)
                                    if type(value) is int and 0 <= value <= limit:
                                        decoder_stats[{'decoded': 'decodedFrames', 'shown': 'shownFrames', 'pos_ms': 'positionMs', 'shown_ms': 'presentedMs'}[key]] = value
                                value = msg.get('shown_ms')
                                if type(value) is int and 0 <= value <= 610000:
                                    if value > presented_ms:
                                        advanced_at = now
                                    presented_ms = max(presented_ms, value)
                            elif event == 'consumed' and temporary is not None:
                                offset = msg.get('offset')
                                if type(offset) is not int or not consumed <= offset <= 2 * 1024 * 1024 * 1024:
                                    raise ValueError('invalid consumer offset')
                                consumed = offset
                                try:
                                    write_consumer(consumer_fd, offset, now, presented_ms)
                                except OSError as error:
                                    media_error = {'stage': 'worker', 'detail': 'size_or_space' if error.errno in (errno.ENOSPC, errno.EDQUOT) else 'local_io'}
                                    result = 'media_failed'
                                    return
                            elif event in ('eof', 'error'):
                                if event == 'error':
                                    media_error = decoder_diagnostic(child)
                                result = 'ended' if event == 'eof' else 'decoder_failed'
                                return
                            continue
                        op = msg.get('op')
                        if op == 'stop':
                            return
                        incoming_sequence = msg.get('sequence')
                        if not valid_sequence(incoming_sequence, sequence):
                            expiry_reason = 'protocol_sequence'
                            result = 'lease_expired'
                            return
                        if op == 'start' and mode is None:
                            playback_started = now
                            mode = msg.get('mode', 'sample')
                            blank_frame(frame_file)
                            if mode == 'sample':
                                start_decoder(sample, wait)
                            elif mode in ('recording', 'live') and worker:
                                target = msg.get('target')
                                if not isinstance(target, str) or not target or len(target) > 2048 or '\0' in target:
                                    raise ValueError('invalid media')
                                try:
                                    temporary = prepare_media_cache(cache)
                                    consumer_fd = open_consumer(temporary.name, now)
                                except OSError:
                                    result = 'cache_unavailable'
                                    return
                                config = msg.get('camera')
                                if config is not None and (not isinstance(config, dict) or len(json.dumps(config)) > 2048):
                                    raise ValueError('invalid camera configuration')
                                args = [sys.executable, '-I', worker, mode, target, temporary.name]
                                if config is not None:
                                    args.append(json.dumps(config))
                                job = subprocess.Popen(
                                    args,
                                    stdin=subprocess.DEVNULL, start_new_session=True, env={'PATH': '/usr/bin:/bin'},
                                )
                            else:
                                raise ValueError('invalid mode')
                        elif op == 'pause' and mode != 'live' and ready and not paused:
                            command(b'pause\n')
                            paused = True
                            send('paused')
                        elif op == 'resume' and ready and paused:
                            command(b'resume\n')
                            paused = False
                            advanced_at = now
                            send('resumed')
                        elif op != 'lease' or mode is None:
                            raise ValueError('invalid command')
                        sequence = incoming_sequence
                        lease_until = now + HEARTBEAT_MS
    except OSError as error:
        if child is not None and error.errno == errno.EPIPE:
            media_error = decoder_diagnostic(child)
            result = 'decoder_failed'
        else:
            media_error = {'stage': 'worker', 'detail': 'local_io'}
            result = 'media_failed'
    except (ValueError, RecursionError):
        media_error = {'stage': 'worker', 'detail': 'worker_exception', 'exception': 'OtherError'}
        result = 'decoder_failed'
    finally:
        try:
            if child is not None:
                if child.poll() is None:
                    child.kill()
                child.wait(timeout=1)
                child.stdin.close()
                child.stdout.close()
                blank_frame(frame_file)
        finally:
            if job is not None:
                try:
                    os.killpg(job.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                try:
                    job.wait(timeout=0.4)
                except subprocess.TimeoutExpired:
                    pass
                try:
                    os.killpg(job.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                job.wait(timeout=1)
            if consumer_fd is not None:
                os.close(consumer_fd)
            if temporary:
                temporary.cleanup()
            try:
                send(result)
            except OSError:
                pass


def main():
    # Read only the authenticated local socket and fixed registry before
    # permanently switching to the decoder's unprivileged identity.
    with socket.fromfd(0, socket.AF_UNIX, socket.SOCK_STREAM) as conn:
        try:
            _, uid, _ = struct.unpack('3i', conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
            if uid != app_uid(APP_ROOT):
                return
            cache = None
            os.umask(0o022)
            try:
                cache = provision_media_cache(TOOL_ROOT, uid)
            except OSError as error:
                print('Fit Viewer playback: temporary storage setup failed ({})'.format(
                    error.errno or 'ownership or permissions'), flush=True)
            drop_privileges(uid)
        except (OSError, KeyError, ValueError):
            print('Fit Viewer playback: app authorization or GPU group unavailable', flush=True)
            return
        def stop_session(*_):
            raise SystemExit()

        signal.signal(signal.SIGTERM, stop_session)
        here = Path(__file__).resolve().parent
        serve(conn, str(here / 'fitviewer-ytdec'), str(here / 'sample'),
              worker=str(here / 'media_job.py'), cache=cache)


if __name__ == '__main__':
    main()
