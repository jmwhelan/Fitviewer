#!/usr/bin/env python3
"""Prepare a synthetic, three-second H.264 clip for the Gate C host tests."""

import argparse
import importlib.util
from pathlib import Path
import shutil
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]
FRAME_COUNT = 72


def load_demuxer():
    path = ROOT / 'native/jap-ridetube-d/ytfetch.py'
    spec = importlib.util.spec_from_file_location('fitviewer_upstream_demuxer', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def ffmpeg(*args):
    return subprocess.run(
        ['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-xerror', *args],
        check=True, stdout=subprocess.PIPE, timeout=30,
    ).stdout


def decoded_digest(path):
    return ffmpeg('-i', str(path), '-map', '0:v:0', '-pix_fmt', 'yuv420p',
                  '-f', 'hash', '-hash', 'sha256', '-').strip()


def prepare(output):
    if output.exists():
        raise FileExistsError(f'Choose a new output directory: {output}')
    demuxer = load_demuxer()
    with tempfile.TemporaryDirectory(prefix='fitviewer-local-') as temp:
        stage = Path(temp)
        mp4 = stage / 'synthetic.mp4'
        h264 = stage / 'video.h264'
        index = stage / 'index.bin'
        ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24',
               '-frames:v', str(FRAME_COUNT), '-an', '-c:v', 'libx264', '-threads', '1',
               '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-g', '24', '-bf', '2',
               '-movflags', '+frag_keyframe+empty_moov+default_base_moof', str(mp4))
        with mp4.open('rb') as source:
            frames, size, last_ms = demuxer.demux_video(source, stage, 3, lambda *progress: None)
        if frames != FRAME_COUNT or demuxer.validate(index, h264) != FRAME_COUNT:
            raise ValueError('Unexpected frame count in the local clip')
        if decoded_digest(mp4) != decoded_digest(h264):
            raise ValueError('The MP4 and Annex-B streams decode to different pixels')
        output.mkdir(parents=True)
        for path in (index, h264):
            shutil.copyfile(path, output / path.name)
    return frames, size, last_ms


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='New folder for index.bin and video.h264')
    args = parser.parse_args()
    frames, size, last_ms = prepare(args.output)
    print(f'{args.output}: {frames} H.264 frames, {size} bytes, last PTS {last_ms} ms')
    print('MGYI validated; FFmpeg decoded pixels match the original clip')


if __name__ == '__main__':
    main()
