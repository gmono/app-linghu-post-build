"""验证归档完整性及越界拒绝，避免源码包悄悄使用错误输入。"""
import io
from pathlib import Path
import tarfile
import tempfile
import unittest
import zipfile

from prepare import digest, source_archive, unpack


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
