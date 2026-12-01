"""Relay only explicit, parked joins of saved Wi-Fi networks to MGU Uplink."""

import json
import os
import runpy
import socket
import stat
import struct
import time
import unicodedata
from pathlib import Path


STATUS = '/run/mgu-uplink/status.json'
UPLINK = '/run/mgu-uplink/ctl.sock'
MAX_LINE = 2048
JOIN_MS = 30000
EVIDENCE = {'selector', 'selectorMs', 'speed', 'speedMs'}


def ssid(value):
    if not isinstance(value, str) or not value:
        return None
    if any(unicodedata.category(c).startswith('C') for c in value) or len(value.encode('utf-8')) > 32:
        return None
    return value


def read_wifi(path=STATUS):
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as file:
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
            raise ValueError('untrusted uplink status')
        body = file.read(65537)
    if len(body) > 65536:
        raise ValueError('oversized uplink status')
    document = json.loads(body)
    wifi = document.get('wifi') if isinstance(document, dict) else None
    if not isinstance(wifi, dict) or not isinstance(wifi.get('saved'), list):
        raise ValueError('Wi-Fi status unavailable')
    return wifi


def exchange(conn, value):
    conn.sendall((json.dumps(value, ensure_ascii=True) + '\n').encode('ascii'))


def receive(conn):
    # One request per connection. Bound both the line and the total read time.
    end = time.monotonic() + 1.5
    data = bytearray()
    while len(data) < MAX_LINE:
        remaining = end - time.monotonic()
        if remaining <= 0:
            raise TimeoutError()
        conn.settimeout(remaining)
        chunk = conn.recv(MAX_LINE - len(data))
        if not chunk:
            break
        data.extend(chunk)
        if b'\n' in data:
            line, rest = data.split(b'\n', 1)
            if rest:
                raise ValueError('unexpected data')
            value = json.loads(line)
            if isinstance(value, dict):
                return value
            break
    raise ValueError('invalid request')


def join(network):
    info = os.lstat(UPLINK)
    if not stat.S_ISSOCK(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o077:
        raise ValueError('untrusted uplink socket')
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
        conn.settimeout(1)
        conn.connect(UPLINK)
        exchange(conn, {'op': 'wifi-connect', 'ssid': network})
        return receive(conn).get('ok') is True


class Switcher:
    def __init__(self, now, valid, read=read_wifi, relay=join):
        self.now, self.valid, self.read, self.relay = now, valid, read, relay
        self.previous = self.camera = self.target = None
        self.deadline = 0
        self.outcome = None

    def snapshot(self):
        try:
            wifi = self.read()
        except (OSError, ValueError, RecursionError):
            return {'code': 'unavailable'}
        saved = {network for value in wifi['saved'] if (network := ssid(value))}
        link = wifi.get('link')
        current = ssid(wifi.get('ssid')) if link in ('connected', 'online') else None
        joining = ssid(wifi.get('ssid')) if link == 'connecting' else None
        if self.target and current == self.target:
            if current == self.previous:
                self.previous = self.camera = None
            self.target = None
            self.outcome = 'joined'
        elif self.target and self.now() >= self.deadline:
            self.target = None
            self.outcome = 'timeout'
        blocked = None
        if wifi.get('paused') in ('carplay', 'android-auto'):
            blocked = 'projection'
        elif wifi.get('enabled') is not True or link in ('off', 'unavailable', 'failed'):
            blocked = 'unavailable'
        return {'code': 'ok', 'current': current, 'currentSaved': current in saved,
                'joining': joining, 'saved': saved, 'previous': self.previous,
                'camera': self.camera, 'target': self.target, 'outcome': self.outcome, 'blocked': blocked}

    def handle(self, request):
        op = request.get('op')
        if op == 'status' and set(request) == {'op'}:
            view = self.snapshot()
            view.pop('saved', None)
            return view
        if op not in ('connect', 'restore') or not self.valid(request, self.now()):
            return {'code': 'park' if op in ('connect', 'restore') else 'invalid'}
        expected_keys = EVIDENCE | ({'op', 'camera', 'current'} if op == 'connect' else {'op'})
        if set(request) != expected_keys:
            return {'code': 'invalid'}
        view = self.snapshot()
        if view['code'] != 'ok' or view['blocked']:
            return {'code': view.get('blocked') or view['code']}
        if self.target:
            return {'code': 'busy'}
        current, joining, saved = view['current'], view['joining'], view['saved']
        original = (self.previous, self.camera)
        if op == 'connect':
            camera = ssid(request['camera'])
            if camera not in saved:
                return {'code': 'camera_unsaved'}
            if current != ssid(request['current']) or current not in saved:
                return {'code': 'network_changed'}
            if current == camera:
                return {'code': 'already'}
            target = camera
        else:
            if self.previous is None or self.previous not in saved:
                return {'code': 'no_previous'}
            if current == self.previous:
                self.previous = self.camera = None
                self.outcome = None
                return {'code': 'already'}
            if (current and current != self.camera) or (joining and joining != self.camera):
                return {'code': 'network_changed'}
            target = self.previous
        if not self.valid(request, self.now()):
            return {'code': 'park'}
        if op == 'connect':
            self.previous, self.camera = current, camera
        self.target, self.deadline, self.outcome = target, self.now() + JOIN_MS, None
        try:
            if self.relay(target):
                return {'code': 'requested'}
        except (OSError, ValueError, RecursionError):
            # An acknowledgement may be lost after the uplink accepted the join.
            # Keep the return network and let the app observe the actual result.
            return {'code': 'uncertain'}
        self.previous, self.camera = original
        self.target, self.outcome = None, None
        return {'code': 'rejected'}


def serve_client(conn, identity, switcher):
    try:
        _, uid, _ = struct.unpack('3i', conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
        if uid == identity():
            exchange(conn, switcher.handle(receive(conn)))
    except (OSError, ValueError, RecursionError):
        pass


def main():
    if os.environ.get('LISTEN_PID') != str(os.getpid()) or os.environ.get('LISTEN_FDS') != '1':
        raise SystemExit('Fit Viewer Wi-Fi requires its systemd socket')
    broker = runpy.run_path(str(Path(__file__).with_name('broker.py')))
    switcher = Switcher(broker['mono_ms'], broker['valid_evidence'])
    with socket.socket(fileno=3) as listener:
        while True:
            conn, _ = listener.accept()
            with conn:
                serve_client(conn, lambda: broker['app_uid'](broker['APP_ROOT']), switcher)


if __name__ == '__main__':
    main()
