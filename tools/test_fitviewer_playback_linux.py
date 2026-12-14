"""Exercise the installed broker entry point and real peer credentials in Linux Docker."""

from http.server import BaseHTTPRequestHandler, HTTPServer
import os
from pathlib import Path
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import time


if not sys.platform.startswith('linux') or not Path('/.dockerenv').is_file() or os.getuid() != 0:
    raise SystemExit('Run this test as root inside a disposable Linux Docker container.')

APP_UID = 13001
root = Path('/var/opt/public/oap')
registry = root / 'oap_12201/security'
registry.mkdir(parents=True)
(registry / 'uids.txt').write_text(f'{APP_UID}=fitviewer_dashcam\n')
data = root / f'oap_{APP_UID}/data'
data.mkdir(parents=True)
data.parent.chmod(0o700)
tool_root = Path('/var/opt/fitviewer-local')
tool_root.mkdir()
cache_parent = tool_root / 'media-cache'
cache = cache_parent / str(APP_UID)

client = """
import json, os, socket, sys, time
with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
    conn.settimeout(0.15)
    conn.connect(sys.argv[1])
    sequence = 0
    def send(op, **values):
        global sequence
        sequence += 1
        message = dict(op=op, sequence=sequence, **values)
        if os.environ.get('FITVIEWER_TEST_CAMERA'):
            message['camera'] = json.loads(os.environ['FITVIEWER_TEST_CAMERA'])
        conn.sendall((json.dumps(message) + '\\n').encode())
    send('start', mode=sys.argv[2], target=sys.argv[3])
    due = time.monotonic() + 12
    buffered = b''
    for expected in sys.argv[4:]:
        while b'\\n' not in buffered:
            assert time.monotonic() < due, expected
            try:
                chunk = conn.recv(4096)
            except socket.timeout:
                send('lease')
                continue
            assert chunk, (expected, buffered)
            buffered += chunk
        reply, buffered = buffered.split(b'\\n', 1)
        event = json.loads(reply)
        while event['event'] == 'progress':
            while b'\\n' not in buffered:
                assert time.monotonic() < due, expected
                try:
                    chunk = conn.recv(4096)
                    assert chunk, (expected, buffered)
                    buffered += chunk
                except socket.timeout: send('lease')
            reply, buffered = buffered.split(b'\\n', 1)
            event = json.loads(reply)
        assert event['event'] == expected, (expected, reply)
        if expected in ('media_failed', 'unsupported') and os.environ.get('FITVIEWER_EXPECT_DETAIL'):
            assert event.get('diagnostic', {}).get('detail') == os.environ['FITVIEWER_EXPECT_DETAIL'], event
            assert 'test.mp4' not in str(event) and '/CARDV' not in str(event), event
"""

