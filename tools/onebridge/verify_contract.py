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
    contracts = [lock, lock["desktop_auth"], lock["legacy"], lock["model_catalog"], lock["account_sync"]] if args.server.is_dir() else [lock]
    if args.pinned_commit:
        git = ["git", "-C", str(args.server)]
        revision = subprocess.check_output(git + ["rev-parse", "HEAD"], text=True).strip()
        if revision != lock["commit"]:
            raise SystemExit("Wrong server revision for the desktop contract lock")
    for expected in contracts:
        if args.pinned_commit:
            raw = subprocess.check_output(git + ["cat-file", "blob", revision + ":" + expected["path"]])
        else:
            path = args.server / expected["path"] if args.server.is_dir() else args.server
            raw = path.read_bytes()
        contract = json.loads(raw)
        observed = hashlib.sha256(raw).hexdigest(), contract["info"]["version"], contract["openapi"]
        if observed != (expected["sha256"], expected["version"], expected["openapi"]):
            raise SystemExit("OneBridge contract version or SHA-256 mismatch: " + expected["path"])
        if expected is lock:
            # Desktop reads the profile before both single and bulk takeovers.
            for endpoint in ("profile", "devices"):
                parameters = contract["paths"]["/api/v1/client/" + endpoint]["get"]["parameters"]
                versions = [p["schema"]["const"] for p in parameters
                            if p.get("in") == "header" and p.get("name") == "OneBridge-Contract"]
                if versions != [lock["version"]]:
                    raise SystemExit("Device contract header mismatch: " + endpoint)
            profile = contract["components"]["schemas"]["Profile"]["properties"]
            if set(profile["contract_version"]["enum"]) != {lock["version"], lock["legacy"]["version"]}:
                raise SystemExit("Unexpected device profile version")
        print(f'{expected["version"]} OpenAPI {expected["openapi"]} SHA-256 {expected["sha256"]}')


if __name__ == "__main__":
    main()
