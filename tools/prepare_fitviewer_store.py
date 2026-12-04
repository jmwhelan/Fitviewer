#!/usr/bin/env python3
"""Stage audited, offline MGU Store inputs from the existing USB release."""
import hashlib
import json
from pathlib import Path
import tarfile

ROOT = Path(__file__).resolve().parents[1]

def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)

def main():
    version = json.loads((ROOT / 'apps/fitviewer_dashcam/app.json').read_text())['version']
    folder = ROOT / ('dist/fitviewer-usb-' + version) / 'mgu-repo/fitviewer'
    catalog = json.loads((folder / 'catalog.json').read_text())
    packages = {}
    for component in catalog['components']:
        artifact = component['artifact']
        package = folder / artifact['name']
        data = package.read_bytes()
        if len(data) != artifact['size'] or hashlib.sha256(data).hexdigest() != artifact['sha256']:
            raise ValueError('Release artifact mismatch: ' + component['id'])
        packages[component['id']] = package
        component['description'] = 'Work in progress; parked testing only. ' + component.get('description', '')
        artifact['url'] = 'https://github.com/jmwhelan/Fitviewer/releases/download/v' + version + '/' + artifact['name']
    write(ROOT / 'catalog.json', (json.dumps(catalog, indent=2) + '\n').encode())
    destination = ROOT / 'deployment/fitviewer-local'
    manifest = json.loads((ROOT / 'native/fitviewer-local/component.json').read_text())
    if manifest['version'] != version:
        raise ValueError('App/helper version mismatch')
    write(destination / 'component.json', (json.dumps(manifest, indent=2) + '\n').encode())
    with tarfile.open(packages['fitviewer-local']) as archive:
        for item in manifest['files']:
            write(destination / item.get('from', item['path']), archive.extractfile('files/' + item['path']).read())
        for item in manifest['units']:
            write(destination / item.get('from', item['name']), archive.extractfile('units/' + item['name']).read())
    with tarfile.open(packages['fitviewer_dashcam']) as archive:
        for name in ('package.json', 'LICENSE.md', 'lib/sax.js'):
            write(ROOT / 'vendor/sax' / name, archive.extractfile('package/node_modules/sax/' + name).read())
    print('Staged offline Store tool, pinned sax, and HTTPS catalog for ' + version)

if __name__ == '__main__':
    main()