with tempfile.TemporaryDirectory() as temp:
    home = Path(temp)
    home.chmod(0o755)
    broker = home / 'broker.py'
    shutil.copyfile(sys.argv[1], broker)
    (home / 'sample').mkdir()
    decoder = home / 'fitviewer-ytdec'
    decoder.write_text(f'#!{sys.executable}\n'
                       'import os, sys\n'
                       'from pathlib import Path\n'
                       f'assert os.getuid() == os.getgid() == {APP_UID}\n'
                       'assert "CapEff:\\t0000000000000000" in Path("/proc/self/status").read_text()\n'
                       'clip = Path(sys.argv[2])\n'
                       'if clip.name != "sample":\n'
                       f'    assert clip.parent == Path({str(cache)!r})\n'
                       '    assert (clip / "index.bin").stat().st_size > 20\n'
                       '    assert any(f.stat().st_size > 0 for f in clip.glob("video.h264*"))\n'
                       'print(\'{"ev":"ready"}\', flush=True)\n'
                       'assert sys.stdin.readline() in ("play\\n", "play live\\n")\n'
                       'print(\'{"ev":"eof"}\', flush=True)\n')
    decoder.chmod(0o755)
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as listener:
        address = str(home / 'playback.sock')
        listener.bind(address)
        os.chmod(address, 0o666)
        listener.listen()
        listener.settimeout(5)

        def play(mode, *expected, target='/CARDV/Movie/test.mp4', config=None, detail=None):
            with subprocess.Popen([sys.executable, '-c', client, address, mode, target, *expected],
                                  user=APP_UID, group=APP_UID, extra_groups=[],
                                  env=dict(os.environ, FITVIEWER_TEST_CAMERA=__import__('json').dumps(config) if config else '',
                                           FITVIEWER_EXPECT_DETAIL=detail or '')) as app:
                conn, _ = listener.accept()
                with conn, subprocess.Popen([sys.executable, '-I', str(broker)], stdin=conn) as helper:
                    conn.close()
                    assert app.wait(timeout=10) == 0, f'{mode} client failed'
                    assert helper.wait(timeout=5) == 0, f'{mode} service failed'

        cache_parent.symlink_to(data)
        play('sample', 'ready', 'ended')
        play('recording', 'cache_unavailable')
        cache_parent.unlink()
        assert not list(data.iterdir())
        play('sample', 'ready', 'ended')
        assert cache_parent.stat().st_uid == 0 and stat.S_IMODE(cache_parent.stat().st_mode) == 0o711
        assert cache.stat().st_uid == cache.stat().st_gid == APP_UID and stat.S_IMODE(cache.stat().st_mode) == 0o700
        print('Linux playback entry point rejected a cache symlink and provisioned private app storage', flush=True)

        if len(sys.argv) == 4:
            import test_fitviewer_rtsp
            test_fitviewer_rtsp.HOST = '192.168.8.1'
            from test_fitviewer_rtsp import HOST, add_camera_address, simulated_camera
            config = {'apiUrl': f'http://{HOST}:8088/api/', 'recordingsUrl': f'http://{HOST}:8088/media/',
                      'streamUrl': '', 'fallbackUrl': ''}

            # Match the MGU's loader path and camera address in this isolated container.
            loader = Path('/lib/ld-linux-x86-64.so.2')
            if not loader.exists():
                loader.symlink_to('/lib64/ld-linux-x86-64.so.2')
            add_camera_address()
            shutil.copyfile(Path(sys.argv[1]).with_name('media_job.py'), home / 'media_job.py')
            shutil.copyfile(sys.argv[2], home / 'fitviewer-media').chmod(0o755)
            fixture_dir = Path(sys.argv[3]).parent
            clip = Path(sys.argv[3]).read_bytes()
            recording = False

            class Camera(BaseHTTPRequestHandler):
                delayed_once = False
                def do_GET(self):
                    if self.path.endswith('/delayed.mp4') and not type(self).delayed_once:
                        type(self).delayed_once = True
                        time.sleep(6)
                    if self.path == '/media/CARDV/Movie/corrupt.mp4':
                        body = b'not a video'
                    elif self.path == '/media/CARDV/Movie/xml.mp4':
                        body = b'<Function><Status>1</Status></Function>'
                    elif self.path == '/media/CARDV/Movie/hevc.mp4':
                        body = (fixture_dir / 'hevc.mp4').read_bytes()
                    elif self.path == '/media/CARDV/Movie/transport.ts':
                        body = (fixture_dir / 'recording.ts').read_bytes()
                    elif self.path == '/media/CARDV/Movie/1440.mp4':
                        body = (fixture_dir / '1440.mp4').read_bytes()
                    elif self.path == '/media/CARDV/Movie/width-over.mp4':
                        body = (fixture_dir / 'width-over.mp4').read_bytes()
                    elif self.path == '/media/CARDV/Movie/high10.mp4':
                        body = (fixture_dir / 'high10.mp4').read_bytes()
                    elif self.path in ('/media/CARDV/Movie/slow.mp4', '/media/CARDV/Movie/delayed.mp4'):
                        body = clip
                    elif self.path == '/media/CARDV/Movie/test.mp4':
                        body = clip
                    elif self.path == '/api/?custom=1&cmd=3014':
                        body = f'<Function><Cmd>2016</Cmd><Status>{int(recording)}</Status></Function>'.encode()
                    else:
                        self.send_error(404)
                        return
                    length = len(body)
                    offset = 0
                    if self.path.startswith('/media/') and self.headers.get('Range'):
                        offset = int(self.headers['Range'].split('=')[1].split('-')[0])
                        self.send_response(206)
                        self.send_header('Content-Range', f'bytes {offset}-{length - 1}/{length}')
                        body = body[offset:]
                    else:
                        self.send_response(200)
                    self.send_header('Accept-Ranges', 'bytes')
                    self.send_header('Content-Length', str(len(body)))
                    if self.path.endswith('/xml.mp4'): self.send_header('Content-Type', 'application/xml')
                    self.end_headers()
                    if self.path.startswith('/media/'):
                        assert self.headers.get('Connection') == 'close'
                    if self.path.endswith('/slow.mp4'):
                        part = max(1, len(body) // 4)
                        for offset in range(0, len(body), part):
                            try:
                                self.wfile.write(body[offset:offset+part]); self.wfile.flush(); time.sleep(0.25)
                            except (BrokenPipeError, ConnectionResetError):
                                break
                    else:
                        self.wfile.write(body)

            with HTTPServer((HOST, 8088), Camera) as camera:
                thread = threading.Thread(target=camera.serve_forever, daemon=True)
                thread.start()
                try:
                    play('recording', 'ready', 'ended', config=config)
                    play('recording', 'ready', 'ended', target='/CARDV/Movie/slow.mp4', config=config)
                    play('recording', 'ready', 'ended', target='/CARDV/Movie/delayed.mp4', config=config)
                    play('recording', 'ready', 'ended', target='/CARDV/Movie/1440.mp4', config=config)
                    play('recording', 'ready', 'ended', target='/CARDV/Movie/transport.ts', config=config)
                    for name, event, detail in (('missing', 'media_failed', 'container_open'),
                                                ('corrupt', 'media_failed', 'container_open'),
                                                ('xml', 'media_failed', 'container_open'),
                                                ('hevc', 'unsupported', 'unsupported_video'),
                                                ('width-over', 'unsupported', 'unsupported_video'),
                                                ('high10', 'unsupported', 'unsupported_video')):
                        play('recording', event, target='/CARDV/Movie/' + name + '.mp4', config=config, detail=detail)
                        assert not list(cache.iterdir()), 'failed recording cache was not cleared'
                    assert not list(cache.iterdir()), 'recording cache was not cleared'
                    play('live', 'recording_unconfirmed', target=f'rtsp://{HOST}/preview', config=config)
                    recording = True
                    with simulated_camera(fixture_dir / 'mp4/video.h264', fixture_dir / 'live.h264') as stream:
                        url, seen, errors = stream
                        play('live', 'ready', 'ended', target=url, config=config)
                        assert seen[:4] == ['OPTIONS', 'DESCRIBE', 'SETUP', 'PLAY'] and not errors
                    assert not list(cache.iterdir()), 'live cache was not cleared'
                finally:
                    camera.shutdown()
                    thread.join()
            print('Linux configured-camera playback prepared recordings and live RTSP on custom IP, port and paths')
