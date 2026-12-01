"""Run inside a disposable Linux container as root."""

import json
import os
import pathlib
import signal
import socket
import subprocess
import sys
import threading

if not sys.platform.startswith('linux') or not pathlib.Path('/.dockerenv').is_file() or os.getuid() != 0:
    raise SystemExit('Run this test as root inside a disposable Linux Docker container.')

root = pathlib.Path('/var/opt/public/oap/oap_12201/security')
root.mkdir(parents=True)
(root / 'uids.txt').write_text('13001=fitviewer_dashcam\n13002=other_app\n')
uplink_dir = pathlib.Path('/run/mgu-uplink')
uplink_dir.mkdir()
status_file = uplink_dir / 'status.json'


def state(network):
    draft = uplink_dir / 'draft.json'
    wifi = {'enabled': True, 'link': 'connected', 'ssid': network, 'saved': ['Usual', 'Dashcam']}
    draft.write_text(json.dumps({'wifi': wifi}))
    draft.replace(status_file)


state('Usual')
app_socket = '/run/fitviewer-wifi.sock'
listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
listener.bind(app_socket)
os.chmod(app_socket, 0o666)  # Isolate the peer-UID test from the filesystem group restriction.
listener.listen()
pid = os.fork()
if pid == 0:
    os.dup2(listener.fileno(), 3, inheritable=True)
    if listener.fileno() != 3:
        listener.close()
    os.execve(sys.executable, [sys.executable, '-I', '/code/wifi_control.py'],
              dict(os.environ, LISTEN_PID=str(os.getpid()), LISTEN_FDS='1'))
listener.close()
with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as uplink:
    control_path = str(uplink_dir / 'ctl.sock')
    uplink.bind(control_path)
    os.chmod(control_path, 0o600)
    uplink.listen()
    seen = []

    def fake_uplink():
        for _ in range(2):
            conn, _ = uplink.accept()
            with conn:
                req = json.loads(conn.makefile('rb').readline())
                seen.append(req)
                state(req['ssid'])
                conn.sendall(b'{"ok":true}\n')

    thread = threading.Thread(target=fake_uplink, daemon=True)
    thread.start()
    request_program = r"""
import json, os, socket, sys, time
uid = int(sys.argv[1])
os.setgid(uid)
os.setuid(uid)
with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
    sock.settimeout(5)
    sock.connect('/run/fitviewer-wifi.sock')
    req = json.loads(sys.argv[2])
    at = int(time.monotonic() * 1000)
    if req['op'] != 'status':
        req.update(selector='P', selectorMs=at, speed=0, speedMs=at)
    sock.sendall((json.dumps(req) + '\n').encode())
    try:
        reply = sock.makefile('rb').readline()
    except ConnectionResetError:
        reply = b''
    print(reply.decode() if reply else '{}')
"""

    def app(uid, op, **extra):
        req = dict(extra, op=op)
        return json.loads(subprocess.check_output([sys.executable, '-c', request_program, str(uid), json.dumps(req)]))

    try:
        assert app(13002, 'connect', camera='Dashcam', current='Usual') == {}
        assert app(13001, 'status')['current'] == 'Usual'
        assert app(13001, 'connect', camera='Dashcam', current='Usual')['code'] == 'requested'
        result = app(13001, 'status')
        assert result['current'] == 'Dashcam' and result['previous'] == 'Usual', result
        assert app(13001, 'restore')['code'] == 'requested'
        result = app(13001, 'status')
        assert result['current'] == 'Usual' and result['previous'] is None, result
        assert seen == [{'op': 'wifi-connect', 'ssid': 'Dashcam'}, {'op': 'wifi-connect', 'ssid': 'Usual'}], seen
        print('Linux socket activation, peer UID, saved-network join and explicit return passed')
    finally:
        os.kill(pid, signal.SIGTERM)
        os.waitpid(pid, 0)
