#!/usr/bin/env bash
# Runs only on the disposable signing runner, after compilation.
set -euo pipefail
: "${APPLE_CERTIFICATE:?}" "${APPLE_CERTIFICATE_PASSWORD:?}" "${APPLE_ID:?}"
: "${APPLE_PASSWORD:?}" "${APPLE_TEAM_ID:?}" "${APPLE_SIGNING_IDENTITY:?}"

bundle=src-tauri/target/universal-apple-darwin/release/bundle
app="$bundle/macos/OneBridge.app"
set --
if [[ "$UPDATER" == true ]]; then
  : "${TAURI_SIGNING_PRIVATE_KEY:?}" "${ONEBRIDGE_UPDATER_PUBLIC_KEY:?}"
  config="$RUNNER_TEMP/onebridge-updater.json"
  python -c 'import json, os; print(json.dumps({
    "bundle": {"createUpdaterArtifacts": True},
    "plugins": {"updater": {"pubkey": os.environ["ONEBRIDGE_UPDATER_PUBLIC_KEY"]}}
  }))' > "$config"
  set -- --config "$config"
fi

# Tauri imports the P12 into a temporary keychain and notarizes/staples the app.
pnpm tauri bundle --ci --target universal-apple-darwin --bundles app,dmg "$@"
unset APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD
executable=$(plutil -extract CFBundleExecutable raw "$app/Contents/Info.plist")
lipo "$app/Contents/MacOS/$executable" -verify_arch arm64 x86_64
verify_identity() {
  local info
  info=$(codesign -dv --verbose=4 "$1" 2>&1)
  grep -Fqx "Authority=$APPLE_SIGNING_IDENTITY" <<< "$info"
  grep -Fqx "TeamIdentifier=$APPLE_TEAM_ID" <<< "$info"
  grep -q '^Authority=Developer ID Application: ' <<< "$info"
}
codesign --verify --deep --strict --verbose=2 "$app"
verify_identity "$app"
xcrun stapler validate "$app"
spctl --assess --type execute --verbose "$app"

# The stapled app ticket does not cover its enclosing disk image.
shopt -s nullglob
images=("$bundle"/dmg/*.dmg)
[[ ${#images[@]} == 1 ]]
dmg="${images[0]}"
codesign --verify --strict "$dmg"
verify_identity "$dmg"
xcrun notarytool submit "$dmg" --wait --apple-id "$APPLE_ID" \
  --team-id "$APPLE_TEAM_ID" --password "$APPLE_PASSWORD" --output-format json |
  python -c 'import json, sys; sys.exit(0 if json.load(sys.stdin)["status"] == "Accepted" else "DMG notarization failed")'
xcrun stapler staple "$dmg"
xcrun stapler validate "$dmg"
codesign --verify --strict "$dmg"
spctl --assess --type open --context context:primary-signature --verbose "$dmg"
