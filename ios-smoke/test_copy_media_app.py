"""在本地先检查模拟器包选择、复制与原件保护。"""
import plistlib
import runpy
import tempfile
import unittest
from pathlib import Path

copy_app = runpy.run_path(str(Path(__file__).with_name("copy-media-app.py")))["copy_simulator_app"]


class SimulatorCopyTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "build"
        self.target = Path(temp.name) / "LinghuPost.app"

    def package(self, name="灵狐", fmt=plistlib.FMT_BINARY, **fields):
        app = self.root / "Release 模拟器" / (name + ".app")
        app.mkdir(parents=True)
        info = dict(DTPlatformName="iphonesimulator", CFBundleIdentifier="com.linghu.post",
                    CFBundleExecutable=name, NSMicrophoneUsageDescription="保留原值")
        info.update(fields)
        (app / "Info.plist").write_bytes(plistlib.dumps(info, fmt=fmt))
        (app / name).write_bytes(b"fixture")
        (app / name).chmod(0o755)
        return app

    def test_binary_original_preserved(self):
        app = self.package()
        original = (app / "Info.plist").read_bytes()
        copy_app(self.root, self.target)
        self.assertEqual((app / "Info.plist").read_bytes(), original)
        self.assertEqual((app / "灵狐").read_bytes(), b"fixture")
        self.assertEqual((self.target / "LinghuPost").read_bytes(), b"fixture")
        info = plistlib.loads((self.target / "Info.plist").read_bytes())
        self.assertEqual(info["CFBundleExecutable"], "LinghuPost")
        self.assertEqual(info["NSMicrophoneUsageDescription"], "保留原值")
        self.assertIn("NSSpeechRecognitionUsageDescription", info)

    def test_xml_ascii(self):
        self.package("LinghuPost", fmt=plistlib.FMT_XML)
        copy_app(self.root, self.target)
        self.assertEqual((self.target / "LinghuPost").read_bytes(), b"fixture")

    def test_wrong_platform_or_bundle(self):
        self.package("设备", DTPlatformName="iphoneos")
        self.package("其他应用", CFBundleIdentifier="com.example.other")
        with self.assertRaises(FileNotFoundError):
            copy_app(self.root, self.target)
        self.assertFalse(self.target.exists())

    def test_invalid_executable(self):
        self.package("缺失", CFBundleExecutable="不存在")
        self.package("相对路径", CFBundleExecutable="../缺失.app/缺失")
        self.package("无效字段", CFBundleExecutable=123)
        with self.assertRaises(FileNotFoundError):
            copy_app(self.root, self.target)

    def test_existing_target(self):
        self.package()
        self.target.mkdir()
        with self.assertRaises(FileExistsError):
            copy_app(self.root, self.target)
        self.assertEqual(list(self.target.iterdir()), [])

    def test_symlink_cannot_rewrite_original(self):
        app = self.package()
        (app / "Info.plist").rename(self.root / "original")
        (app / "Info.plist").symlink_to(self.root / "original")
        with self.assertRaises(FileNotFoundError):
            copy_app(self.root, self.target)


if __name__ == "__main__":
    unittest.main()
