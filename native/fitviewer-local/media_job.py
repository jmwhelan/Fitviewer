"""Acquire camera media with the Fit Viewer app UID, then prepare decoder input."""

import http.client
import ipaddress
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.parse
import xml.etree.ElementTree as ET
from pathlib import Path


HOST = '192.168.1.254'
MAX_RECORDING = 256 * 1024 * 1024
MIN_FREE = 128 * 1024 * 1024


def safe_recording(path):
    if not isinstance(path, str) or len(path) > 2048:
        return False
    parts = path.split('/')
    if len(parts) < 4 or parts[0] or parts[1].upper() not in ('CARDV', 'NOVATEK', 'DCIM'):
        return False
    for part in parts[1:]:
        try:
            decoded = urllib.parse.unquote(part, errors='strict')
        except UnicodeError:
            return False
        if not decoded or decoded != decoded.strip() or decoded.endswith('.') or re.search(
                r'[\\/<>:"|?*%#\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]', decoded):
            return False
        if urllib.parse.quote(decoded, safe="!~*'()-._") != part:
            return False
    return parts[-1].lower().endswith(('.mp4', '.mov', '.ts'))


def camera_address(value, scheme):
    pattern = scheme + r'://([0-9.]+)(?::([1-9][0-9]{0,4}))?(/[A-Za-z0-9._~/-]*)'
    match = re.fullmatch(pattern, value) if isinstance(value, str) and len(value) <= 280 else None
    if not match or int(match[2] or 1) > 65535:
        raise ValueError('invalid camera address')
    ipaddress.IPv4Address(match[1])
    parts = match[3][1:].split('/')
    if any(part in ('.', '..') or (not part and i < len(parts) - 1) for i, part in enumerate(parts)):
        raise ValueError('invalid camera address path')
    return match[1], int(match[2] or (80 if scheme == 'http' else 554)), match[3]


def camera_config(raw=None):
    values = {'apiUrl': 'http://' + HOST + '/', 'recordingsUrl': '', 'streamUrl': '', 'fallbackUrl': ''}
    if raw is not None:
        if not isinstance(raw, dict) or set(raw) != set(values):
            raise ValueError('invalid camera configuration')
        values.update(raw)
    api = camera_address(values['apiUrl'], 'http')
    for key in ('recordingsUrl', 'streamUrl', 'fallbackUrl'):
        value = values[key]
        if not isinstance(value, str):
            raise ValueError('invalid camera configuration')
        if value:
            parsed = camera_address(value, 'http' if key == 'recordingsUrl' else 'rtsp')
            if parsed[0] != api[0] or (key != 'recordingsUrl' and parsed[2].endswith('/')):
                raise ValueError('cross-camera address or invalid stream path')
    if values['recordingsUrl'] and not values['recordingsUrl'].endswith('/'):
        raise ValueError('invalid recording base')
    return values


def safe_live(uri, config=None):
    try:
        host, _, path = camera_address(uri, 'rtsp')
        api = camera_address(camera_config(config)['apiUrl'], 'http')
        return host == api[0] and not path.endswith('/')
    except (ValueError, TypeError):
        return False


def http_target(config, recording=False):
    values = camera_config(config)
    host, port, api_path = camera_address(values['apiUrl'], 'http')
    if recording:
        return camera_address(values['recordingsUrl'] or 'http://' + host +
                              (':' + str(port) if port != 80 else '') + '/', 'http')
    return host, port, api_path


def download(path, output, connection=http.client.HTTPConnection, config=None):
    if not safe_recording(path):
        raise ValueError('unsupported recording path')
    host, port, prefix = http_target(config, recording=True)
    http = connection(host + (':' + str(port) if port != 80 else ''), timeout=5)
    began = time.monotonic()
    try:
        http.request('GET', prefix.rstrip('/') + path, headers={'Accept-Encoding': 'identity'})
        response = http.getresponse()
        if response.status != 200 or response.getheader('Content-Encoding', 'identity') != 'identity':
            raise ValueError('unexpected recording response')
        header = response.getheader('Content-Length')
        if header is not None and (not header.isascii() or not header.isdigit() or len(header) > 10):
            raise ValueError('invalid recording size')
        size = int(header) if header is not None else None
        if size is not None and not 0 < size <= MAX_RECORDING:
            raise OverflowError('recording size')
        free = shutil.disk_usage(output.parent).free
        if free < MIN_FREE + 2 * (size if size is not None else MAX_RECORDING):
            raise OverflowError('cache free space')
        with output.open('xb') as target:
            received = 0
            while True:
                if time.monotonic() - began > 90:
                    raise TimeoutError()
                chunk = response.read(128 * 1024)
                if not chunk:
                    break
                received += len(chunk)
                if received > MAX_RECORDING or shutil.disk_usage(output.parent).free < MIN_FREE:
                    raise OverflowError('recording size')
                target.write(chunk)
            if not received or (size is not None and received != size):
                raise ValueError('incomplete recording')
    finally:
        http.close()


def recording_active(connection=http.client.HTTPConnection, config=None):
    host, port, api_path = http_target(config)
    http = connection(host + (':' + str(port) if port != 80 else ''), timeout=1.5)
    try:
        http.request('GET', api_path + '?custom=1&cmd=3014', headers={'Accept-Encoding': 'identity'})
        response = http.getresponse()
        if response.status != 200 or response.getheader('Content-Encoding', 'identity') != 'identity':
            return False
        data = response.read(65537)
        if len(data) > 65536 or b'<!' in data or b'\0' in data:
            return False
        root = ET.fromstring(data)
        if root.tag.upper() != 'FUNCTION':
            return False
        values = []
        items = list(root)
        for i, command in enumerate(items):
            if command.tag.upper() == 'CMD' and (command.text or '').strip() == '2016':
                if i + 1 >= len(items):
                    return False
                status = items[i + 1]
                if status.tag.upper() != 'STATUS' or len(status):
                    return False
                values.append((status.text or '').strip())
        return values == ['1']
    except (OSError, ValueError, ET.ParseError, http.client.HTTPException):
        return False
    finally:
        http.close()


def live(address, directory, media, config=None):
    if not safe_live(address, config) or not recording_active(config=config):
        return 4
    if shutil.disk_usage(directory).free < MIN_FREE + MAX_RECORDING:
        return 5

    def confirm():
        stamp = directory / 'recording-confirmed.part'
        stamp.write_text(str(time.monotonic_ns() // 1_000_000), encoding='ascii')
        stamp.replace(directory / 'recording-confirmed')

    confirm()
    host = http_target(config)[0]
    child = subprocess.Popen([media, 'live', address, str(directory), host], stdin=subprocess.DEVNULL)
    try:
        while child.poll() is None:
            time.sleep(1)
            if not recording_active(config=config):
                return 4
            confirm()
        return child.returncode
    finally:
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=0.4)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


def main():
    kind, target, directory = sys.argv[1:4]
    directory = Path(directory)
    media = str(Path(__file__).with_name('fitviewer-media'))
    try:
        config = camera_config(json.loads(sys.argv[4]) if len(sys.argv) == 5 else None)
        if kind == 'live':
            return live(target, directory, media, config)
        if kind == 'recording':
            source = directory / 'recording'
            download(target, source, config=config)
            os.execv(media, [media, kind, str(source), str(directory)])
    except OverflowError:
        return 5
    except (OSError, ValueError, http.client.HTTPException):
        return 2
    return 2


if __name__ == '__main__':
    raise SystemExit(main())
