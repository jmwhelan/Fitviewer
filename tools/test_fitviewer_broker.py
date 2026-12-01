"""Exercise the local playback broker against a simulated decoder and socket."""

import importlib.util
import io
import json
import os
from pathlib import Path
import socket
import struct
import sys
import tempfile
import threading
import unittest


ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('broker', ROOT / 'native/fitviewer-local/broker.py')
broker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(broker)
media_spec = importlib.util.spec_from_file_location('media_job', ROOT / 'native/fitviewer-local/media_job.py')
media_job = importlib.util.module_from_spec(media_spec)
media_spec.loader.exec_module(media_job)


class BrokerTest(unittest.TestCase):
    def test_evidence(self):
        good = {'selector': 'P', 'speed': 0, 'selectorMs': 9900, 'speedMs': 9950}
        self.assertTrue(broker.valid_evidence(good, 10000))
        for patch in ({'selector': 'N'}, {'selector': 'NP'}, {'speed': 1}, {'speed': False},
                      {'speedMs': 10001}, {'selectorMs': 7499}, {'selectorMs': None}):
            self.assertFalse(broker.valid_evidence(dict(good, **patch), 10000))

    def test_passenger_authorization(self):
        grant = 'a' * 24
        at = 10000
        proof = {'passengerSession': grant, 'passengerMs': at - 1}
        self.assertEqual(broker.playback_authorization(proof, at), (grant, at - 1 + broker.HEARTBEAT_MS))
        self.assertFalse(broker.valid_evidence(proof, at))
        for patch in ({'passengerSession': grant[:-1]}, {'passengerSession': 'g' * 24},
                      {'passengerMs': True}, {'passengerMs': at + 1},
                      {'passengerMs': at - broker.HEARTBEAT_MS}, {'selector': 'P'}):
            self.assertIsNone(broker.playback_authorization(dict(proof, **patch), at))

    def test_blanking_renderer_descriptor(self):
        with tempfile.TemporaryDirectory() as d:
            frame = Path(d) / 'video'
            size = 640 * 360 * 3 // 2
            frame.write_bytes(broker.HEADER.pack(0x4656474d, 1, 640, 360, 7, 0, 3, 1, 0, 0, *[0] * 6)
                              + bytes([200]) * size * 3)
            with frame.open('rb') as renderer:
                broker.blank_frame(frame)
                self.assertFalse(frame.exists())
                hdr = broker.HEADER.unpack(renderer.read(broker.HEADER.size))
                self.assertEqual(hdr[4:6], (8, 1))
                renderer.seek(broker.HEADER.size + size)
                self.assertEqual(renderer.read(size), bytes([16]) * (640 * 360) + bytes([128]) * (640 * 180))

    def exercise(self, case):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            decoder = root / 'fake-decoder'
            frame = root / 'frame'
            commands = root / 'commands'
            fake_job = root / 'fake_job.py'
            fake_job.write_text('import sys, time\n'
                                'from pathlib import Path\n'
                                'if sys.argv[1] == "live":\n'
                                '    if not sys.argv[2].endswith("/stale"): sys.exit(4)\n'
                                '    proof = Path(sys.argv[3], "recording-confirmed")\n'
                                '    proof.write_text(str(time.monotonic_ns() // 1000000))\n'
                                '    Path(sys.argv[3], "index.bin").write_bytes(bytes(16) + bytes([12, 0, 0, 0]))\n'
                                '    time.sleep(0.3)\n'
                                '    fresh = proof.with_suffix(".part")\n'
                                '    fresh.write_text(str(time.monotonic_ns() // 1000000 - 5000))\n'
                                '    fresh.replace(proof)\n'
                                '    time.sleep(10)\n'
                                'Path(sys.argv[3], "video.h264").write_bytes(b"prepare")\n')
            decoder.write_text(f'#!{sys.executable}\n'
                               'import json, sys\n'
                               f'with open({str(commands)!r}, "w", buffering=1) as log:\n'
                               '    print(json.dumps({"ev": "ready"}), flush=True)\n'
                               '    for line in sys.stdin:\n'
                               '        log.write(line)\n'
                               '        if line == "resume\\n":\n'
                               '            print(json.dumps({"ev": "eof"}), flush=True)\n')
            decoder.chmod(0o700)
            service, client = socket.socketpair()
            errors = []
            def server():
                try:
                    with service:
                        broker.serve(service, str(decoder), d, str(frame), str(fake_job), root)
                except Exception as exc:
                    errors.append(exc)
            worker = threading.Thread(target=server, daemon=True)
            worker.start()
            client.settimeout(3)
            with client:
                with client.makefile('rb') as incoming:
                    def send(op, grant=None, **extra):
                        at = broker.mono_ms()
                        if grant:
                            msg = dict(op=op, passengerSession=grant, passengerMs=at)
                        else:
                            msg = dict(op=op, selector='P', selectorMs=at, speed=0, speedMs=at)
                        msg.update(extra)
                        client.sendall((json.dumps(msg) + '\n').encode())
                    def event():
                        return json.loads(incoming.readline())['event']
                    if case == 'refuse':
                        send('start', selector='N')
                        self.assertEqual(event(), 'locked')
                    elif case == 'recording_unconfirmed':
                        send('start', mode='live', target='rtsp://192.168.1.254/xxx.mov')
                        self.assertEqual(event(), 'recording_unconfirmed')
                    elif case == 'live_stale':
                        send('start', mode='live', target='rtsp://192.168.1.254/stale')
                        self.assertEqual(event(), 'ready')
                        self.assertEqual(event(), 'recording_unconfirmed')
                    else:
                        if case.startswith('passenger_'):
                            send('start', grant='a' * 24)
                        elif case == 'recording':
                            send('start', mode='recording', target='/CARDV/Movie/a.mp4')
                        else:
                            send('start')
                        self.assertEqual(event(), 'ready')
                        if case == 'finish':
                            send('pause')
                            self.assertEqual(event(), 'paused')
                            send('resume')
                            self.assertEqual(event(), 'resumed')
                            self.assertEqual(event(), 'ended')
                        elif case == 'lock':
                            send('lease', selector='N')
                            self.assertEqual(event(), 'locked')
                        elif case == 'silence':
                            self.assertEqual(event(), 'locked')
                        elif case == 'passenger_revoked':
                            send('pause', grant='a' * 24)
                            self.assertEqual(event(), 'paused')
                            send('lease', grant='b' * 24)
                            self.assertEqual(event(), 'locked')
                        elif case == 'passenger_switch_to_park':
                            send('lease')
                            self.assertEqual(event(), 'locked')
                        elif case == 'passenger_silence':
                            self.assertEqual(event(), 'locked')
                        elif case == 'park_switch_to_passenger':
                            send('lease', grant='a' * 24)
                            self.assertEqual(event(), 'locked')
                        else:
                            client.shutdown(socket.SHUT_RDWR)
            worker.join(3)
            self.assertFalse(worker.is_alive())
            self.assertEqual(errors, [])
            self.assertEqual(list(root.glob('fitviewer-media-*')), [])
            if case == 'refuse':
                self.assertFalse(commands.exists())
            elif case == 'finish':
                written = commands.read_text().splitlines()
                self.assertTrue(written[0].startswith('clock 0 '))
                self.assertEqual(written[1:], ['pause', 'resume'])

    def test_session_lifecycle(self):
        for case in ('refuse', 'finish', 'lock', 'silence', 'disconnect', 'recording', 'recording_unconfirmed', 'live_stale',
                     'passenger_revoked', 'passenger_switch_to_park', 'passenger_silence', 'park_switch_to_passenger'):
            with self.subTest(case=case):
                self.exercise(case)

    def test_camera_download_and_recording_status(self):
        def response(data, status=200, headers=None, request_path=None):
            class Response(io.BytesIO):
                def getheader(self, name, default=None):
                    return (headers or {}).get(name, default)
            class Connection:
                def __init__(conn, host, timeout):
                    self.assertEqual(host, media_job.HOST)
                def request(conn, method, path, **kwargs):
                    self.assertEqual(method, 'GET')
                    if request_path is not None:
                        self.assertEqual(path, request_path)
                def getresponse(conn):
                    result = Response(data)
                    result.status = status
                    return result
                def close(conn):
                    pass
            return Connection
        path = '/CARDV/Movie/test%20clip.mp4'
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / 'clip'
            media_job.download(path, output, response(b'clip', headers={'Content-Length': '4'}, request_path=path))
            self.assertEqual(output.read_bytes(), b'clip')
            with self.assertRaises(ValueError):
                media_job.download(path, output, response(b'', status=302))
        for path in ('/CARDV/Movie/%2E%2E/a.mp4', '/CARDV/Movie/a%2fb.mp4', 'http://elsewhere/a.mp4',
                     '/CARDV/Movie/a.mp4?play=1', '/CARDV/Movie/a.tmp'):
            self.assertFalse(media_job.safe_recording(path))
        self.assertTrue(media_job.safe_live('rtsp://192.168.1.254:554/xxx.mov'))
        self.assertFalse(media_job.safe_live('rtsp://192.168.1.250/xxx.mov'))
        result = response(b'<Function><Cmd>2016</Cmd><Status>1</Status></Function>',
                          request_path='/?custom=1&cmd=3014')
        self.assertTrue(media_job.recording_active(result))
        for xml in (b'<Function><Cmd>2016</Cmd><Status>0</Status></Function>',
                    b'<Function><Cmd>2016</Cmd><Status>1</Status><Cmd>2016</Cmd></Function>',
                    b'<Function><Cmd>3014</Cmd><Status>0</Status></Function>',
                    b'<!DOCTYPE Function><Function><Cmd>2016</Cmd><Status>1</Status></Function>'):
            self.assertFalse(media_job.recording_active(response(xml)))


if __name__ == '__main__':
    unittest.main()
