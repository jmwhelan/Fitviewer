#!/usr/bin/env python3
"""Stage the ID7 app and Gate C playback tool in an offline MGU Store catalog."""

import hashlib
import json
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
APP_ID = 'fitviewer_dashcam'
DIST = ROOT / 'dist'
TOOL = ROOT / 'native/fitviewer-local'


def artifact(source):
    return {
        'name': source.name, 'url': source.name, 'size': source.stat().st_size,
        'sha256': hashlib.sha256(source.read_bytes()).hexdigest(),
    }


def package_tool(packer, decoder, folder):
    with tempfile.TemporaryDirectory(prefix='fitviewer-tool-') as directory:
        stage = Path(directory)
        for source in (TOOL / 'component.json', TOOL / 'broker.py', TOOL / 'fitviewer-local.socket',
                       TOOL / 'fitviewer-local@.service', ROOT / 'LICENSE', ROOT / 'THIRD_PARTY_LICENSES', decoder):
            shutil.copyfile(source, stage / source.name)
        subprocess.run([sys.executable, str(ROOT / 'tools/fitviewer_local_sample.py'), str(stage / 'sample')], check=True)
        subprocess.run(['node', str(packer), 'artifact', str(stage), '--out', str(folder)], check=True)
    tool = json.loads((TOOL / 'component.json').read_text(encoding='utf-8'))
    source = folder / f"{tool['id']}@{tool['version']}.tgz"
    expected = {'component.json', 'files/broker.py', 'files/fitviewer-ytdec', 'files/sample/video.h264',
                'files/sample/index.bin', 'files/LICENSE', 'files/THIRD_PARTY_LICENSES',
                'units/fitviewer-local.socket', 'units/fitviewer-local@.service'}
    with tarfile.open(source, 'r:gz') as archive:
        if {item.name for item in archive.getmembers() if item.isfile()} != expected:
            raise ValueError('Unexpected Fit Viewer tool package contents')
    return {
        'id': tool['id'], 'kind': 'tool', 'title': tool['title'], 'description': tool['description'],
        'version': tool['version'], 'mguHmi': tool['mguHmi'], 'requires': tool['requires'],
        'uninstallable': tool['uninstallable'], 'artifact': artifact(source),
    }


def package():
    decoder = ROOT / 'native/ytdec/build/target/fitviewer-ytdec'
    packer = ROOT.parent / 'mgu-store/deploy/hu'
    if not decoder.is_file() or not packer.is_file():
        raise ValueError('Run make -C native/ytdec fitviewer-target and check the pinned sibling mgu-store checkout')
    header = decoder.read_bytes()[:20]
    if header[:6] != b'\x7fELF\x02\x01' or header[18:20] != b'\x3e\x00':
        raise ValueError('Expected x86-64 ELF decoder')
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
                         'javascript/local-sample.js', 'javascript/park-monitor.js',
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

    folder = DIST / 'fitviewer-gate-c-usb'
    folder.mkdir(exist_ok=True)
    tool = package_tool(packer, decoder, folder)
    shutil.copyfile(source, folder / name)
    catalog = {
        'schema': 2,
        'components': [tool, {
            'id': APP_ID, 'kind': 'app', 'title': app['title'], 'description': app['description'],
            'version': app['version'], 'uninstallable': True, 'mguHmi': app['mguHmi'],
            'requires': {tool['id']: tool['version'], 'mgu-render': '0.6.11'},
            'artifact': artifact(source),
        }],
    }
    (folder / 'catalog.json').write_text(json.dumps(catalog, indent=2) + '\n', encoding='utf-8')
    print('Offline catalog:', folder.relative_to(ROOT))


if __name__ == '__main__':
    package()
