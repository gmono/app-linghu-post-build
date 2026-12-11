#!/usr/bin/env python3
"""复用上游配方，只从已锁定归档生成独立构建上下文。"""

import argparse
import difflib
import hashlib
import http.client
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import socket
import tarfile
import time
import urllib.error
import urllib.request
import zipfile


RECIPE = Path(__file__).resolve().parent


def digest(file, algorithm="sha256"):
    result = hashlib.new(algorithm)
    with Path(file).open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def verify_archive(file, source):
    if file.stat().st_size != source["bytes"] or digest(file) != source["sha256"]:
        raise ValueError(f"源码归档大小或SHA-256不符：{source['id']}")
    if "sha512" in source and digest(file, "sha512") != source["sha512"]:
        raise ValueError(f"源码归档SHA-512不符：{source['id']}")


def source_archive(source, cache):
    file = cache / source["file"]
    file.parent.mkdir(parents=True, exist_ok=True)
    if file.exists():
        verify_archive(file, source)
        return file
    partial = file.with_name(file.name + ".partial")
    while True:
        try:
            request = urllib.request.Request(source["sourceUrl"], headers={"User-Agent": "linghu-ffmpeg-source-build/1"})
            with urllib.request.urlopen(request, timeout=30) as response, partial.open("wb") as output:
                size = 0
                while chunk := response.read(1024 * 1024):
                    size += len(chunk)
                    if size > source["bytes"]:
                        raise ValueError(f"源码下载超过锁定字节数：{source['id']}")
                    output.write(chunk)
            verify_archive(partial, source)
            partial.replace(file)
            return file
        except urllib.error.HTTPError as error:
            if error.code not in (408, 429, 500, 502, 503, 504):
                raise
            print(f"源码下载HTTP {error.code}，5秒后重试：{source['id']}", flush=True)
        except (urllib.error.URLError, TimeoutError, socket.timeout, ConnectionError, http.client.HTTPException) as error:
            print(f"源码下载网络错误，5秒后重试：{source['id']}，{type(error).__name__}", flush=True)
        finally:
            partial.unlink(missing_ok=True)
        time.sleep(5)


def safe_name(name):
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts or "\\" in name or not path.parts:
        raise ValueError(f"源码归档路径越界：{name}")
    return path


def unpack(file, destination):
    """先校验所有路径，再以标准库data filter处理tar链接和权限。"""
    destination.mkdir()
    if zipfile.is_zipfile(file):
        with zipfile.ZipFile(file) as archive:
            entries = archive.infolist()
            links = []
            for entry in entries:
                safe_name(entry.filename)
                if (entry.external_attr >> 16) & 0o170000 == 0o120000:
                    if entry.file_size > 4096:
                        raise ValueError("ZIP源码链接过长")
                    link = archive.read(entry).decode("utf-8")
                    if PurePosixPath(link).is_absolute() or "\\" in link:
                        raise ValueError("ZIP源码链接越界")
                    target = destination / entry.filename
                    if not (target.parent / link).resolve().is_relative_to(destination.resolve()):
                        raise ValueError("ZIP源码链接越界")
                    links.append((target, link))
            # zipfile先将链接载荷写成普通文件，避免解压文件时经过链接。
            archive.extractall(destination)
            for target, link in links:
                target.unlink()
                target.symlink_to(link)
            for target, _ in links:
                if not target.resolve().is_relative_to(destination.resolve()):
                    raise ValueError("ZIP源码链接链越界")
    else:
        with tarfile.open(file) as archive:
            for entry in archive.getmembers():
                safe_name(entry.name)
                if entry.isdev() or entry.isfifo():
                    raise ValueError("源码不接受设备或FIFO节点")
            archive.extractall(destination, filter="data")
    roots = list(destination.iterdir())
    if len(roots) != 1 or not roots[0].is_dir() or roots[0].is_symlink():
        raise ValueError(f"源码归档应只有一个顶层目录：{file.name}")
    return roots[0]


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f"上游配方锚点应恰好出现一次：{old}")
    return text.replace(old, new)


