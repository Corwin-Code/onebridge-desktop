"""Verify the desktop lock against a server checkout or an explicitly supplied JSON."""
import argparse
import hashlib
import json
import subprocess
from pathlib import Path

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("server", type=Path)
    parser.add_argument("--pinned-commit", action="store_true",
                        help="verify the committed bytes of the checked-out, pinned Git revision")
    args = parser.parse_args()
    lock = json.loads((Path(__file__).resolve().parents[2] / "contracts/onebridge/lock.json").read_text())
    if args.pinned_commit:
        git = ["git", "-C", str(args.server)]
        revision = subprocess.check_output(git + ["rev-parse", "HEAD"], text=True).strip()
        if revision != lock["commit"]:
            raise SystemExit("Wrong server revision for the desktop contract lock")
        raw = subprocess.check_output(git + ["cat-file", "blob", revision + ":" + lock["path"]])
    else:
        path = args.server / lock["path"] if args.server.is_dir() else args.server
        raw = path.read_bytes()
    contract = json.loads(raw)
    if (hashlib.sha256(raw).hexdigest(), contract["info"]["version"], contract["openapi"]) != (
        lock["sha256"], lock["version"], lock["openapi"]
    ):
        raise SystemExit("OneBridge contract version or SHA-256 mismatch")
    print(f'{lock["version"]} OpenAPI {lock["openapi"]} SHA-256 {lock["sha256"]}')

if __name__ == "__main__":
    main()
