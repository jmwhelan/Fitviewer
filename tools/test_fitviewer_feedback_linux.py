"""Real full tmpfs regression for preallocated decoder feedback; Docker only."""
import errno
import importlib.util
import os
from pathlib import Path
import struct
import sys
import tempfile

if not sys.platform.startswith('linux') or not Path('/.dockerenv').exists():
    raise SystemExit('Run in disposable Linux Docker with a small /tmp tmpfs')
spec=importlib.util.spec_from_file_location('broker','/workspace/native/fitviewer-local/broker.py')
broker=importlib.util.module_from_spec(spec);spec.loader.exec_module(broker)
with tempfile.TemporaryDirectory() as tmp:
    root=Path(tmp); fd=broker.open_consumer(tmp,1); inode=(root/'consumer.bin').stat().st_ino
    filler=os.open(str(root/'video'),os.O_CREAT|os.O_WRONLY,0o600)
    try:
        while True:
            try: os.write(filler,bytes(4096))
            except OSError as error:
                assert error.errno==errno.ENOSPC;break
        # Reproduce the old replacement-file allocation at the same point:
        # broker's broad exception handler used to call this decoder_failed.
        late=os.open(str(root/'consumer.bin.part'),os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
        try:
            try: os.write(late,bytes(16));raise AssertionError('expected full filesystem')
            except OSError as error: assert error.errno==errno.ENOSPC
        finally: os.close(late)
        for offset in (1048576,2097152,3145728):
            assert broker.write_consumer(fd,offset,12345)
            assert (root/'consumer.bin').read_bytes()==struct.pack('<QQQ',offset,12345,0)
            assert (root/'consumer.bin').stat().st_ino==inode
        print('Reproduced old feedback ENOSPC on full tmpfs; preallocated in-place feedback continues with exact contents and unchanged inode')
    finally:
        os.close(fd);os.close(filler)
