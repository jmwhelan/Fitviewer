"""Build just the Store-declared source inputs offline in a disposable directory."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
repo = json.loads((ROOT / 'mgu-repo.json').read_text())
entry = next(c for c in repo['components'] if c['kind'] == 'app')
spec = json.loads((ROOT / entry['path'] / 'app.json').read_text())
with tempfile.TemporaryDirectory() as temporary:
    stage = Path(temporary) / 'repo'
    stage.mkdir()
    for name in [entry['path'], entry['build']['python']] + entry['build']['shared']:
        source, target = ROOT / name, stage / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if source.is_dir():
            shutil.copytree(source, target)
        else:
            shutil.copyfile(source, target)
    output = Path(temporary) / 'out'
    output.mkdir()
    env = dict(os.environ, MGU_OUT=str(output))
    command = [sys.executable, str(stage / entry['build']['python'])]
    rejected = subprocess.run(command + ['fitviewer_dashcam2', spec['version']], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    assert rejected.returncode != 0 and not list(output.iterdir())
    subprocess.run(command + [spec['id'], spec['version']], cwd=stage, env=env, check=True)
    packages = list(output.iterdir())
    assert [p.name for p in packages] == [spec['id'] + '@' + spec['version'] + '.tgz']
    with tarfile.open(packages[0]) as archive:
        names = archive.getnames()
        assert not any('node_modules/oap-sdk/' in name for name in names)
        package = json.load(archive.extractfile('package/package.json'))
        assert package['name'] == spec['id'] and package['version'] == spec['version']
        assert 'package/node_modules/sax/LICENSE.md' in names
        assert 'package/node_modules/sax/lib/sax.js' in names
    print('Offline declared-input Store app build passed; one package, pinned dependency, no proprietary SDK')
