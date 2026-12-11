"""Isolated Linux peer-credential/capability test with synthetic USB mount metadata."""
import ctypes
import json
import os
from pathlib import Path
import shutil
import socket
import stat
import subprocess
import sys
import tempfile

if not sys.platform.startswith('linux') or not Path('/.dockerenv').exists() or os.getuid() != 0:
    raise SystemExit('Run inside a disposable Linux Docker container as root.')
source = Path('/workspace/native/fitviewer-local')
registry = Path('/var/opt/public/oap/oap_12201/security')
registry.mkdir(parents=True)
(registry / 'uids.txt').write_text('13001=fitviewer_dashcam\n')
for part in (registry.parent, registry, registry / 'uids.txt'):
    os.chown(part, 12201, 12201)
    part.chmod(0o600 if part.is_file() else 0o700)
os.mknod('/dev/fitviewer-test-usb', stat.S_IFBLK | 0o600, os.makedev(8, 241))
media = Path('/media')
media.mkdir(exist_ok=True)
drive = media / 'TEST USB'
drive.mkdir()


def restricted():
    class Header(ctypes.Structure):
        _fields_ = [('version', ctypes.c_uint32), ('pid', ctypes.c_int)]
    class Data(ctypes.Structure):
        _fields_ = [('effective', ctypes.c_uint32), ('permitted', ctypes.c_uint32), ('inheritable', ctypes.c_uint32)]
    libc = ctypes.CDLL(None, use_errno=True)
    header = Header(0x20080522, 0)
    data = (Data * 2)(Data(0x200004, 0x200004, 0), Data(0, 0, 0))  # CAP_DAC_READ_SEARCH and CAP_SYS_ADMIN, as in the unit.
    if libc.capset(ctypes.byref(header), ctypes.byref(data)) != 0 or libc.prctl(38, 1, 0, 0, 0) != 0:
        raise OSError(ctypes.get_errno(), 'cannot restrict helper capabilities')


client = '''
import json, socket, sys
with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
    conn.settimeout(5)
    conn.connect(sys.argv[1])
    conn.sendall((sys.argv[2] + '\\n').encode())
    try: result = conn.makefile('rb').readline()
    except ConnectionResetError: result = b''
    print(result.decode() if result else '{}')
'''
with tempfile.TemporaryDirectory() as directory:
    here = Path(directory)
    here.chmod(0o755)
    shutil.copyfile(source / 'broker.py', here / 'broker.py')
    shutil.copyfile(source / 'log_export.py', here / 'log_export.py')
    mounts = here / 'mountinfo'
    device = drive.stat().st_dev
    mounts.write_text(f'41 1 {os.major(device)}:{os.minor(device)} / /media/TEST\\040USB rw - vfat /dev/fitviewer-test-usb rw\n')
    program = ('import runpy\n'
               'from pathlib import Path\n'
               'assert "CapEff:\\t0000000000200004" in Path("/proc/self/status").read_text()\n'
               f'm = runpy.run_path({str(here / "log_export.py")!r})\n'
               f'm["serve"].__defaults__ = ({str(mounts)!r}, "/media")\n'
               'm["main"]()\n')
    address = str(here / 'logs.sock')
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as listener:
        listener.bind(address)
        os.chmod(address, 0o666)
        listener.listen()
        listener.settimeout(5)
        def request(uid, body):
            with subprocess.Popen([sys.executable, '-c', client, address, json.dumps(body)], user=uid, group=uid,
                                  extra_groups=[], stdout=subprocess.PIPE, text=True) as app:
                conn, _ = listener.accept()
                with conn, subprocess.Popen([sys.executable, '-I', '-c', program], stdin=conn, preexec_fn=restricted) as helper:
                    conn.close()
                    output, _ = app.communicate(timeout=8)
                    assert app.returncode == 0
                    assert helper.wait(timeout=5) == 0
                    return json.loads(output)
        assert request(13002, {'op': 'export', 'source': '/etc/shadow'}) == {}
        status = request(13001, {'op': 'status'})
        assert status['code'] == 'ok' and status['drives'][0]['label'] == 'TEST USB', status
        body = {'op': 'export', 'drive': status['drives'][0]['id'], 'version': '0.4.6', 'events': [
            {'time': '2026-12-02T12:34:56.000Z', 'elapsedMs': 7, 'code': 'lease_expired',
             'reason': 'heartbeat_timeout', 'password': 'PRIVATE_SECRET', 'path': 'PRIVATE_CLIP'}]}
        result = request(13001, body)
        assert result['code'] == 'saved', result
        text = (drive / 'FitViewer-logs' / result['file']).read_text()
        assert 'PRIVATE' not in text and 'heartbeat_timeout' in text
        mounts.write_text('')
        assert request(13001, body)['code'] == 'no_usb'
        assert len(list((drive / 'FitViewer-logs').iterdir())) == 1
print('Linux log helper passed real peer UID checks, bounded capability set, sanitized copy and removed-drive refusal')
