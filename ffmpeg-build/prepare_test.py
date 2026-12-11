"""验证归档完整性及越界拒绝，避免源码包悄悄使用错误输入。"""
import io
import importlib.util
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import Mock
import zipfile

from prepare import digest, source_archive, unpack


spec = importlib.util.spec_from_file_location("npm_install", Path(__file__).with_name("npm-install.py"))
npm_install = importlib.util.module_from_spec(spec)
spec.loader.exec_module(npm_install)
spec = importlib.util.spec_from_file_location("npm_evidence", Path(__file__).with_name("npm-evidence.py"))
npm_evidence = importlib.util.module_from_spec(spec)
spec.loader.exec_module(npm_evidence)


class NpmEvidenceTests(unittest.TestCase):
    def fixture(self, root, version="8.7.1", missing=False):
        packages = {"": {}, "node_modules/acorn": {"version": "8.7.1"},
                    "node_modules/eslint": {"version": "8.16.0", "dev": True},
                    "node_modules/foreign": {"version": "1.0.0", "optional": True, "os": ["darwin"]}}
        (root / "package-lock.json").write_text(json.dumps({"lockfileVersion": 2, "packages": packages}))
        if not missing:
            target = root / "node_modules/acorn/package.json"
            target.parent.mkdir(parents=True)
            target.write_text(json.dumps({"name": "acorn", "version": version}))

    def test_inventory_checks_actual_versions_without_requiring_omitted_dev_or_foreign(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self.fixture(root)
            report = npm_evidence.inventory(root)
            self.assertEqual(len(report["installed"]), 1)
            self.assertEqual(report["installed"][0]["version"], "8.7.1")
            self.assertEqual(report["omittedForeignOptional"], ["node_modules/foreign"])

    def test_missing_or_wrong_version_production_module_fails(self):
        for missing, version in ((True, "8.7.1"), (False, "9.0.0")):
            with self.subTest(missing=missing), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                self.fixture(root, version, missing)
                with self.assertRaisesRegex(ValueError, "生产依赖"):
                    npm_evidence.inventory(root)


class NpmInstallTests(unittest.TestCase):
    def test_network_failures_retry_every_five_seconds_without_internal_retry(self):
        run = Mock(side_effect=[
            subprocess.CompletedProcess([], 1, '{"error":{"code":"ECONNRESET"}}'),
            subprocess.CompletedProcess([], 1, '{"error":{"code":"E503"}}'),
            subprocess.CompletedProcess([], 0, '{"added":2}'),
        ])
        sleep = Mock()
        self.assertEqual(npm_install.install(run, sleep), 0)
        self.assertEqual([call.args for call in sleep.call_args_list], [(5,), (5,)])
        for call in run.call_args_list:
            self.assertIn("--fetch-retries=0", call.args[0])

    def test_authentication_integrity_and_lock_errors_do_not_retry(self):
        for code in ("E401", "E403", "E404", "EINTEGRITY", "EUSAGE"):
            with self.subTest(code=code):
                run = Mock(return_value=subprocess.CompletedProcess([], 1, '{"error":{"code":"' + code + '"}}'))
                sleep = Mock()
                self.assertEqual(npm_install.install(run, sleep), 1)
                run.assert_called_once()
                sleep.assert_not_called()

    def test_signal_or_non_json_failure_does_not_retry(self):
        for status, output, expected in ((-9, '{"error":{"code":"ECONNRESET"}}', 137),
                                         (134, "invalid array length", 134)):
            with self.subTest(status=status):
                run = Mock(return_value=subprocess.CompletedProcess([], status, output))
                sleep = Mock()
                self.assertEqual(npm_install.install(run, sleep), expected)
                sleep.assert_not_called()

    def test_stop_interrupts_network_retry(self):
        run = Mock(return_value=subprocess.CompletedProcess([], 1, '{"error":{"code":"ETIMEDOUT"}}'))
        sleep = Mock(side_effect=KeyboardInterrupt)
        with self.assertRaises(KeyboardInterrupt):
            npm_install.install(run, sleep)
        run.assert_called_once()


class SourceInputTests(unittest.TestCase):
    def test_wrong_cached_hash_is_rejected_without_download_or_overwrite(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            file = root / "source.tar.gz"
            file.write_bytes(b"different input")
            source = {"id": "fixture", "file": file.name, "bytes": file.stat().st_size,
                      "sha256": "0" * 64, "sourceUrl": "https://invalid.invalid/never"}
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                source_archive(source, root)
            self.assertEqual(file.read_bytes(), b"different input")

    def test_tar_traversal_and_link_escape_are_rejected(self):
        for name, link in [("../escaped", None), ("source/link", "../../escaped")]:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                file = root / "source.tar"
                with tarfile.open(file, "w") as archive:
                    entry = tarfile.TarInfo(name)
                    if link:
                        entry.type = tarfile.SYMTYPE
                        entry.linkname = link
                        archive.addfile(entry)
                    else:
                        entry.size = 4
                        archive.addfile(entry, io.BytesIO(b"data"))
                with self.assertRaises((ValueError, tarfile.FilterError)):
                    unpack(file, root / "extract")
                self.assertFalse((root / "escaped").exists())

    def test_zip_traversal_is_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            file = root / "source.zip"
            with zipfile.ZipFile(file, "w") as archive:
                archive.writestr("../escaped", "data")
            with self.assertRaises(ValueError):
                unpack(file, root / "extract")
            self.assertFalse((root / "escaped").exists())

    def test_regular_files_and_in_tree_symlink_survive(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            file = root / "source.tar"
            with tarfile.open(file, "w") as archive:
                entry = tarfile.TarInfo("source/code.txt")
                entry.size = 4
                archive.addfile(entry, io.BytesIO(b"data"))
                link = tarfile.TarInfo("source/link")
                link.type = tarfile.SYMTYPE
                link.linkname = "code.txt"
                archive.addfile(link)
            extracted = unpack(file, root / "extract")
            self.assertEqual((extracted / "link").read_text(), "data")
            self.assertEqual(digest(extracted / "code.txt"), "3a6eb0790f39ac87c94f3856b2dd2c5d110e6811602261a9a923d3bb23adc8b7")

    def test_zip_preserves_legal_link_but_rejects_escape(self):
        for link, allowed in [("../code.txt", True), ("../../../escaped", False)]:
            with self.subTest(link=link), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                file = root / "source.zip"
                with zipfile.ZipFile(file, "w") as archive:
                    archive.writestr("source/code.txt", "data")
                    entry = zipfile.ZipInfo("source/inner/link")
                    entry.create_system = 3
                    entry.external_attr = 0o120777 << 16
                    archive.writestr(entry, link)
                if allowed:
                    extracted = unpack(file, root / "extract")
                    self.assertTrue((extracted / "inner/link").is_symlink())
                    self.assertEqual((extracted / "inner/link").read_text(), "data")
                else:
                    with self.assertRaisesRegex(ValueError, "链接越界"):
                        unpack(file, root / "extract")


if __name__ == "__main__":
    unittest.main()
