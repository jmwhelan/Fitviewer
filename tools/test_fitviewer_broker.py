"""Exercise the local playback broker against a simulated decoder and socket."""

import importlib.util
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


class BrokerTest(unittest.TestCase):
    def test_evidence(self):
        good = {'selector': 'P', 'speed': 0, 'selectorMs': 9900, 'speedMs': 9950}
        self.assertTrue(broker.valid_evidence(good, 10000))
        for patch in ({'selector': 'N'}, {'selector': 'NP'}, {'speed': 1}, {'speed': False},
                      {'speedMs': 10001}, {'selectorMs': 7499}, {'selectorMs': None}):
            self.assertFalse(broker.valid_evidence(dict(good, **patch), 10000))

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
                        broker.serve(service, str(decoder), d, str(frame))
                except Exception as exc:
                    errors.append(exc)
            worker = threading.Thread(target=server, daemon=True)
            worker.start()
            client.settimeout(3)
            with client:
                with client.makefile('rb') as incoming:
                    def send(op, **extra):
                        at = broker.mono_ms()
                        msg = dict(op=op, selector='P', selectorMs=at, speed=0, speedMs=at)
                        msg.update(extra)
                        client.sendall((json.dumps(msg) + '\n').encode())
                    def event():
                        return json.loads(incoming.readline())['event']
                    if case == 'refuse':
                        send('start', selector='N')
                        self.assertEqual(event(), 'locked')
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
                        else:
                            client.shutdown(socket.SHUT_RDWR)
            worker.join(3)
            self.assertFalse(worker.is_alive())
            self.assertEqual(errors, [])
            if case == 'refuse':
                self.assertFalse(commands.exists())
            elif case == 'finish':
                written = commands.read_text().splitlines()
                self.assertTrue(written[0].startswith('clock 0 '))
                self.assertEqual(written[1:], ['pause', 'resume'])

    def test_session_lifecycle(self):
        for case in ('refuse', 'finish', 'lock', 'silence', 'disconnect'):
            with self.subTest(case=case):
                self.exercise(case)


if __name__ == '__main__':
    unittest.main()
