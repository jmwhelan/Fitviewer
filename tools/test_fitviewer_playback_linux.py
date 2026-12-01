"""Exercise the installed broker entry point and real peer credentials in Linux Docker."""

import fcntl
from http.server import BaseHTTPRequestHandler, HTTPServer
import os
from pathlib import Path
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading


if not sys.platform.startswith('linux') or not Path('/.dockerenv').is_file() or os.getuid() != 0:
    raise SystemExit('Run this test as root inside a disposable Linux Docker container.')

APP_UID = 13001
root = Path('/var/opt/public/oap')
registry = root / 'oap_12201/security'
registry.mkdir(parents=True)
(registry / 'uids.txt').write_text(f'{APP_UID}=fitviewer_dashcam\n')
data = root / f'oap_{APP_UID}/data'
data.mkdir(parents=True)
data.parent.chmod(0o700)  # The broker must still start a local clip without storage access.

client = """
import json, socket, sys, time
with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
    conn.settimeout(4)
    conn.connect(sys.argv[1])
    at = time.monotonic_ns() // 1_000_000
    start = dict(op='start', mode=sys.argv[2], target='/CARDV/Movie/test.mp4',
                 selector='P', speed=0, selectorMs=at, speedMs=at)
    conn.sendall((json.dumps(start) + '\\n').encode())
    with conn.makefile('rb') as replies:
        for expected in sys.argv[3:]:
            reply = replies.readline()
            assert reply and json.loads(reply)['event'] == expected, (expected, reply)
"""

with tempfile.TemporaryDirectory() as temp:
    home = Path(temp)
    home.chmod(0o755)
    broker = home / 'broker.py'
    shutil.copyfile(sys.argv[1], broker)
    (home / 'sample').mkdir()
    decoder = home / 'fitviewer-ytdec'
    decoder.write_text(f'#!{sys.executable}\n'
                       'import sys\n'
                       'from pathlib import Path\n'
                       'clip = Path(sys.argv[2])\n'
                       'if clip.name != "sample":\n'
                       '    assert (clip / "index.bin").stat().st_size > 20\n'
                       '    assert (clip / "video.h264").stat().st_size > 0\n'
                       'print(\'{"ev":"ready"}\', flush=True)\n'
                       'assert sys.stdin.readline().startswith("clock 0 ")\n'
                       'print(\'{"ev":"eof"}\', flush=True)\n')
    decoder.chmod(0o755)
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as listener:
        address = str(home / 'playback.sock')
        listener.bind(address)
        os.chmod(address, 0o666)
        listener.listen()
        listener.settimeout(5)

        def play(mode, *expected):
            with subprocess.Popen([sys.executable, '-c', client, address, mode, *expected],
                                  user=APP_UID, group=APP_UID, extra_groups=[]) as app:
                conn, _ = listener.accept()
                with conn, subprocess.Popen([sys.executable, '-I', str(broker)], stdin=conn) as helper:
                    conn.close()
                    assert app.wait(timeout=5) == 0, f'{mode} client failed'
                    assert helper.wait(timeout=5) == 0, f'{mode} service failed'

        play('sample', 'ready', 'ended')
        play('recording', 'cache_unavailable')
        play('sample', 'ready', 'ended')

        print('Linux playback entry point passed with an inaccessible camera-media cache', flush=True)

        if len(sys.argv) == 4:
            # Match the MGU's loader path and camera address in this isolated container.
            loader = Path('/lib/ld-linux-x86-64.so.2')
            if not loader.exists():
                loader.symlink_to('/lib64/ld-linux-x86-64.so.2')
            with socket.socket() as device:
                interface = struct.pack('16sH2x4s8x', b'lo:0', socket.AF_INET, socket.inet_aton('192.168.1.254'))
                fcntl.ioctl(device, 0x8916, interface)
            shutil.copyfile(Path(sys.argv[1]).with_name('media_job.py'), home / 'media_job.py')
            shutil.copyfile(sys.argv[2], home / 'fitviewer-media').chmod(0o755)
            clip = Path(sys.argv[3]).read_bytes()
            data.parent.chmod(0o755)
            os.chown(data, APP_UID, APP_UID)

            class Camera(BaseHTTPRequestHandler):
                def do_GET(self):
                    if self.path != '/CARDV/Movie/test.mp4':
                        self.send_error(404)
                        return
                    self.send_response(200)
                    self.send_header('Content-Length', str(len(clip)))
                    self.end_headers()
                    self.wfile.write(clip)

            with HTTPServer(('192.168.1.254', 80), Camera) as camera:
                thread = threading.Thread(target=camera.serve_forever, daemon=True)
                thread.start()
                try:
                    play('recording', 'ready', 'ended')
                    assert not list(data.iterdir()), 'recording cache was not cleared'
                finally:
                    camera.shutdown()
                    thread.join()
            print('Linux recording playback downloaded and demuxed H.264 through the real media job')
