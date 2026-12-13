"""只处理模拟器诊断副本，保持原始程序包及 Apple 工程不变。"""
import argparse
import plistlib
import shutil
from pathlib import Path


def copy_simulator_app(source: Path, target: Path) -> None:
    for candidate in sorted(source.rglob("*.app")):
        plist = candidate / "Info.plist"
        if candidate.is_symlink() or plist.is_symlink() or not plist.is_file():
            continue
        with plist.open("rb") as stream:
            info = plistlib.load(stream)
        if (info.get("DTPlatformName") != "iphonesimulator"
                or info.get("CFBundleIdentifier") != "com.linghu.post"):
            continue
        executable = info.get("CFBundleExecutable")
        if (not isinstance(executable, str) or not executable
                or Path(executable).name != executable or (candidate / executable).is_symlink()
                or not (candidate / executable).is_file()):
            continue
        # copytree 要求目标不存在，避免 cp -R 把应用套进同名目录。
        shutil.copytree(candidate, target, symlinks=True)
        if executable != "LinghuPost":
            (target / executable).rename(target / "LinghuPost")
            info["CFBundleExecutable"] = "LinghuPost"
        info.setdefault("NSMicrophoneUsageDescription", "按住说话时使用麦克风。")
        info.setdefault("NSSpeechRecognitionUsageDescription", "使用系统语音识别。")
        with (target / "Info.plist").open("wb") as stream:
            plistlib.dump(info, stream, fmt=plistlib.FMT_BINARY)
        return
    raise FileNotFoundError("未找到带主可执行文件的目标模拟器应用")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("target", type=Path)
    args = parser.parse_args()
    copy_simulator_app(args.source, args.target)
