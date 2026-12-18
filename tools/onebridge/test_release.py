"""Offline policy and artifact tests. No credentials or platform SDKs required."""
import base64
import contextlib
import io
import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from release_config import REQUIRED, check_credentials, preview_allowed, product_version
from update_manifest import assemble, stage


class ReleasePolicyTests(unittest.TestCase):
    def test_push_cannot_opt_out_even_with_preview_input(self):
        version = product_version()
        self.assertFalse(preview_allowed("push", f"refs/tags/v{version}", version, "true"))
        for ref in ("refs/heads/main", "refs/tags/v0.0.0-wrong", "refs/tags/unrelated"):
            with self.subTest(ref=ref), self.assertRaises(ValueError):
                preview_allowed("push", ref, version, "true")

    def test_only_explicit_dispatch_is_unsigned(self):
        for value in (None, "", "false", "yes", "true"):
            result = preview_allowed("workflow_dispatch", "refs/tags/v1.0.0", "1.0.0", value)
            self.assertEqual(result, value == "true")
        with self.assertRaises(ValueError):
            preview_allowed("pull_request", "refs/heads/main", "1.0.0", "true")

    def test_every_platform_setting_required_without_disclosing_values(self):
        for missing in REQUIRED:
            env = dict.fromkeys(REQUIRED, "configured")
            env[missing] = "  "
            with self.subTest(missing=missing), self.assertRaisesRegex(ValueError, missing) as err:
                check_credentials(env)
            self.assertNotIn("configured", str(err.exception))

    def test_updater_pair_optional_and_unencrypted_key_supported(self):
        env = dict.fromkeys(REQUIRED, "configured")
        self.assertFalse(check_credentials(env))
        env["ONEBRIDGE_UPDATER_PUBLIC_KEY"] = "configured"
        with contextlib.redirect_stdout(io.StringIO()) as log:
            self.assertFalse(check_credentials(env))
        self.assertIn("Skipping updater artifacts", log.getvalue())
        env["ONEBRIDGE_UPDATE_PRIVATE_KEY"] = "configured"
        self.assertTrue(check_credentials(env))
        env["ONEBRIDGE_UPDATE_KEY_PASSWORD"] = "configured"
        self.assertTrue(check_credentials(env))


class InstallerTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.source = self.root / "incoming"
        self.out = self.root / "out"
        self.mac = self.root / "universal-apple-darwin/release/bundle"
        self.win = self.root / "release/bundle"
        for folder in (self.mac / "dmg", self.mac / "macos", self.win / "msi", self.win / "nsis"):
            folder.mkdir(parents=True)
        self.assets = [self.mac / "dmg/a.dmg", self.win / "msi/b.msi", self.win / "nsis/c-setup.exe"]
        for asset in self.assets:
            asset.write_bytes(asset.name.encode())
        (self.win.parent / "onebridge.exe").write_bytes(b"exclude standalone binary")

    def stages(self, unsigned=False, updater=False):
        for platform in ("macOS", "Windows"):
            stage(platform, self.source / platform, unsigned, updater, self.root)

    def assert_checksums(self, expected):
        expected_lines = b"".join(
            f"{hashlib.sha256(data).hexdigest()}  {name}\n".encode()
            for name, data in sorted(expected.items())
        )
        self.assertEqual((self.out / "SHA256SUMS.txt").read_bytes(), expected_lines)
        self.assertEqual({p.name for p in self.out.iterdir()}, {*expected, "SHA256SUMS.txt"})

    def test_every_installer_in_final_checksum_file(self):
        self.stages()
        extra = self.source / "macOS/OneBridge Intel.dmg"
        extra.write_bytes(b"additional image")
        assemble(self.source, self.out)
        self.assert_checksums({
            "OneBridge-macOS-universal.dmg": b"a.dmg",
            "OneBridge-windows-x64.msi": b"b.msi",
            "OneBridge-windows-x64.exe": b"c-setup.exe",
            extra.name: extra.read_bytes(),
        })

    def test_preview_is_labelled_and_has_no_updater(self):
        self.stages(unsigned=True)
        assemble(self.source, self.out, unsigned=True)
        self.assert_checksums({
            "OneBridge-macOS-universal-unsigned.dmg": b"a.dmg",
            "OneBridge-windows-x64-unsigned.msi": b"b.msi",
            "OneBridge-windows-x64-unsigned.exe": b"c-setup.exe",
        })

    def test_wrong_track_is_rejected_both_ways(self):
        self.stages()
        with self.assertRaisesRegex(ValueError, "track"):
            assemble(self.source, self.out, unsigned=True)
        (self.source / "other-unsigned.dmg").write_bytes(b"preview")
        with self.assertRaisesRegex(ValueError, "track"):
            assemble(self.source, self.root / "public")

    def test_missing_format_empty_file_or_name_collision_fails(self):
        self.stages()
        for ext in ("dmg", "msi", "exe"):
            file = next(self.source.rglob("*." + ext))
            original = file.read_bytes()
            file.unlink()
            with self.subTest(ext=ext), self.assertRaisesRegex(ValueError, "Missing installers"):
                assemble(self.source, self.root / ext)
            file.write_bytes(original)
        duplicate = next(self.source.rglob("*.msi")).name
        (self.source / duplicate).write_bytes(b"duplicate")
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            assemble(self.source, self.out)
        (self.source / duplicate).unlink()
        next(self.source.rglob("*.exe")).write_bytes(b"")
        with self.assertRaisesRegex(ValueError, "empty"):
            assemble(self.source, self.root / "empty")

    def test_unexpected_files_never_reach_release(self):
        self.stages()
        (self.source / "log.txt").write_bytes(b"unrelated")
        with self.assertRaisesRegex(ValueError, "Unexpected asset"):
            assemble(self.source, self.out)

    def test_enabled_updater_requires_signatures(self):
        (self.mac / "macos/OneBridge.app.tar.gz").write_bytes(b"app")
        with self.assertRaisesRegex(ValueError, "Missing"):
            self.stages(updater=True)

    def test_optional_update_assets_are_included_and_hashed(self):
        archive = self.mac / "macos/OneBridge.app.tar.gz"
        archive.write_bytes(b"app")
        for file in [archive, *self.assets[1:]]:
            file.with_name(file.name + ".sig").write_bytes(
                base64.b64encode(b"untrusted comment: test fixture\n" + file.read_bytes())
            )
        self.stages(updater=True)
        assemble(self.source, self.out, updater=True)
        latest = (self.out / "latest.json").read_bytes()
        manifest = json.loads(latest)
        self.assertEqual(manifest["version"], product_version())
        for item in manifest["platforms"].values():
            self.assertTrue((self.out / item["url"].split("/")[-1]).is_file())
        expected = {p.name: p.read_bytes() for p in self.source.rglob("*") if p.is_file()}
        self.assert_checksums({**expected, "latest.json": latest})


if __name__ == "__main__":
    unittest.main()
