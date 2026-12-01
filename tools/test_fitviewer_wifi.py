"""Test the Wi-Fi switcher's privileged boundary with a simulated MGU uplink."""

import importlib.util
import runpy
import struct
import unittest
from pathlib import Path
from unittest.mock import Mock, patch


ROOT = Path(__file__).resolve().parents[1] / 'native/fitviewer-local'
spec = importlib.util.spec_from_file_location('wifi_control', ROOT / 'wifi_control.py')
wifi_control = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wifi_control)
valid_evidence = runpy.run_path(str(ROOT / 'broker.py'))['valid_evidence']


class WifiTest(unittest.TestCase):
    def setUp(self):
        self.at = 10000
        self.wifi = {'enabled': True, 'link': 'online', 'ssid': 'Home', 'saved': ['Home', 'Camera', 'Other']}
        self.read = Mock(side_effect=lambda: self.wifi)
        self.relay = Mock(return_value=True)
        self.service = wifi_control.Switcher(lambda: self.at, valid_evidence, self.read, self.relay)

    def command(self, op='connect', **changes):
        request = {'op': op, 'selector': 'P', 'speed': 0, 'selectorMs': self.at, 'speedMs': self.at}
        if op == 'connect':
            request.update(camera='Camera', current='Home')
        request.update(changes)
        return self.service.handle(request)['code']

    def status(self):
        return self.service.handle({'op': 'status'})

    def test_switch_and_return_to_only_the_previous_network(self):
        self.assertEqual(self.command(), 'requested')
        self.assertEqual(self.status()['target'], 'Camera')
        self.assertEqual(self.status()['previous'], 'Home')
        self.assertEqual(self.command(), 'busy')
        self.assertEqual(self.command('restore'), 'busy')
        self.relay.assert_called_once_with('Camera')
        self.wifi['ssid'] = 'Camera'
        self.assertEqual(self.status()['outcome'], 'joined')
        self.assertEqual(self.status()['previous'], 'Home')
        self.wifi['ssid'] = 'Other'
        self.assertEqual(self.command('restore'), 'network_changed')
        self.relay.assert_called_once_with('Camera')
        self.wifi['ssid'] = 'Camera'
        self.assertEqual(self.command('restore'), 'requested')
        self.wifi['ssid'] = 'Home'
        self.assertEqual(self.status()['outcome'], 'joined')
        self.assertIsNone(self.status()['previous'])
        self.assertEqual([call.args[0] for call in self.relay.call_args_list], ['Camera', 'Home'])

    def test_reject_unsafe_requests_before_reaching_uplink(self):
        self.assertEqual(self.command('wifi-forget'), 'invalid')
        self.assertEqual(self.command(psk='password'), 'invalid')
        self.assertEqual(self.command(camera='New AP'), 'camera_unsaved')
        self.assertEqual(self.command(camera='Camera\n'), 'camera_unsaved')
        self.assertEqual(self.command(current='Other'), 'network_changed')
        self.assertEqual(self.command('restore', camera='Other'), 'invalid')
        self.assertEqual(self.command('restore'), 'no_previous')
        self.assertEqual(self.command(selector='N'), 'park')
        self.assertEqual(self.command(speedMs=self.at - 2501), 'park')
        self.wifi['paused'] = 'carplay'
        self.assertEqual(self.command(), 'projection')
        self.wifi['paused'] = 'android-auto'
        self.assertEqual(self.command(), 'projection')
        self.wifi['enabled'] = False
        del self.wifi['paused']
        self.assertEqual(self.command(), 'unavailable')
        self.relay.assert_not_called()

    def test_missing_acknowledgement_preserves_manual_recovery(self):
        self.relay.side_effect = TimeoutError
        self.assertEqual(self.command(), 'uncertain')
        self.wifi.update(link='idle', ssid=None)
        self.at += wifi_control.JOIN_MS
        self.assertEqual(self.status()['outcome'], 'timeout')
        self.assertEqual(self.status()['previous'], 'Home')
        self.relay.side_effect = None
        self.assertEqual(self.command('restore'), 'requested')
        self.assertEqual([call.args[0] for call in self.relay.call_args_list], ['Camera', 'Home'])

    def test_expired_park_at_relay_and_a_rejected_join(self):
        def slow_read():
            self.at += 2600
            return self.wifi
        self.read.side_effect = slow_read
        self.assertEqual(self.command(), 'park')
        self.relay.assert_not_called()
        self.read.side_effect = lambda: self.wifi
        self.relay.return_value = False
        self.assertEqual(self.command(), 'rejected')
        self.assertIsNone(self.status()['previous'])

    def test_uid_authorization_is_checked_before_client_input(self):
        conn = Mock()
        conn.getsockopt.return_value = struct.pack('3i', 9, 12000, 12000)
        with patch.object(wifi_control.socket, 'SO_PEERCRED', 17, create=True):
            wifi_control.serve_client(conn, lambda: 13001, self.service)
        conn.recv.assert_not_called()
        conn.sendall.assert_not_called()


if __name__ == '__main__':
    unittest.main()