def patch_context(context, lock):
    changes = []

    def write_patch(file, before, after):
        relative = file.relative_to(context).as_posix()
        changes.extend(difflib.unified_diff(before.splitlines(True), after.splitlines(True),
                                          fromfile="a/" + relative, tofile="b/" + relative))
        file.write_text(after)

    dockerfile = context / "Dockerfile"
    original = dockerfile.read_text()
    updated = replace_once(original, "# syntax=docker/dockerfile-upstream:master-labs\n", "")
    updated = replace_once(updated, "FROM emscripten/emsdk:3.1.40 AS emsdk-base", f"FROM {lock['emsdkImage']} AS emsdk-base")
    updated = replace_once(updated, "ARG EXTRA_CFLAGS", "ARG BUILD_JOBS=2\nENV BUILD_JOBS=$BUILD_JOBS\nENV EM_CORES=$BUILD_JOBS\nENV CMAKE_BUILD_PARALLEL_LEVEL=$BUILD_JOBS\nARG EXTRA_CFLAGS")
    # 清除镜像预编译Emscripten缓存，以锁定源码重建实际链接的系统库和SDL2。
    updated = replace_once(updated, "# Build x264", "RUN rm -rf /emsdk/upstream/emscripten\nCOPY vendor/emscripten /emsdk/upstream/emscripten\nCOPY vendor/sdl2 /vendor-sdl2\nENV EMCC_LOCAL_PORTS=sdl2=/vendor-sdl2\n\n# Build x264")
    updated = replace_once(updated, "# Build x264", "COPY build/linghu-install-build-npm.py /usr/local/bin/linghu-install-build-npm.py\nCOPY build/linghu-npm-evidence.py /usr/local/bin/linghu-npm-evidence.py\nRUN cd /emsdk/upstream/emscripten && python3 /usr/local/bin/linghu-install-build-npm.py && python3 /usr/local/bin/linghu-npm-evidence.py /tmp/linghu-build-npm-dependencies.json\n\n# Build x264")
    updated = replace_once(updated, "# Build x264", "COPY build/linghu-capture-build.sh /usr/local/bin/linghu-capture-build\nRUN printf 'int main(void) { return 0; }\\n' > /tmp/linghu-compiler-check.c && emcc $CFLAGS $LDFLAGS /tmp/linghu-compiler-check.c -o /tmp/linghu-compiler-check.js\n\n# Build x264")
    updated = updated.replace("RUN bash -x /src/build.sh", "RUN bash /usr/local/bin/linghu-capture-build /src/build.sh")
    by_repo = {source["repo"]: source for source in lock["sources"]}
    count = 0

    def replace_remote(match):
        nonlocal count
        repo = match.group(1)
        source = by_repo[repo]
        count += 1
        return f"COPY vendor/{source['id']} /src"

    updated = re.sub(r"^ADD https://github\.com/([^\s#]+)\.git#[^\s]+ /src$", replace_remote, updated, flags=re.M)
    if count != 15:
        raise ValueError(f"预期替换15个上游ADD，实际{count}")
    updated = replace_once(updated, "RUN git clone --recursive -b $ZIMG_BRANCH https://github.com/sekrit-twc/zimg.git /src", "COPY vendor/zimg /src")
    updated = replace_once(updated, "RUN embuilder build sdl2 sdl2-mt", "RUN embuilder build sdl2 sdl2-mt\nRUN mkdir -p /build-evidence && emcc --version > /build-evidence/emscripten.txt && dpkg-query -W > /build-evidence/build-packages.txt && cp /tmp/linghu-build-npm-dependencies.json /build-evidence/npm-dependencies.json && node --version > /build-evidence/node.txt && npm --version >> /build-evidence/node.txt")
    updated = replace_once(updated, "COPY --from=ffmpeg-wasm-builder /src/dist /dist", "COPY --from=ffmpeg-wasm-builder /src/dist /dist\nCOPY --from=ffmpeg-wasm-builder /build-evidence /build-evidence")
    if re.search(r"^(ADD https?://|RUN git clone)", updated, flags=re.M):
        raise ValueError("配方仍有未锁定的远程源码")
    write_patch(dockerfile, original, updated)
    capture = """#!/usr/bin/env bash
# 配置失败必须显示真实日志，不能将头文件探测失败当根因。
if bash -x "$@"; then exit 0; fi
find /src -type f \\( -name CMakeError.log -o -name config.log \\) -print -exec cat {} \\;
exit 1
"""
    write_patch(context / "build/linghu-capture-build.sh", "", capture)
    write_patch(context / "build/linghu-install-build-npm.py", "", (RECIPE / "npm-install.py").read_text())
    write_patch(context / "build/linghu-npm-evidence.py", "", (RECIPE / "npm-evidence.py").read_text())
    replacements = 0
    for script in sorted((context / "build").glob("*.sh")):
        before = script.read_text()
        after, count = re.subn(r"(?<=\s)-j(?=\s|$)", '-j"${BUILD_JOBS:?}"', before)
        if count:
            write_patch(script, before, after)
            replacements += count
    if replacements < 16:
        raise ValueError("未覆盖上游构建脚本的并发限制")
    (context / "upstream-build.patch").write_text("".join(changes))
    return {"remoteSourceReplacements": 16, "boundedMakeCommands": replacements}


