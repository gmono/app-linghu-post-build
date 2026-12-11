"""复用实际源码包的流式核对；不解压链接，不读取私有应用。"""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import posixpath
import re
import subprocess
import tarfile


def digest(file):
    result = hashlib.sha256()
    with Path(file).open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            result.update(chunk)
    return result.hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def source_archive(source, manifest, repository):
    actual, recipe, seen = {}, {}, set()
    expected = provenance = tree_digest = None
    total = 0
    with tarfile.open(source, mode='r|gz') as archive:
        for member in archive:
            name = PurePosixPath(member.name)
            require(not name.is_absolute() and '..' not in name.parts and '\\' not in member.name
                    and member.name == name.as_posix() and member.name not in seen,
                    '源码归档路径无效或重复')
            seen.add(member.name)
            require(len(seen) <= 100000, '源码条目超过预算')
            if member.isdir():
                continue
            total += member.size
            require(total <= 2 * 1024**3, '源码展开大小超过预算')
            require(not member.isdev() and not member.isfifo() and not member.islnk(), '源码条目类型未支持')
            if member.issym():
                link = PurePosixPath(member.linkname)
                require(name.parts[0] == 'context' and not link.is_absolute() and '\\' not in member.linkname,
                        '源码链接越界')
                resolved = posixpath.normpath(str(name.parent / link))
                require(resolved.startswith('context/'), '源码链接逃出context')
                relative = name.relative_to('context').as_posix()
                actual[relative] = {'path': relative, 'link': member.linkname}
                continue
            require(member.isfile(), '源码条目类型未支持')
            stream = archive.extractfile(member)
            sha, small = hashlib.sha256(), []
            important = member.name in ('source-tree.json', 'source-provenance.json')
            require(not important or member.size <= 16 * 1024**2, '源码清单超过预算')
            for chunk in iter(lambda: stream.read(1024 * 1024), b''):
                sha.update(chunk)
                if important:
                    small.append(chunk)
            value = sha.hexdigest()
            if name.parts[0] == 'context':
                relative = name.relative_to('context').as_posix()
                actual[relative] = {'path': relative, 'bytes': member.size, 'sha256': value}
            elif name.parts[0] == 'recipe':
                recipe[name.relative_to('recipe').as_posix()] = value
            elif member.name == 'source-tree.json':
                expected, tree_digest = json.loads(b''.join(small)), value
            elif member.name == 'source-provenance.json':
                provenance = json.loads(b''.join(small))
            else:
                raise ValueError('源码包包含不在预定范围的条目')
    require(tree_digest == manifest['sourceTreeSha256'], '源码树清单摘要不符')
    require(expected is not None and len(expected) == len(actual) == manifest['sourceFiles']
            and {entry['path']: entry for entry in expected} == actual, '实际源码树与清单不符')
    for key in ('recipeCommit', 'sourceTreeSha256', 'sourceLockSha256', 'patchSha256', 'emsdkImage', 'upstreamCoreCommit'):
        require(provenance is not None and provenance[key] == manifest[key], '来源字段不符：' + key)
    require(actual.get('upstream-build.patch', {}).get('sha256') == manifest['patchSha256'], '实际补丁摘要不符')
    require(recipe.get('source-lock.json') == manifest['sourceLockSha256'], '源码锁摘要不符')
    tracked = subprocess.check_output(['git', '-C', str(repository), 'ls-tree', '-r', '--name-only',
                                     manifest['recipeCommit'], '--', 'ffmpeg-build'], text=True).splitlines()
    tracked = {item.removeprefix('ffmpeg-build/') for item in tracked}
    require(recipe and set(recipe) == tracked, '配方缺失、额外或非来源提交文件')
    for file, sha in recipe.items():
        blob = subprocess.check_output(['git', '-C', str(repository), 'show',
                                        manifest['recipeCommit'] + ':ffmpeg-build/' + file])
        require(hashlib.sha256(blob).hexdigest() == sha, '实际配方不符：' + file)
    return {'contextFilesVerified': len(actual), 'recipeFilesVerified': len(recipe),
            'sourceTreeSha256': tree_digest, 'archiveExtracted': False,
            'checkedLinks': sum('link' in entry for entry in actual.values())}


def verify(delivery, repository, expected_commit):
    require(re.fullmatch('[0-9a-f]{40}', expected_commit) is not None, '需要完整来源提交SHA')
    manifest = json.loads((delivery / 'manifest.json').read_text())
    require(manifest['recipeCommit'] == expected_commit, '来源提交不符')
    require(manifest.get('wasmCliVerificationPassed') is True, '实际WASM检查尚未通过')
    limits = {'core/ffmpeg-core.js': 2 * 1024**2, 'core/ffmpeg-core.wasm': 128 * 1024**2,
              'ffmpeg-corresponding-source.tar.gz': 256 * 1024**2}
    files = manifest['files']
    require(len(files) == len(limits) and {entry['file'] for entry in files} == set(limits), '核心交付文件清单无效')
    for entry in files:
        file = delivery / entry['file']
        require(file.is_file() and not file.is_symlink() and not file.parent.is_symlink(), '交付文件缺失或含链接')
        require(0 < file.stat().st_size == entry['bytes'] <= limits[entry['file']], '交付文件大小不符')
        require(digest(file) == entry['sha256'], '交付文件摘要不符：' + entry['file'])
    check = json.loads((delivery / 'check/core-check.json').read_text())
    require(check.get('passed') is True and len(check.get('cases', [])) == 4, '实际WASM报告未通过或覆盖缺失')
    require(len(check['sourceFiles']) == 2, 'WASM报告核心身份无效')
    for entry in files:
        if entry['file'].startswith('core/'):
            matches = [item for item in check['sourceFiles'] if item['file'] == entry['file'].removeprefix('core/')]
            require(len(matches) == 1 and matches[0]['bytes'] == entry['bytes']
                    and matches[0]['sha256'] == entry['sha256'], '核心与实际WASM报告不符')
    source = source_archive(delivery / 'ffmpeg-corresponding-source.tar.gz', manifest, repository)
    return {'passed': True, 'recipeCommit': expected_commit, 'files': files, **source,
            'wasmCliVerificationPassed': True, 'byteReproducibilityClaimed': False,
            'productLicenseBoundaryResolved': False, 'physicalPhonesVerified': False}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('delivery', type=Path)
    parser.add_argument('repository', type=Path)
    parser.add_argument('expected_commit')
    parser.add_argument('report', type=Path)
    args = parser.parse_args()
    report = verify(args.delivery.resolve(), args.repository.resolve(), args.expected_commit)
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(report, ensure_ascii=False))
