#!/usr/bin/env python3
"""Offline unprivileged MGU Store app build; never compiles native helpers."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]

def main():
    if len(sys.argv) != 3 or sys.argv[1] != 'fitviewer_dashcam':
        raise ValueError('Fit Viewer requires its original app ID for helper authentication; remove a conflicting installation first')
    spec = json.loads((ROOT / 'apps/fitviewer_dashcam/app.json').read_text())
    if sys.argv[2] != spec['version']:
        raise ValueError('App version mismatch')
    output = Path(os.environ['MGU_OUT']).resolve()
    if not output.is_dir() or any(output.iterdir()):
        raise ValueError('MGU_OUT must be an existing empty directory')
    module = ROOT / 'vendor/sax'
    if json.loads((module / 'package.json').read_text())['version'] != spec['npmDependencies']['sax']:
        raise ValueError('Pinned XML parser version mismatch')
    installed = ROOT / 'node_modules/sax'
    if installed.exists():
        raise ValueError('Unit build expects a clean source checkout without installed dependencies')
    installed.parent.mkdir(exist_ok=True)
    shutil.copytree(module, installed)
    subprocess.run([sys.executable, str(ROOT / 'kit/tools/build.py'), '--without-sdk', spec['id']], cwd=ROOT, check=True)
    name = spec['id'] + '@' + spec['version'] + '.tgz'
    shutil.copyfile(ROOT / 'dist' / name, output / name)
    print('Offline Store app build ready: ' + name)

if __name__ == '__main__':
    main()
