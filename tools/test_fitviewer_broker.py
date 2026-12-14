"""Exercise the local playback broker against a simulated decoder and socket."""

import importlib.util
import io
import errno
import fcntl
import subprocess
import json
import os
from pathlib import Path
import socket
import struct
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch, Mock
from contextlib import nullcontext


ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('broker', ROOT / 'native/fitviewer-local/broker.py')
broker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(broker)
media_spec = importlib.util.spec_from_file_location('media_job', ROOT / 'native/fitviewer-local/media_job.py')
media_job = importlib.util.module_from_spec(media_spec)
media_spec.loader.exec_module(media_job)


class BrokerTest(unittest.TestCase):
    def test_consumer_feedback_file(self):
        with tempfile.TemporaryDirectory() as d:
            fd = broker.open_consumer(d, 0)
            try:
                path = Path(d) / 'consumer.bin'
                inode = path.stat().st_ino
                for offset in (0, 1048576, 400000000):
                    # Once reserved, updates must allocate/open no new file.
                    with patch.object(broker.os, 'open', side_effect=OSError(errno.EDQUOT, 'quota')):
                        self.assertTrue(broker.write_consumer(fd, offset, 12345))
                    self.assertEqual(path.read_bytes(), struct.pack('<QQQ', offset, 12345, 0))
                    self.assertEqual(path.stat().st_ino, inode)
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
                with path.open('rb') as reader:
                    fcntl.flock(reader.fileno(), fcntl.LOCK_SH)
                    self.assertFalse(broker.write_consumer(fd, 0, 0))
                    fcntl.flock(reader.fileno(), fcntl.LOCK_UN)
                self.assertTrue(broker.write_consumer(fd, 0, 0))
            finally:
                os.close(fd)
            victim = Path(d) / 'unrelated'
            victim.write_bytes(b'preserve'); path.unlink(); path.symlink_to(victim)
            with self.assertRaises(OSError):
                broker.open_consumer(d, 0)
            self.assertEqual(victim.read_bytes(), b'preserve')

    def test_decoder_exit_diagnostics(self):
        for status in (0, 4, 70, -9, -11):
            child = Mock(); child.wait.return_value = status
            diagnostic = broker.decoder_diagnostic(child)
            self.assertEqual(diagnostic['detail'], 'worker_exit')
            self.assertEqual(diagnostic['workerSignal' if status < 0 else 'workerExit'], abs(status))
        child.wait.side_effect = subprocess.TimeoutExpired('decoder', 0.1)
        self.assertEqual(broker.decoder_diagnostic(child), {'stage':'worker','detail':'worker_exit'})

    def test_initial_space_guard(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(media_job.sys, 'argv', ['media_job.py','recording','/CARDV/Movie/test.mp4',tmp]), \
                patch.object(media_job.shutil, 'disk_usage', return_value=Mock(free=1)), patch.object(media_job.os, 'execv') as execute:
            self.assertEqual(media_job.main(), 52)
            execute.assert_not_called()
            self.assertEqual(json.loads((Path(tmp)/'media-diagnostic.json').read_text()), {'stage':'configuration','detail':'size_or_space'})

    def test_sequence(self):
        self.assertTrue(broker.valid_sequence(1, 0))
        self.assertTrue(broker.valid_sequence(2, 1))
        for value in (None, True, '1', 0, -1, 2, 2147483648):
            self.assertFalse(broker.valid_sequence(value, 0))
        self.assertFalse(broker.valid_sequence(1, 1))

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
            fake_job.write_text('import sys, time, json, os, signal\n'
                                'from pathlib import Path\n'
                                'if sys.argv[2].endswith("/guard.mp4"):\n'
                                '    Path(sys.argv[3], "media-diagnostic.json").write_text(json.dumps({"stage":"prepare","detail":"size_or_space"}))\n'
                                '    sys.exit(44)\n'
                                'if sys.argv[1] == "recording" and sys.argv[2].endswith(("/exit.mp4", "/signal.mp4")):\n'
                                '    Path(sys.argv[3], "media-diagnostic.json").write_text(json.dumps({"stage": "download", "detail": "checking_space"}))\n'
                                '    if sys.argv[2].endswith("/signal.mp4"): os.kill(os.getpid(), signal.SIGKILL)\n'
                                '    sys.exit(7)\n'
                                f'parent_clock = {broker.mono_ms()}\n'
                                'origin = time.monotonic_ns() // 1000000\n'
                                'def clock(): return parent_clock + time.monotonic_ns() // 1000000 - origin\n'
                                'if sys.argv[1] == "live":\n'
                                '    if not sys.argv[2].endswith("/stale"): sys.exit(4)\n'
                                '    proof = Path(sys.argv[3], "recording-confirmed")\n'
                                '    proof.write_text(str(clock()))\n'
                                '    Path(sys.argv[3], "index.bin").write_bytes(bytes(16) + bytes([12, 0, 0, 0]))\n'
                                '    due = time.monotonic() + 2\n'
                                '    while not Path(sys.argv[3], \"decoder-started\").exists() and time.monotonic() < due: time.sleep(0.01)\n'
                                '    time.sleep(0.2)\n'
                                '    fresh = proof.with_suffix(".part")\n'
                                '    fresh.write_text(str(clock() - 5000))\n'
                                '    fresh.replace(proof)\n'
                                '    time.sleep(10)\n'
                                'Path(sys.argv[3], "video.h264.part").write_bytes(b"prepare")\n'
                                'Path(sys.argv[3], "index.bin").write_bytes(bytes(16) + bytes([12, 0, 0, 0]))\n'
                                'due = time.monotonic() + 2\n'
                                'while not Path(sys.argv[3], "decoder-started").exists() and time.monotonic() < due: time.sleep(0.01)\n'
                                'assert Path(sys.argv[3], "decoder-started").exists(), "decoder waited for full recording"\n'
                                'Path(sys.argv[3], "video.h264.part").rename(Path(sys.argv[3], "video.h264"))\n')
            decoder.write_text(f'#!{sys.executable}\n'
                               'import json, sys\n'
                               'from pathlib import Path\n'
                               f'with open({str(commands)!r}, "w", buffering=1) as log:\n'
                               '    print(json.dumps({"ev": "ready"}), flush=True)\n'
                               f'    if {case!r} in (\"feedback_quota\",\"stalled\"): print(json.dumps({{\"ev\":\"stats\",\"decoded\":2,\"shown\":1,\"pos_ms\":9000,\"shown_ms\":0,\"private\":\"PRIVATE\"}}),flush=True)\n'
                               '    print(json.dumps({\"ev\": \"consumed\", \"offset\": 0}), flush=True)\n'
                               '    Path(sys.argv[2], \"decoder-started\").touch()\n'
                               '    for line in sys.stdin:\n'
                               '        log.write(line)\n'
                               f'        if {case!r} in ("decoder_exit", "decoder_signal") and line == "play\\n":\n'
                               f'            if {case!r} == "decoder_signal":\n'
                               '                import os, signal; os.kill(os.getpid(), signal.SIGKILL)\n'
                               '            print(json.dumps({"ev":"error","msg":"PRIVATE decoder detail"}),flush=True)\n'
                               '            sys.exit(4)\n'
                               '        if line == "resume\\n":\n'
                               '            print(json.dumps({"ev": "eof"}), flush=True)\n')
            decoder.chmod(0o700)
            service, client = socket.socketpair()
            errors = []
            def server():
                try:
                    with service, patch.object(broker, 'STALL_MS', 200 if case in ('stalled', 'paused_stall') else broker.STALL_MS), (patch.object(broker, 'write_consumer', side_effect=OSError(errno.EDQUOT, 'PRIVATE')) if case == 'feedback_quota' else nullcontext()):
                        broker.serve(service, str(decoder), d, str(frame), str(fake_job), root)
                except Exception as exc:
                    errors.append(exc)
            worker = threading.Thread(target=server, daemon=True)
            worker.start()
            client.settimeout(3)
            with client:
                with client.makefile('rb') as incoming:
                    sequence = 0
                    def send(op, **extra):
                        nonlocal sequence
                        sequence += 1
                        msg = dict(op=op, sequence=sequence)
                        msg.update(extra)
                        client.sendall((json.dumps(msg) + '\n').encode())
                    def event():
                        reply = json.loads(incoming.readline())
                        if reply['event'] == 'lease_expired':
                            self.assertEqual(reply['reason'], 'protocol_sequence' if case in ('refuse', 'stale') else 'heartbeat_timeout')
                        return reply['event']
                    if case == 'refuse':
                        send('start', sequence=None)
                        self.assertEqual(event(), 'lease_expired')
                    elif case == 'worker_guard':
                        send('start', mode='recording', target='/CARDV/Movie/guard.mp4')
                        while True:
                            reply = json.loads(incoming.readline())
                            if reply['event'] != 'progress': break
                        self.assertEqual(reply['event'], 'too_large')
                        self.assertEqual(reply['diagnostic'], {'stage':'prepare','detail':'size_or_space','workerExit':44})
                    elif case in ('worker_exit', 'worker_signal'):
                        send('start', mode='recording', target='/CARDV/Movie/' + ('exit' if case == 'worker_exit' else 'signal') + '.mp4')
                        while True:
                            reply = json.loads(incoming.readline())
                            if reply['event'] != 'progress': break
                        self.assertEqual(reply['event'], 'media_failed')
                        self.assertEqual(reply['diagnostic']['detail'], 'checking_space')
                        self.assertEqual(reply['diagnostic']['workerExit' if case == 'worker_exit' else 'workerSignal'], 7 if case == 'worker_exit' else 9)
                    elif case == 'recording_unconfirmed':
                        send('start', mode='live', target='rtsp://192.168.1.254/xxx.mov')
                        self.assertEqual(event(), 'recording_unconfirmed')
                    elif case == 'live_stale':
                        send('start', mode='live', target='rtsp://192.168.1.254/stale')
                        self.assertEqual(event(), 'ready')
                        self.assertEqual(event(), 'recording_unconfirmed')
                    else:
                        if case in ('recording', 'feedback', 'feedback_quota', 'stalled', 'paused_stall'):
                            send('start', mode='recording', target='/CARDV/Movie/a.mp4')
                        else:
                            send('start', leaseMs=10**15 if case == 'clock_offset' else -123456)
                        self.assertEqual(event(), 'ready')
                        if case == 'stalled':
                            reply = json.loads(incoming.readline())
                            self.assertEqual(reply['event'], 'media_failed')
                            self.assertEqual(reply['diagnostic']['detail'], 'playback_stalled')
                            self.assertEqual(reply['diagnostic']['shownFrames'], 1)
                            self.assertEqual(reply['diagnostic']['presentedMs'], 0)
                            self.assertNotIn('workerExit', reply['diagnostic'])
                            self.assertNotIn('PRIVATE', json.dumps(reply))
                        elif case in ('decoder_exit', 'decoder_signal', 'feedback_quota'):
                            reply = json.loads(incoming.readline())
                            self.assertEqual(reply['event'], 'media_failed' if case == 'feedback_quota' else 'decoder_failed')
                            expected = {'stage':'worker','detail':'size_or_space'} if case == 'feedback_quota' else dict(stage='worker',detail='worker_exit', **({'workerExit':4} if case == 'decoder_exit' else {'workerSignal':9}))
                            if case == 'feedback_quota': expected.update(decodedFrames=2,shownFrames=1,positionMs=9000,presentedMs=0)
                            self.assertEqual(reply['diagnostic'], expected)
                            self.assertNotIn('PRIVATE', json.dumps(reply))
                        elif case == 'paused_stall':
                            send('pause'); self.assertEqual(event(), 'paused')
                            time.sleep(0.35)
                            send('resume'); self.assertEqual(event(), 'resumed'); self.assertEqual(event(), 'ended')
                        elif case == 'feedback':
                            send('pause')
                            self.assertEqual(event(), 'paused')
                            files = list(root.glob('fitviewer-media-*/consumer.bin'))
                            self.assertEqual(len(files), 1)
                            offset, stamp, presented = struct.unpack('<QQQ', files[0].read_bytes())
                            self.assertEqual(offset, 0)
                            self.assertLess(abs(broker.mono_ms() - stamp), 2000)
                            send('stop')
                        elif case == 'finish':
                            send('pause')
                            self.assertEqual(event(), 'paused')
                            send('resume')
                            self.assertEqual(event(), 'resumed')
                            self.assertEqual(event(), 'ended')
                        elif case == 'stale':
                            send('lease', sequence=1)
                            self.assertEqual(event(), 'lease_expired')
                        elif case == 'delayed':
                            time.sleep(0.95)
                            send('pause')
                            self.assertEqual(event(), 'paused')
                            send('resume')
                            self.assertEqual(event(), 'resumed')
                            self.assertEqual(event(), 'ended')
                        elif case == 'clock_offset':
                            send('pause', leaseMs=-10**15)
                            self.assertEqual(event(), 'paused')
                            send('resume', leaseMs=10**15)
                            self.assertEqual(event(), 'resumed')
                            self.assertEqual(event(), 'ended')
                        elif case == 'silence':
                            self.assertEqual(event(), 'lease_expired')
                        elif case.startswith('signals_'):
                            proofs = {
                                'signals_drive': {'selector': 'D', 'speed': 50},
                                'signals_stale': {'selector': 'P', 'speed': 0, 'selectorMs': 0, 'speedMs': 0},
                                'signals_unknown': {'selector': None, 'speed': None, 'passengerSession': False},
                            }
                            send('pause', **proofs[case])
                            self.assertEqual(event(), 'paused')
                            send('resume', **proofs[case])
                            self.assertEqual(event(), 'resumed')
                            self.assertEqual(event(), 'ended')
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
                self.assertEqual(written[0], 'play live' if case == 'live_stale' else 'play')
                self.assertEqual(written[1:], ['pause', 'resume'])

    def test_session_lifecycle(self):
        for case in ('paused_stall', 'stalled', 'decoder_exit', 'decoder_signal', 'feedback_quota', 'worker_guard', 'worker_exit', 'worker_signal', 'refuse', 'finish', 'stale', 'delayed', 'clock_offset', 'silence', 'disconnect', 'recording', 'feedback', 'recording_unconfirmed', 'live_stale', 'signals_drive', 'signals_stale', 'signals_unknown'):
            with self.subTest(case=case):
                self.exercise(case)

    def test_unexpected_worker_exception_is_sanitized(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(media_job.sys, 'argv', ['media_job.py', 'recording', '/CARDV/Movie/private.mp4', tmp]), \
                patch.object(media_job.os, 'execv', side_effect=AttributeError('SECRET_URL PRIVATE_CLIP')):
            self.assertEqual(media_job.main(), 2)
            value = json.loads((Path(tmp) / 'media-diagnostic.json').read_text())
            self.assertEqual(value, {'stage': 'prepare', 'detail': 'worker_exception', 'exception': 'AttributeError', 'step': 'started'})
            self.assertNotIn('SECRET', json.dumps(value))

    def test_recording_uses_validated_http_stream(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(media_job.sys, 'argv', ['media_job.py', 'recording', '/CARDV/Movie/clip.mp4', tmp]), \
                patch.object(media_job.os, 'execv') as execute, patch.object(media_job, 'download') as download:
            media_job.main()
            download.assert_not_called()
            args = execute.call_args[0][1]
            self.assertEqual(args[1:], ['recording', 'http://192.168.1.254/CARDV/Movie/clip.mp4', tmp, '192.168.1.254'])
            execute.reset_mock()
            media_job.sys.argv[2] = '/CARDV/Movie/../private.mp4'
            self.assertEqual(media_job.main(), 2)
            execute.assert_not_called()

    def test_media_diagnostic_privacy_and_bounds(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / 'media-diagnostic.json'
            file.write_text(json.dumps({'stage': 'download', 'detail': 'http_status', 'httpStatus': 404,
                                        'path': 'SECRET_CLIP', 'url': 'SECRET_URL', 'width': True}))
            self.assertEqual(broker.media_diagnostic(tmp), {'stage': 'download', 'detail': 'http_status', 'httpStatus': 404})
            file.write_text('x' * 1025)
            self.assertIsNone(broker.media_diagnostic(tmp))
            file.unlink()
            file.symlink_to(Path(tmp) / 'unrelated')
            self.assertIsNone(broker.media_diagnostic(tmp))

    def test_configured_camera_boundaries(self):
        config = {'apiUrl': 'http://192.168.8.1:8080/api/',
                  'recordingsUrl': 'http://192.168.8.1:8081/media/',
                  'streamUrl': 'rtsp://192.168.8.1:8554/front', 'fallbackUrl': ''}
        self.assertEqual(media_job.http_target(config), ('192.168.8.1', 8080, '/api/'))
        self.assertEqual(media_job.http_target(config, True), ('192.168.8.1', 8081, '/media/'))
        self.assertTrue(media_job.safe_live(config['streamUrl'], config))
        self.assertFalse(media_job.safe_live('rtsp://192.168.1.254/front', config))
        for value in ('http://user:secret@192.168.8.1/', 'http://192.168.8.1/%2e/',
                      'http://192.168.8.1/?cmd=2001', 'http://192.168.8.1:65536/',
                      'http://192.168.8.1/../', 'http://localhost/'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                media_job.camera_config(dict(config, apiUrl=value))
        for key in ('recordingsUrl', 'streamUrl', 'fallbackUrl'):
            with self.subTest(key=key), self.assertRaises(ValueError):
                media_job.camera_config(dict(config, **{key: 'rtsp://192.168.8.2/front'}))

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
            for data, status, headers, detail in (
                (b'', 404, {}, 'http_status'),
                (b'<xml/>', 200, {'Content-Type': 'application/xml'}, 'non_video_response'),
                (b'', 200, {}, 'empty_response'),
                (b'ab', 200, {'Content-Length': '3'}, 'incomplete_download'),
            ):

                if output.exists(): output.unlink()
                try:
                    with patch.object(media_job.shutil, 'disk_usage', return_value=Mock(free=2 * 1024**3)):
                        media_job.download(path, output, response(data, status=status, headers=headers))
                except media_job.MediaError as error:
                    self.assertEqual(error.detail, detail)
                else:
                    self.fail('expected download detail ' + detail)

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
