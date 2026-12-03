"""Create an unpublished update manifest from two signed invitation artifacts."""
import argparse
import base64
import datetime
import hashlib
import json
from pathlib import Path
from urllib.parse import quote

BASE = "https://github.com/Corwin-Code/onebridge-desktop/releases/download/"

def entry(path, url):
    signature = path.with_name(path.name + ".sig").read_text(encoding="ascii").strip()
    decoded = base64.b64decode(signature, validate=True)
    if not decoded.startswith(b"untrusted comment:") or b"\n" not in decoded:
        raise ValueError("Missing Tauri updater signature envelope")
    return {"signature": signature, "url": url + quote(path.name, safe="")}

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("artifacts", type=Path)
    p.add_argument("output", type=Path)
    args = p.parse_args()
    version = json.loads((Path(__file__).resolve().parents[2] / "src-tauri/tauri.conf.json").read_text())["version"]
    url = BASE + "v" + quote(version, safe="") + "/"
    platforms, checksums = {}, {}
    for pattern, targets in [("*.app.tar.gz", ["darwin-aarch64", "darwin-x86_64"]), ("*.msi", ["windows-x86_64"])]:
        candidates = list(args.artifacts.rglob(pattern))
        if len(candidates) != 1:
            raise ValueError(f"Expected exactly one signed artifact matching {pattern}")
        asset = candidates[0]
        item = entry(asset, url)
        for platform in targets:
            platforms[platform] = item
        digest = hashlib.sha256()
        with asset.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
        checksums[asset.name] = digest.hexdigest()
    args.output.mkdir(parents=True, exist_ok=True)
    now = datetime.datetime.now(datetime.timezone.utc).isoformat()
    (args.output / "latest.json").write_text(json.dumps({"version":version,"pub_date":now,"platforms":platforms},indent=2)+"\n")
    (args.output / "SHA256SUMS").write_text("".join(f"{v}  {k}\n" for k,v in sorted(checksums.items())))

if __name__ == "__main__":
    main()
