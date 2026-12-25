"""Verify the release identity in the source tree using Python 3.11+."""
import argparse
import json
import re
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def versions(root=ROOT):
    def read(path):
        return (root / path).read_text(encoding='utf-8')

    npm = json.loads(read('package-lock.json'))
    manifest = tomllib.loads(read('src-tauri/Cargo.toml'))['package']
    packages = tomllib.loads(read('src-tauri/Cargo.lock'))['package']
    matches = [p for p in packages if p['name'] == manifest['name'] and 'source' not in p]
    if len(matches) != 1:
        raise ValueError('Cargo.lock must contain exactly one local application package')
    return {
        'package.json': json.loads(read('package.json'))['version'],
        'package-lock.json': npm['version'],
        'package-lock.json root': npm['packages']['']['version'],
        'src-tauri/Cargo.toml': manifest['version'],
        'src-tauri/Cargo.lock': matches[0]['version'],
        'src-tauri/tauri.conf.json': json.loads(read('src-tauri/tauri.conf.json'))['version'],
    }


def verify(values, tag=None):
    version = values['package.json']
    if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?', version):
        raise ValueError(f'Invalid application version {version!r}')
    mismatches = [f'{key}={value!r}' for key, value in values.items() if value != version]
    if mismatches:
        raise ValueError(f'Expected {version} in all files, found ' + ', '.join(mismatches))
    if tag is not None and tag != 'v' + version:
        raise ValueError(f'Expected tag v{version}, got {tag!r}')
    return version


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--tag', help='Check the exact tag used for a release')
    args = parser.parse_args()
    try:
        current = verify(versions(), args.tag)
    except (KeyError, TypeError, ValueError, OSError) as error:
        parser.error(str(error))
    print(f'Checked application and lockfile versions for Keyboard Hub {current}')
