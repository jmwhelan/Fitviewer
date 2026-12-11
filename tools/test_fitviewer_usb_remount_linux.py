"""Real Linux remount/export with synthetic device identity; no physical USB/car.
Run in disposable Docker with CAP_SYS_ADMIN. tmpfs substitutes for removable media.
Only the hardware identity and filesystem label are mocked, never mount()/statvfs.
"""
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from unittest.mock import patch

if not sys.platform.startswith('linux') or not Path('/.dockerenv').exists():
    raise SystemExit('Disposable Linux Docker only')
spec = importlib.util.spec_from_file_location('logs', '/workspace/native/fitviewer-local/log_export.py')
logs = importlib.util.module_from_spec(spec); spec.loader.exec_module(logs)
with tempfile.TemporaryDirectory() as here:
    root = Path(here); media = root / 'media'; media.mkdir()
    drive = media / 'USB'; drive.mkdir()
    subprocess.run(['/bin/mount', '-t', 'tmpfs', '-o', 'size=4m,nosuid,nodev,noexec', 'tmpfs', str(drive)], check=True)
    try:
        subprocess.run(['/bin/mount', '-o', 'remount,ro,nosuid,nodev,noexec', str(drive)], check=True)
        assert os.statvfs(drive).f_flag & os.ST_RDONLY
        dev = drive.stat().st_dev
        mounts = root / 'mountinfo'
        def update():
            mode = 'ro' if os.statvfs(drive).f_flag & os.ST_RDONLY else 'rw'
            mounts.write_text('41 1 {}:{} / {} {},nosuid,nodev,noexec - vfat /dev/test-usb {}\n'.format(
                os.major(dev), os.minor(dev), drive, mode, mode))
        update()
        real = logs.remount_usb
        calls = []
        def remount(selected, fd):
            calls.append(selected['id'])
            result = real(selected, fd)
            update()
            return result
        with patch.object(logs, 'block_source', return_value=True), patch.object(logs, 'physical_usb', return_value=True), \
                patch.object(logs, 'remount_usb', side_effect=remount):
            selected = logs.drives(str(mounts), str(media))[0]
            request = dict(op='export', drive=selected['id'], version='0.4.19', events=[])
            result = logs.export(request, str(mounts), str(media))
            assert result['code'] == 'saved', result
            assert len(calls) == 1
            flags = os.statvfs(drive).f_flag
            assert not flags & os.ST_RDONLY
            assert flags & os.ST_NOSUID and flags & os.ST_NODEV and flags & os.ST_NOEXEC
            assert (drive / logs.FOLDER / result['file']).read_text().startswith('Fit Viewer diagnostic log')
            assert logs.export(request, str(mounts), str(media))['code'] == 'saved'
            assert len(calls) == 1  # Already writable, no remount.
        print('Real Linux read-only tmpfs -> pinned-descriptor remount -> sanitized export passed; nosuid/nodev/noexec retained; second export skips remount')
    finally:
        subprocess.run(['/bin/umount', str(drive)], check=True)
