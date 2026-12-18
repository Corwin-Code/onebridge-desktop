"""Preflight for the two OneBridge release paths. Never print credential values."""
import json
import os
import re
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REQUIRED = (
    "ONEBRIDGE_APPLE_CERTIFICATE",
    "ONEBRIDGE_APPLE_CERT_PASSWORD",
    "ONEBRIDGE_APPLE_ID",
    "ONEBRIDGE_APPLE_APP_PASSWORD",
    "ONEBRIDGE_APPLE_SIGNING_IDENTITY",
    "ONEBRIDGE_APPLE_TEAM_ID",
    "ONEBRIDGE_WINDOWS_PFX",
    "ONEBRIDGE_WINDOWS_PFX_PASSWORD",
    "ONEBRIDGE_WINDOWS_TIMESTAMP_URL",
)


def product_version(root=ROOT):
    tauri = json.loads((root / "src-tauri/tauri.conf.json").read_bytes())
    cargo = tomllib.loads((root / "src-tauri/Cargo.toml").read_text(encoding="utf-8"))
    versions = {
        tauri["version"], tauri["bundle"]["windows"]["wix"]["version"],
        cargo["package"]["version"], json.loads((root / "package.json").read_bytes())["version"],
    }
    if len(versions) != 1 or not re.fullmatch(r"\d+\.\d+\.\d+", tauri["version"]):
        raise ValueError("Expected one matching desktop version in Tauri, WiX, Cargo and package.json")
    return tauri["version"]


def preview_allowed(event, ref, version, requested):
    if event == "push":
        if ref != f"refs/tags/v{version}":
            raise ValueError("Only the tag matching the desktop version can be released")
        return False
    if event == "workflow_dispatch":
        return requested == "true"
    raise ValueError("Unexpected release event")


def check_credentials(env):
    missing = [key for key in REQUIRED if not env.get(key, "").strip()]
    if missing:
        raise ValueError("Missing required signing configuration: " + ", ".join(missing))
    private = bool(env.get("ONEBRIDGE_UPDATE_PRIVATE_KEY", "").strip())
    public = bool(env.get("ONEBRIDGE_UPDATER_PUBLIC_KEY", "").strip())
    if not (private and public) and (private or public or env.get("ONEBRIDGE_UPDATE_KEY_PASSWORD")):
        print("::warning::Incomplete optional updater key pair. Skipping updater artifacts.")
    return private and public


def main():
    env = os.environ
    if sys.argv[1:] == ["plan"]:
        version = product_version()
        preview = preview_allowed(env["GITHUB_EVENT_NAME"], env["GITHUB_REF"], version,
                                  env.get("ALLOW_UNSIGNED_PREVIEW"))
        outputs = {"version": version, "preview": str(preview).lower()}
    elif sys.argv[1:] == ["credentials"]:
        outputs = {"updater": str(check_credentials(env)).lower()}
    else:
        raise SystemExit("Expected plan or credentials")
    with open(env["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
        for key, value in outputs.items():
            print(f"{key}={value}", file=out)


if __name__ == "__main__":
    try:
        main()
    except ValueError as error:
        sys.exit(str(error))
