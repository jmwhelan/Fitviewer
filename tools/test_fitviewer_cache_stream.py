"""Real FFmpeg reader + synthetic consumer; no GPU or camera.
A test-only 16 MiB window forces multiple reclamations on a 50 MB H.264 clip.
The separate production-window C test exercises >256 MiB of lifetime data.
"""
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import time

if '--inside' not in sys.argv:
    root = Path(__file__).resolve().parents[1]
    build = root / 'native/fitviewer-local/build'
    source = build / 'cache-stream.mp4'
    subprocess.run(['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '40', '-an',
        '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-b:v', '10M',
        '-minrate', '10M', '-maxrate', '10M', '-bufsize', '10M',
        '-x264-params', 'nal-hrd=cbr', '-g', '30', '-bf', '0', '-movflags', '+faststart', str(source)], check=True, timeout=60)
    reference = subprocess.check_output(['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error',
        '-i', str(source), '-map', '0:v:0', '-c:v', 'copy', '-bsf:v', 'h264_mp4toannexb', '-f', 'h264', '-'], timeout=30)
    digest = hashlib.sha256(reference).hexdigest()
    image = 'ytdec-build:' + subprocess.check_output(['cksum'], input=(root / 'native/ytdec/docker/Dockerfile').read_bytes()).decode().split()[0]
    subprocess.run(['docker', 'run', '--rm', '--platform', 'linux/amd64', '--network', 'none',
        '--read-only', '--tmpfs', '/tmp:rw,exec,size=128m', '-v', str(root) + ':/w:ro', '-w', '/w/native/fitviewer-local', image,
        'sh', '-c', 'gcc -std=c11 -Wall -Wextra -Werror -O2 -DFV_WINDOW_BYTES=16777216 -Ibuild/ffmpeg-7.1.5 -o /tmp/media media.c build/ffmpeg-7.1.5/libavformat/libavformat.a build/ffmpeg-7.1.5/libavcodec/libavcodec.a build/ffmpeg-7.1.5/libavutil/libavutil.a -pthread -lm && python3 /w/tools/test_fitviewer_cache_stream.py --inside ' + digest], check=True, timeout=60)
else:
    directory = Path('/tmp/prepared'); directory.mkdir()
    def ack(offset, presented=0):
        (directory / 'consumer.bin.part').write_bytes(struct.pack('<QQQ', offset, int(time.monotonic()*1000), presented))
        os.replace(str(directory / 'consumer.bin.part'), str(directory / 'consumer.bin'))
    ack(0)
    child = subprocess.Popen(['/tmp/media', 'recording', '/w/native/fitviewer-local/build/cache-stream.mp4', str(directory)], stderr=subprocess.PIPE)
    digest = hashlib.sha256(); count = 0; keep = 0; rows = []; largest = 0
    began = time.monotonic()
    try:
        # Give producer time to fill its window while consumer is paused.
        time.sleep(1)
        paused_count = struct.unpack_from('<I', (directory / 'index.bin').read_bytes(), 16)[0]
        assert 50 <= paused_count <= 61, paused_count
        time.sleep(1)
        assert struct.unpack_from('<I', (directory / 'index.bin').read_bytes(), 16)[0] == paused_count, 'held frame must stop further reads'

        assert child.poll() is None, 'producer must backpressure instead of failing at capacity'
        while time.monotonic() - began < 30:
            index = directory / 'index.bin'
            if index.exists():
                body = index.read_bytes()
                n = struct.unpack_from('<I', body, 16)[0] if len(body) >= 32 else 0
                path = directory / 'video.h264.part'
                if not path.exists(): path = directory / 'video.h264'
                if path.exists():
                    with path.open('rb') as video:
                        for i in range(count, n):
                            pts, offset, size, key = struct.unpack_from('<IQIB', body, 32+i*17)
                            video.seek(offset); packet = video.read(size)
                            assert len(packet) == size and any(packet), 'unconsumed packet lost'
                            digest.update(packet); rows.append((pts, offset, key)); count += 1
                            for old_pts, old_offset, old_key in rows:
                                if old_key and old_pts <= pts - 5000: keep = max(keep, old_offset)
                        largest = max(largest, os.fstat(video.fileno()).st_blocks * 512)
                    ack(keep, rows[-1][0] if rows else 0)
            if child.poll() is not None:
                final_count = struct.unpack_from('<I', index.read_bytes(), 16)[0]
                if count == final_count: break
            time.sleep(0.005)
        assert child.wait(timeout=1) == 0, (child.returncode, list(directory.iterdir()))
        timing = [json.loads(line) for line in child.stderr.read().decode().splitlines()]
        assert [row['phase'] for row in timing] == ['container_opened', 'stream_probed', 'first_packet', 'buffer_ready'], timing
        assert all(set(row) == {'event', 'phase', 'elapsedMs'} and row['event'] == 'media_startup' and 0 <= row['elapsedMs'] <= 30000 for row in timing), timing
        assert sorted(row['elapsedMs'] for row in timing) == [row['elapsedMs'] for row in timing]
        assert count == 1200, count
        assert digest.hexdigest() == sys.argv[-1], 'packet stream changed during reclamation'
        assert keep > 16777216 and largest <= 16777216, (keep, largest)
        print('Real media reader: 1200 frames / 40 seconds, >16 MiB reclaimed, full Annex-B SHA-256 matches, resident payload <=16 MiB; startup pause/backpressure passed')
    finally:
        if child.poll() is None: child.kill(); child.wait()
