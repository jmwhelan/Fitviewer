"""Host-only USB export boundary tests with synthetic mount records."""
import errno
import importlib.util
import json
import os
from pathlib import Path
import socket
import struct
import stat
import tempfile
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('log_export', ROOT / 'native/fitviewer-local/log_export.py')
logs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(logs)


class ExportTest(unittest.TestCase):
    _real_block_source = staticmethod(logs.block_source)
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.media = self.root / 'media'
        self.media.mkdir()
        self.drive = self.media / 'TEST USB'
        self.drive.mkdir()
        self.mounts = self.root / 'mountinfo'
        self.mount_line = '41 1 {}:{} / {} rw,nosuid - vfat /dev/sdz1 rw\n'.format(
            os.major(self.drive.stat().st_dev), os.minor(self.drive.stat().st_dev), str(self.drive).replace(' ', r'\040'))
        self.mounts.write_text(self.mount_line)
        backing = patch.object(logs, 'block_source', side_effect=lambda device: device == '/dev/sdz1')
        backing.start()
        self.addCleanup(backing.stop)
        self.identifier = logs.drives(str(self.mounts), str(self.media))[0]['id']
        self.request = {'op': 'export', 'drive': self.identifier, 'version': '0.4.6', 'events': [
            {'time': '2026-12-02T12:34:56.000Z', 'elapsedMs': 25, 'code': 'lease_expired', 'mode': 'live',
             'reason': 'heartbeat_timeout', 'password': 'SECRET', 'url': 'http://PRIVATE/', 'path': 'PRIVATE_CLIP',
             'errno': 'SECRET', 'errorCode': 'SECRET'}]}

    def test_guard_codes_survive_export(self):
        for code in range(40, 53):
            self.request['events'] = [{'time':'2026-12-10T12:00:00.000Z','elapsedMs':1,'code':'too_large',
                                      'stage':'prepare','detail':'size_or_space','workerExit':code}]
            body = logs.report(self.request)
            rows = [json.loads(line) for line in body.decode().splitlines() if line.startswith('{')]
            self.assertEqual(rows[0]['workerExit'], code)
            self.assertIn('44=packet_limit', body.decode())

    def export(self):
        return logs.export(self.request, str(self.mounts), str(self.media))

    def copies(self):
        folder = self.drive / logs.FOLDER
        return list(folder.iterdir()) if folder.exists() else []

    def test_export_sanitizes_and_never_overwrites(self):
        first = self.export()
        second = self.export()
        self.assertEqual(first['code'], 'saved')
        self.assertNotEqual(first['file'], second['file'])
        self.assertEqual(len(self.copies()), 2)
        body = (self.drive / logs.FOLDER / first['file']).read_text()
        for secret in ('SECRET', 'PRIVATE', 'PRIVATE_CLIP', 'password', 'http://'):
            self.assertNotIn(secret, body)
        self.assertIn('heartbeat_timeout', body)
        self.assertIn('0.4.6', body)

    def test_only_supported_direct_mounts(self):
        for wrong in (self.mount_line.replace('/dev/sdz1', 'server:/share'),
                      self.mount_line.replace('/dev/sdz1', '/dev/unverified')):
            self.mounts.write_text(wrong)
            self.assertEqual(logs.drives(str(self.mounts), str(self.media)), [])
        self.mounts.write_text(self.mount_line.replace(' rw,nosuid ', ' ro,nosuid '))
        self.assertEqual(self.export()['code'], 'readonly')
        self.mounts.write_text('')
        self.assertEqual(self.export()['code'], 'no_usb')
        self.assertFalse(self.copies())

    def test_vendor_filesystems_and_service_bind_mounts(self):
        for driver in ('vfat', 'exfat', 'fuseblk', 'vendor_usb_fs'):
            self.mounts.write_text(self.mount_line.replace('vfat', driver).replace(' / ', ' /volume '))
            self.assertEqual(self.export()['code'], 'saved')
        self.mounts.write_text(self.mount_line.replace('/dev/sdz1 rw', '/dev/sdz1 ro'))
        summary = {}
        self.assertTrue(logs.drives(str(self.mounts), str(self.media), summary)[0]['readonly'])
        self.assertEqual(summary, dict(mounted=1, unsupported=0, readonly=1))

    def test_block_source_verifies_node_not_spelling(self):
        # Exercise the real function, separately from the synthetic mount fixture.
        verify = self._real_block_source
        with patch.object(logs.os.path, 'realpath', side_effect=lambda value: value), \
                patch.object(logs.os, 'stat', return_value=Mock(st_mode=stat.S_IFBLK)):
            self.assertTrue(verify('/dev/vendor-usb1'))
            self.assertTrue(verify('/dev/disk/by-label/USB'))
            self.assertFalse(verify('server:/share'))
            self.assertFalse(verify('/tmp/device'))
        with patch.object(logs.os, 'stat', return_value=Mock(st_mode=stat.S_IFREG)):
            self.assertFalse(verify('/dev/regular-file'))
        with patch.object(logs.os, 'stat', side_effect=FileNotFoundError):
            self.assertFalse(verify('/dev/missing'))

    def test_refuses_replaced_mount_and_symlink_destinations(self):
        self.mounts.write_text(self.mount_line.replace('{}:{}'.format(os.major(self.drive.stat().st_dev), os.minor(self.drive.stat().st_dev)), '199:199'))
        self.request['drive'] = logs.drives(str(self.mounts), str(self.media))[0]['id']
        self.assertEqual(self.export()['code'], 'no_usb')
        self.mounts.write_text(self.mount_line)
        self.request['drive'] = self.identifier
        elsewhere = self.root / 'elsewhere'
        elsewhere.mkdir()
        (self.drive / logs.FOLDER).symlink_to(elsewhere)
        self.assertEqual(self.export()['code'], 'io')
        self.assertEqual(list(elsewhere.iterdir()), [])
        (self.drive / logs.FOLDER).unlink()
        self.drive.rmdir()
        self.drive.symlink_to(elsewhere)
        self.assertEqual(self.export()['code'], 'io')
        self.assertEqual(list(elsewhere.iterdir()), [])

    def test_quota_and_low_space(self):
        for _ in range(logs.MAX_FILES):
            self.assertEqual(self.export()['code'], 'saved')
        before = sorted(f.name for f in self.copies())
        self.assertEqual(self.export()['code'], 'quota')
        self.assertEqual(sorted(f.name for f in self.copies()), before)
        with patch.object(logs.os, 'fstatvfs', return_value=Mock(f_flag=0, f_bavail=0, f_frsize=4096)):
            self.assertEqual(self.export()['code'], 'full')

    def test_write_failures_remove_only_the_new_partial_file(self):
        self.assertEqual(self.export()['code'], 'saved')
        before = sorted(f.name for f in self.copies())
        with patch.object(logs.os, 'write', side_effect=OSError(errno.ENOSPC, 'full')):
            self.assertEqual(self.export()['code'], 'full')
        self.assertEqual(sorted(f.name for f in self.copies()), before)
        def unplug(_):
            self.mounts.write_text('')
        with patch.object(logs.os, 'fsync', side_effect=unplug):
            self.assertEqual(self.export()['code'], 'io')
        self.assertEqual(sorted(f.name for f in self.copies()), before)

    def test_invalid_report_and_destination(self):
        for change in ({'version': 'secret'}, {'events': [None]}, {'events': self.request['events'] * 201},
                       {'source': '/etc/shadow'}, {'events': [dict(self.request['events'][0], code='SECRET')]},
                       {'events': [dict(self.request['events'][0], elapsedMs=True)]}):
            with self.subTest(change=list(change)), self.assertRaises(ValueError):
                logs.report(dict(self.request, **change))
        self.request['drive'] = '../../etc'
        self.assertEqual(self.export()['code'], 'invalid')
        self.assertEqual(self.copies(), [])

    def test_peer_checked_before_reading(self):
        conn = Mock()
        conn.getsockopt.return_value = struct.pack('3i', 9, 13002, 13002)
        with patch.object(logs.socket, 'SO_PEERCRED', 17, create=True):
            logs.serve(conn, lambda: 13001)
        conn.recv.assert_not_called()
        conn.sendall.assert_not_called()

    def test_receive_limits_and_framing(self):
        for payload in (b'[]\n', b'{"op":"status"}\n{}\n', b'x' * (logs.MAX_BYTES + 1)):
            conn = Mock()
            chunks = [payload[i:i+8192] for i in range(0, len(payload), 8192)] + [b'']
            conn.recv.side_effect = chunks
            with self.assertRaises((ValueError, StopIteration)):
                logs.receive(conn)
        conn = Mock()
        conn.recv.side_effect = [b'{"op":', b'"status"}\n']
        self.assertEqual(logs.receive(conn), {'op': 'status'})


if __name__ == '__main__':
    unittest.main()
