"""Collect final OneBridge installers. Updater metadata is opt-in."""
import argparse
import base64
import datetime
import hashlib
import json
import os
import shutil
from pathlib import Path
from urllib.parse import quote

from release_config import product_version

BASE = "https://github.com/Corwin-Code/onebridge-desktop/releases/download/"
INSTALLERS = {".dmg", ".msi", ".exe"}


def exactly_one(folder, pattern):
    matches = list(folder.glob(pattern))
    if len(matches) != 1:
        raise ValueError(f"Expected exactly one {pattern} in {folder}")
    return matches[0]


def copy(source, dest):
    if source.is_symlink() or not source.is_file() or not source.stat().st_size:
        raise ValueError(f"Missing, linked or empty asset: {source.name}")
    if dest.exists():
        raise ValueError(f"Duplicate asset: {dest.name}")
    shutil.copyfile(source, dest)


def stage(platform, output, unsigned, updater, target=Path("src-tauri/target")):
    """Copy only files from the bundle directories checked by the platform jobs."""
    suffix = "-unsigned" if unsigned else ""
    if platform == "macOS":
        root = target / "universal-apple-darwin/release/bundle"
        assets = [(exactly_one(root / "dmg", "*.dmg"), f"OneBridge-macOS-universal{suffix}.dmg")]
        if updater:
            assets.append((exactly_one(root / "macos", "*.app.tar.gz"), "OneBridge.app.tar.gz"))
    elif platform == "Windows":
        root = target / "release/bundle"
        assets = [(exactly_one(root / folder, "*" + ext), f"OneBridge-windows-x64{suffix}{ext}")
                  for folder, ext in (("msi", ".msi"), ("nsis", ".exe"))]
    else:
        raise ValueError("Unsupported platform")
    output.mkdir(parents=True)
    for source, name in assets:
        copy(source, output / name)
        if updater and source.suffix != ".dmg":
            copy(source.with_name(source.name + ".sig"), output / (name + ".sig"))


def write_updater(folder):
    version = product_version()
    base = BASE + "v" + version + "/"
    platforms = {}
    for pattern, targets in (
        ("*.app.tar.gz", ["darwin-aarch64", "darwin-x86_64"]),
        ("*.msi", ["windows-x86_64", "windows-x86_64-msi"]),
        ("*.exe", ["windows-x86_64-nsis"]),
    ):
        path = exactly_one(folder, pattern)
        signature = path.with_name(path.name + ".sig").read_text(encoding="ascii").strip()
        decoded = base64.b64decode(signature, validate=True)
        if not decoded.startswith(b"untrusted comment:") or b"\n" not in decoded:
            raise ValueError(f"Invalid updater signature envelope for {path.name}")
        for target in targets:
            platforms[target] = {"signature": signature, "url": base + quote(path.name, safe="")}
    manifest = {
        "version": version,
        "pub_date": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "platforms": platforms,
    }
    (folder / "latest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


def assemble(source, output, unsigned=False, updater=False):
    """Flatten separate runner artifacts without overwriting files or mixing tracks."""
    if unsigned and updater:
        raise ValueError("An unsigned preview cannot have updater artifacts")
    output.mkdir(parents=True)
    found = set()
    for path in sorted(source.rglob("*")):
        if path.is_symlink():
            raise ValueError("Linked artifacts are not allowed")
        if path.is_dir():
            continue
        ext = path.suffix.lower()
        if ext in INSTALLERS:
            if path.stem.lower().endswith("-unsigned") != unsigned:
                raise ValueError("Installer does not belong to the selected release track")
            found.add(ext)
        elif not (updater and path.name.endswith((".app.tar.gz", ".app.tar.gz.sig", ".msi.sig", ".exe.sig"))):
            raise ValueError(f"Unexpected asset: {path.name}")
        if any(char in path.name for char in "\r\n\\") or path.name.startswith((".", "-")):
            raise ValueError("Unsafe asset name")
        copy(path, output / path.name)
    if found != INSTALLERS:
        raise ValueError("Missing installers: " + ", ".join(sorted(INSTALLERS - found)))
    if updater:
        write_updater(output)

    # Hash the final, stapled/signed bytes under the names that will be published.
    lines = []
    for path in sorted(output.iterdir()):
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        lines.append(f"{digest}  {path.name}\n")
    (output / "SHA256SUMS.txt").write_bytes("".join(lines).encode("utf-8"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stage", action="store_true", help="Stage one platform before upload")
    parser.add_argument("source", help="Runner OS for stage, downloaded artifacts directory for assemble")
    parser.add_argument("output", type=Path)
    parser.add_argument("--unsigned", action="store_true")
    args = parser.parse_args()
    updater = not args.unsigned and os.environ.get("UPDATER") == "true"
    if args.stage:
        stage(args.source, args.output, args.unsigned, updater)
    else:
        assemble(Path(args.source), args.output, args.unsigned, updater)


if __name__ == "__main__":
    main()
