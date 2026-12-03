"""Exercise the native RTSP receiver against a synthetic camera inside Docker."""

import base64
from contextlib import contextmanager
import fcntl
import pathlib
import re
import socket
import struct
import subprocess
import tempfile
import threading
import time

HOST = '192.168.1.254'
SIOCSIFADDR = 0x8916
WITH_LOADER = ['/lib64/ld-linux-x86-64.so.2', '/work/fitviewer-media']
def add_camera_address():
    with socket.socket() as device:
        address = struct.pack('16sH2x4s8x', b'lo:0', socket.AF_INET, socket.inet_aton(HOST))
        fcntl.ioctl(device, SIOCSIFADDR, address)


def nals(path):
    return [nal for nal in re.split(rb'\x00\x00\x00?\x01', pathlib.Path(path).read_bytes()) if nal]

@contextmanager
def simulated_camera(indexed_video, live_video, cycles=1, realtime=False):
    sets = nals(indexed_video)
    sps = next(nal for nal in sets if nal[0] & 31 == 7)
    pps = next(nal for nal in sets if nal[0] & 31 == 8)
    groups = []
    for nal in nals(live_video):
        if nal[0] & 31 == 9:
            groups.append([])
        groups[-1].append(nal)
    assert len(groups) == 72
    listener = socket.socket()
    listener.bind((HOST, 0))
    listener.listen(1)
    listener.settimeout(5)
    url = 'rtsp://{}:{}/preview'.format(HOST, listener.getsockname()[1])
    sdp = ('v=0\r\no=- 1 1 IN IP4 {}\r\ns=Fit Viewer Test\r\nt=0 0\r\na=control:*\r\n'
           'm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=fmtp:96 packetization-mode=1;sprop-parameter-sets={},{}\r\n'
           'a=control:trackID=0\r\n').format(HOST, base64.b64encode(sps).decode(), base64.b64encode(pps).decode()).encode()
    seen, errors = [], []

    def server():
        try:
            with listener.accept()[0] as conn:
                conn.settimeout(15)
                commands = conn.makefile('rb')
                lock = threading.Lock()
                def transmit():
                    try:
                        seq = 1
                        for i in range(len(groups) * cycles):
                            group = groups[i % len(groups)]
                            for j, nal in enumerate(group):
                                packet = struct.pack('!BBHII', 0x80, 0x80 | 96 if j == len(group)-1 else 96, seq & 65535, i*3750, 0x12345678) + nal
                                with lock: conn.sendall(b'$\x00' + struct.pack('!H', len(packet)) + packet)
                                seq += 1
                            if realtime: time.sleep(1 / 24)
                    except (OSError, ValueError):
                        pass
                while True:
                    req = commands.readline()
                    if not req:
                        return
                    verb = req.split()[0].decode()
                    seen.append(verb)
                    headers = {}
                    while True:
                        line = commands.readline()
                        if line == b'\r\n':
                            break
                        if not line:
                            return
                        key, value = line.split(b':', 1)
                        headers[key.lower()] = value.strip()
                    extra, body = '', b''
                    if verb == 'OPTIONS':
                        extra = 'Public: OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN\r\n'
                    elif verb == 'DESCRIBE':
                        extra = 'Content-Type: application/sdp\r\nContent-Base: {}/\r\nContent-Length: {}\r\n'.format(url, len(sdp))
                        body = sdp
                    elif verb == 'SETUP':
                        assert b'RTP/AVP/TCP' in headers[b'transport']
                        extra = 'Transport: RTP/AVP/TCP;unicast;interleaved=0-1\r\nSession: 12345\r\n'
                    elif verb == 'PLAY':
                        extra = 'Session: 12345\r\nRTP-Info: url={}/trackID=0;seq=1;rtptime=0\r\n'.format(url)
                    with lock:
                        conn.sendall(b'RTSP/1.0 200 OK\r\nCSeq: ' + headers[b'cseq'] + b'\r\n' + extra.encode() + b'\r\n' + body)
                    if verb == 'PLAY':
                        threading.Thread(target=transmit, daemon=True).start()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as error:
            errors.append(error)

    thread = threading.Thread(target=server, daemon=True)
    thread.start()
    try:
        yield url, seen, errors
    finally:
        listener.close()
        thread.join(timeout=6)


if __name__ == '__main__':
    add_camera_address()
    # Exercise the native connect guard independently of Python URL validation.
    with socket.socket() as other, tempfile.TemporaryDirectory() as blocked:
        other.bind(('127.0.0.1', 0))
        other.listen(1)
        other.settimeout(0.2)
        target = 'rtsp://127.0.0.1:{}/preview'.format(other.getsockname()[1])
        denied = subprocess.run(WITH_LOADER + ['live', target, blocked, HOST], timeout=5)
        assert denied.returncode == 2
        try:
            conn, _ = other.accept()
        except socket.timeout:
            pass
        else:
            conn.close()
            raise AssertionError('native RTSP guard connected to a different host')
        print('Native RTSP connection guard refused a different camera host')
    with simulated_camera('/work/media-tests/mp4/video.h264', '/work/media-tests/live.h264') as fixture, \
            tempfile.TemporaryDirectory() as target:
        url, seen, errors = fixture
        process = subprocess.Popen(WITH_LOADER + ['live', url, target, HOST])
        try:
            index = pathlib.Path(target, 'index.bin')
            frames = 0
            due = time.monotonic() + 15
            while frames < 12 and process.poll() is None and time.monotonic() < due:
                if index.exists():
                    frames = int.from_bytes(index.read_bytes()[16:20], 'little')
                time.sleep(0.04)
            assert frames >= 12, (frames, process.poll(), seen, errors)
            assert pathlib.Path(target, 'video.h264.part').stat().st_size > 0
            assert seen[:4] == ['OPTIONS', 'DESCRIBE', 'SETUP', 'PLAY'], seen
            print('RTSP over TCP produced {} indexed frames from the simulated camera'.format(frames))
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=3)

    with simulated_camera('/work/media-tests/mp4/video.h264', '/work/media-tests/live.h264', cycles=8, realtime=True) as fixture, tempfile.TemporaryDirectory() as target:
        url, seen, errors = fixture
        process = subprocess.Popen(WITH_LOADER + ['live', url, target, HOST])
        try:
            due = time.monotonic() + 18
            while time.monotonic() < due:
                assert process.poll() is None, (process.returncode, seen, errors)
                time.sleep(0.1)
            assert seen.count('OPTIONS') >= 4, (seen, errors)
            assert not errors, errors
            print('RTSP stayed active beyond 15 seconds with five-second read-only keepalives')
        finally:
            process.terminate()
            process.wait(timeout=3)
