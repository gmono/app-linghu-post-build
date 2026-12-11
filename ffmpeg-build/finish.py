#!/usr/bin/env python3
"""仅在实际WASM检查通过后，形成候选核心与完整来源清单。"""
import json
from pathlib import Path
import shutil
import sys

from prepare import digest

root = Path(sys.argv[1]).resolve()
delivery = root / "delivery"
report = json.loads((delivery / "check/core-check.json").read_text())
if report.get("passed") is not True:
    raise ValueError("实际WASM检查尚未通过")
output = delivery / "core"
output.mkdir()
files = []
for name in ("ffmpeg-core.js", "ffmpeg-core.wasm"):
    source = root / "binary/dist/esm" / name
    checked = next(item for item in report["sourceFiles"] if item["file"] == name)
    if checked["bytes"] != source.stat().st_size or checked["sha256"] != digest(source):
        raise ValueError("当前核心与实际WASM验收文件不一致")
    target = output / name
    shutil.copy2(source, target)
    files.append({"file": "core/" + name, "bytes": target.stat().st_size, "sha256": digest(target)})
bundle = delivery / "ffmpeg-corresponding-source.tar.gz"
files.append({"file": bundle.name, "bytes": bundle.stat().st_size, "sha256": digest(bundle)})
provenance = json.loads((root / "source-provenance.json").read_text())
provenance.update({"files": files, "wasmCliVerificationPassed": True,
                   "longTermSourceDistributionArranged": False, "productLicenseBoundaryResolved": False})
(delivery / "manifest.json").write_text(json.dumps(provenance, ensure_ascii=False, indent=2) + "\n")
print(json.dumps({"wasmCliVerificationPassed": True, "files": files}, ensure_ascii=False))