def tree_manifest(root):
    result = []
    for file in sorted(root.rglob("*")):
        name = file.relative_to(root).as_posix()
        if file.is_symlink():
            result.append({"path": name, "link": os.readlink(file)})
        elif file.is_file():
            result.append({"path": name, "bytes": file.stat().st_size, "sha256": digest(file)})
    return result


def prepare(work, cache):
    lock = json.loads((RECIPE / "source-lock.json").read_text())
    if work.exists() and any(work.iterdir()):
        raise ValueError("输出目录非空；不覆盖旧构建或资料")
    work.mkdir(parents=True, exist_ok=True)
    unpacked = work / "unpacked"
    unpacked.mkdir()
    roots = {}
    for source in lock["sources"]:
        print(f"核对并准备：{source['id']}", flush=True)
        archive = source_archive(source, cache)
        roots[source["id"]] = unpack(archive, unpacked / source["id"])
    context = work / "context"
    shutil.move(roots.pop("ffmpeg-wasm"), context)
    vendor = context / "vendor"
    vendor.mkdir()
    for name, root in roots.items():
        shutil.move(root, vendor / name)
    googletest = vendor / "zimg/test/extra/googletest"
    if googletest.exists():
        googletest.rmdir()  # 只接受上游空子模块占位，不删除已有内容。
    shutil.move(vendor / "googletest", googletest)
    shutil.rmtree(unpacked)
    patch_info = patch_context(context, lock)
    recipe = work / "recipe"
    recipe.mkdir()
    for file in sorted(RECIPE.iterdir()):
        if file.is_file():
            shutil.copy2(file, recipe / file.name)
    manifest = tree_manifest(context)
    (work / "source-tree.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    provenance = {"schemaVersion": 1, "upstreamCoreCommit": lock["coreCommit"],
                  "recipeCommit": os.environ.get("GITHUB_SHA"), "emsdkImage": lock["emsdkImage"],
                  "platform": lock["platform"], "sourceLockSha256": digest(RECIPE / "source-lock.json"),
                  "sourceTreeSha256": digest(work / "source-tree.json"), "sourceFiles": len(manifest),
                  "patchSha256": digest(context / "upstream-build.patch"), **patch_info,
                  "oldNpmBinaryCorrespondenceClaimed": False, "byteReproducibilityVerified": False,
                  "applicationIntegrationVerified": False, "physicalPhonesVerified": False}
    (work / "source-provenance.json").write_text(json.dumps(provenance, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(provenance, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work", required=True, type=Path)
    parser.add_argument("--cache", required=True, type=Path)
    arguments = parser.parse_args()
    prepare(arguments.work.resolve(), arguments.cache.resolve())
