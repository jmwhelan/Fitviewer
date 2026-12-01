"""Acquire camera media with the Fit Viewer app UID, then prepare decoder input."""

import http.client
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


def safe_live(uri):
    pattern = r'rtsp://192\.168\.1\.254(?::([1-9][0-9]{0,4}))?(/[A-Za-z0-9._~/-]+)'
    match = re.fullmatch(pattern, uri) if isinstance(uri, str) and len(uri) < 300 else None
    return bool(match and int(match[1] or 554) <= 65535 and
                all(part not in ('', '.', '..') for part in match[2][1:].split('/')))


def download(path, output, connection=http.client.HTTPConnection):
    if not safe_recording(path):
        raise ValueError('unsupported recording path')
    http = connection(HOST, timeout=5)
    began = time.monotonic()
    try:
        http.request('GET', path, headers={'Accept-Encoding': 'identity'})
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


def recording_active(connection=http.client.HTTPConnection):
    http = connection(HOST, timeout=1.5)
    try:
        http.request('GET', '/?custom=1&cmd=3014', headers={'Accept-Encoding': 'identity'})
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


def live(address, directory, media):
    if not safe_live(address) or not recording_active():
        return 4
    if shutil.disk_usage(directory).free < MIN_FREE + MAX_RECORDING:
        return 5

    def confirm():
        stamp = directory / 'recording-confirmed.part'
        stamp.write_text(str(time.monotonic_ns() // 1_000_000), encoding='ascii')
        stamp.replace(directory / 'recording-confirmed')

    confirm()
    child = subprocess.Popen([media, 'live', address, str(directory)], stdin=subprocess.DEVNULL)
    try:
        while child.poll() is None:
            time.sleep(1)
            if not recording_active():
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
    kind, target, directory = sys.argv[1:]
    directory = Path(directory)
    media = str(Path(__file__).with_name('fitviewer-media'))
    try:
        if kind == 'live':
            return live(target, directory, media)
        if kind == 'recording':
            source = directory / 'recording'
            download(target, source)
            os.execv(media, [media, kind, str(source), str(directory)])
    except OverflowError:
        return 5
    except (OSError, ValueError, http.client.HTTPException):
        return 2
    return 2


if __name__ == '__main__':
    raise SystemExit(main())
