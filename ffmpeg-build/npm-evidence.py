#!/usr/bin/env python3
"""核对实际SDK生产依赖；不依赖旧npm ls对omit与跨平台可选包的错误诊断。"""

import hashlib
import json
from pathlib import Path
import subprocess
import sys


def allowed(values, current):
    if not values:
        return True
    included = [value for value in values if not value.startswith("!")]
    return "!" + current not in values and (not included or current in included)


def inventory(root, platform="linux", cpu="x64"):
    lock_bytes = (root / "package-lock.json").read_bytes()
    lock = json.loads(lock_bytes)
    if lock.get("lockfileVersion") != 2 or not isinstance(lock.get("packages"), dict):
        raise ValueError("SDK必须使用锁定的npm v2清单")
    installed, omitted = [], []
    for relative, expected in sorted(lock["packages"].items()):
        if not relative or expected.get("dev"):
            continue
        if not allowed(expected.get("os"), platform) or not allowed(expected.get("cpu"), cpu):
            if not expected.get("optional"):
                raise ValueError("必需的SDK依赖不兼容当前平台：" + relative)
            omitted.append(relative)
            continue
        file = root / relative / "package.json"
        if not file.is_file():
            raise ValueError("SDK锁定生产依赖缺失：" + relative)
        actual = json.loads(file.read_text())
        if actual.get("version") != expected.get("version"):
            raise ValueError("SDK生产依赖版本不符：" + relative)
        installed.append({"path": relative, "name": actual.get("name"), "version": actual["version"],
                          "resolved": expected.get("resolved"), "integrity": expected.get("integrity")})
    if not installed:
        raise ValueError("SDK实际生产依赖清单为空")
    return {"packageLockSha256": hashlib.sha256(lock_bytes).hexdigest(),
            "platform": platform, "cpu": cpu, "installed": installed,
            "omittedForeignOptional": omitted, "devDependenciesOmitted": True}


if __name__ == "__main__":
    root = Path.cwd()
    report = inventory(root)
    # 验证优化器使用的实际Node模块，而不只是列出package.json。
    subprocess.run(["node", "-e", "require('acorn').parse('var a = 1', {ecmaVersion: 2020});"
                    "require('./third_party/terser/terser');"
                    "require('google-closure-compiler');require('html-minifier-terser');"], check=True)
    report["optimizerModulesLoadVerified"] = True
    Path(sys.argv[1]).write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print("SDK实际生产依赖与优化器加载核对通过：" + str(len(report["installed"])) + "项", flush=True)
