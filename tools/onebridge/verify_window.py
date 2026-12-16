"""Compare the desktop renderer against the committed server reference and its offline build."""
import argparse
import hashlib
from pathlib import Path

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def manifest(root):
    return {p.relative_to(root).as_posix(): digest(p) for p in root.rglob('*') if p.is_file() and p.name != ".DS_Store"}

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('server', type=Path)
    parser.add_argument('built', type=Path)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    server = args.server / 'deploy/onebridge-site/window'
    reference = root / 'design/onebridge'
    if digest(server / 'desktop-source.html') != digest(reference / 'desktop-source.html'):
        raise SystemExit('Different desktop prototypes')
    expected = manifest(args.built)
    actual = manifest(root / 'src/public/window')
    changed = sorted(k for k in expected.keys() | actual.keys() if expected.get(k) != actual.get(k))
    if not expected or changed:
        raise SystemExit('Different compiled desktop assets: ' + ', '.join(changed))
    print(f'PASS: matching desktop reference and {len(expected)} compiled assets')
