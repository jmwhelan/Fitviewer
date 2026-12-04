"""Generate synthetic resolution fixtures and test the real native media reader.

Host/macOS + pinned Docker build image. No camera, vehicle, GPU or private clip.
"""
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / 'native/fitviewer-local/build'
FIXTURES = BUILD / 'media-tests'
FIXTURES.mkdir(parents=True, exist_ok=True)

def ffmpeg(*args):
    return subprocess.check_output(['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-xerror', *args], timeout=60)

image = 'ytdec-build:' + subprocess.check_output(['cksum'], input=(ROOT / 'native/ytdec/docker/Dockerfile').read_bytes()).decode().split()[0]
cases = [('1440', '2560x1440', 24, 'yuv420p', True),
         ('width-over', '2562x1440', 1, 'yuv420p', False),
         ('height-over', '2560x1442', 1, 'yuv420p', False),
         ('high10', '2560x1440', 1, 'yuv420p10le', False)]
for name, size, frames, pixel, accepted in cases:
    source = FIXTURES / (name + '.mp4')
    pattern = ('testsrc2=size=' + size + ':rate=24') if accepted else ('color=c=blue:size=' + size + ':rate=24')
    ffmpeg('-y', '-f', 'lavfi', '-i', pattern, '-frames:v', str(frames), '-an', '-c:v', 'libx264',
           '-threads', '1', '-preset', 'veryfast', '-pix_fmt', pixel, '-g', '24', '-bf', '2',
           '-movflags', '+faststart', str(source))
    destination = FIXTURES / (name + '-prepared')
    if destination.exists():
        # Only this named synthetic test directory is replaced.
        shutil.rmtree(destination)
    destination.mkdir()
    prefix = '/work/media-tests/'
    result = subprocess.run(['docker', 'run', '--rm', '--platform', 'linux/amd64', '--network', 'none',
        '--user', str(os.getuid()) + ':' + str(os.getgid()), '-v', str(BUILD) + ':/work', image,
        '/lib64/ld-linux-x86-64.so.2', '/work/fitviewer-media', 'recording',
        prefix + source.name, prefix + destination.name], timeout=30)
    if accepted:
        assert result.returncode == 0, (name, result.returncode)
        index = (destination / 'index.bin').read_bytes()
        assert index[:4] == b'MGYI'
        assert struct.unpack_from('<HH', index, 6) == (2560, 1440)
        assert struct.unpack_from('<I', index, 16)[0] == frames
        def digest(path):
            return ffmpeg('-i', str(path), '-map', '0:v:0', '-pix_fmt', 'yuv420p', '-f', 'hash', '-hash', 'sha256', '-')
        assert digest(source) == digest(destination / 'video.h264')
        print('2560x1440 H.264: 24 indexed frames and decoded pixel hashes match the source', flush=True)
    else:
        assert result.returncode == 3, (name, result.returncode)
        info = json.loads((destination / 'media-diagnostic.json').read_text())
        assert info['detail'] == 'unsupported_video', info
        assert not (destination / 'video.h264').exists()
        print(name + ': refused before decoder input publication', flush=True)
print('Native 1440p demux, dimension bounds and 10-bit rejection passed (hardware decoding untested)')
