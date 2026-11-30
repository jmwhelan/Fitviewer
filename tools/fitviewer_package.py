#!/usr/bin/env python3
"""Build the ID7 Gate B app and stage an offline MGU Store USB catalog."""

import hashlib
import json
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
APP_ID = 'fitviewer_dashcam'
DIST = ROOT / 'dist'


def package():
    app = json.loads((ROOT / 'apps' / APP_ID / 'app.json').read_text(encoding='utf-8'))
    subprocess.run([sys.executable, str(ROOT / 'kit/tools/build.py'), '--without-sdk', APP_ID], check=True)
    name = f"{APP_ID}@{app['version']}.tgz"
    source = DIST / name
    with tarfile.open(source, 'r:gz') as archive:
        names = set(archive.getnames())
        manifest = json.load(archive.extractfile('package/package.json'))
        if (manifest['name'] != APP_ID or manifest['version'] != app['version'] or manifest['mguHmi'] != ['ID7'] or
            manifest.get('mguInternet') is not True or
            any('/oap-sdk' in path or 'jap_ridetube' in path or path.endswith(('.so', '.pyz')) for path in names)):
            raise ValueError('Unexpected Fit Viewer package contents')
        for required in ('javascript/app.js', 'javascript/camera.js', 'javascript/camera-xml.js',
                         'javascript/connection-screen.js', 'javascript/vehicle-signals.js',
                         'node_modules/sax/lib/sax.js', 'node_modules/sax/LICENSE.md',
                         'rhmiData/uiDescriptions/ID7/application.xml', 'LICENSE', 'LICENSE.kit'):
            if 'package/' + required not in names:
                raise ValueError('Fit Viewer package is missing ' + required)
        proxies = json.load(archive.extractfile('package/manifest.json'))['proxies']
        for interface, attributes in (
            ('de.bmw.infrastructure.VehicleInformation', {'statusGearboxDrive': 's', 'DataPowerTrain2': 's'}),
            ('de.bmw.infotainment.vehicle.Vehicle2', {'statusCarSpeed2': 'rs'}),
        ):
            if proxies[interface] != {'instances': '1', 'attributes': attributes}:
                raise ValueError('Unexpected vehicle signal access for ' + interface)

    folder = DIST / 'fitviewer-usb'
    folder.mkdir(exist_ok=True)
    shutil.copyfile(source, folder / name)
    catalog = {
        'schema': 2,
        'components': [{
            'id': APP_ID, 'kind': 'app', 'title': app['title'], 'description': app['description'],
            'version': app['version'], 'uninstallable': True, 'mguHmi': app['mguHmi'],
            'artifact': {
                'name': name, 'url': name, 'size': source.stat().st_size,
                'sha256': hashlib.sha256(source.read_bytes()).hexdigest(),
            },
        }],
    }
    (folder / 'catalog.json').write_text(json.dumps(catalog, indent=2) + '\n', encoding='utf-8')
    print('Offline catalog:', folder.relative_to(ROOT))


if __name__ == '__main__':
    package()
