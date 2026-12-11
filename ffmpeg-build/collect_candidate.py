"""仅采集指定成功FFmpeg工作流的官方附件，核对GitHub摘要后安全展开。"""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import time
import zipfile

from verify_delivery import require

REPOSITORY = 'gmono/app-linghu-post-build'
NETWORK = re.compile(r'timeout|timed out|connection reset|connection refused|could not resolve|temporary failure|TLS handshake|unexpected EOF|HTTP (408|429|500|502|503|504)', re.I)


def gh(arguments, target=None):
    while True:
        if target:
            with target.open('wb') as output:
                result = subprocess.run(['gh', *arguments], stdout=output, stderr=subprocess.PIPE)
        else:
            result = subprocess.run(['gh', *arguments], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if result.returncode == 0:
            return None if target else json.loads(result.stdout)
        message = result.stderr.decode(errors='replace')
        if result.returncode < 0 or not NETWORK.search(message):
            raise RuntimeError(message)
        print('GitHub读取网络故障，固定5秒重试；取消任务可停止。', flush=True)
        time.sleep(5)


def unpack(zip_file, directory, expected_size, expected_digest):
    require(0 < zip_file.stat().st_size == expected_size <= 512 * 1024**2, '官方附件大小不符')
    sha = hashlib.sha256()
    with zip_file.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            sha.update(chunk)
    require('sha256:' + sha.hexdigest() == expected_digest, '官方附件摘要不符')
    require(not directory.exists(), '不覆盖已经存在的展开目录')
    with zipfile.ZipFile(zip_file) as archive:
        total, seen = 0, set()
        for entry in archive.infolist():
            path = PurePosixPath(entry.filename)
            require(not path.is_absolute() and '..' not in path.parts and '\\' not in entry.filename
                    and path.as_posix() == entry.filename.rstrip('/') and path.as_posix() not in seen,
                    '附件路径无效或重复')
            seen.add(path.as_posix())
            kind = (entry.external_attr >> 16) & 0o170000
            require(kind in (0, 0o100000, 0o040000), '附件含链接或设备节点')
            total += entry.file_size
            require(total <= 2 * 1024**3 and len(seen) <= 10000, '附件展开预算超限')
        require(archive.testzip() is None, '官方附件ZIP CRC失败')
        archive.extractall(directory)
    return {'zipCrcVerified': True, 'artifactBytes': expected_size, 'artifactDigest': expected_digest}


def collect(run_id, expected_commit, output):
    require(re.fullmatch('[0-9]+', run_id) is not None, '需要实际运行ID')
    require(re.fullmatch('[0-9a-f]{40}', expected_commit) is not None, '需要完整来源SHA')
    run = gh(['api', f'repos/{REPOSITORY}/actions/runs/{run_id}'])
    require(run['status'] == 'completed' and run['conclusion'] == 'success', '指定构建没有成功完成')
    require(run['head_sha'] == expected_commit and run['path'] == '.github/workflows/ffmpeg-core.yml'
            and run['event'] == 'workflow_dispatch' and run['head_repository']['full_name'] == REPOSITORY,
            '构建来源、工作流或提交不符')
    artifacts = gh(['api', f'repos/{REPOSITORY}/actions/runs/{run_id}/artifacts?per_page=100'])['artifacts']
    found = [item for item in artifacts if item['name'] == 'ffmpeg-core-source-build-' + expected_commit and not item['expired']]
    require(len(found) == 1 and re.fullmatch('sha256:[0-9a-f]{64}', found[0].get('digest', '')) is not None,
            '官方附件身份不唯一、过期或缺少摘要')
    artifact = found[0]
    output.mkdir(parents=True, exist_ok=False)
    zip_file = output / 'artifact.zip'
    gh(['api', f"repos/{REPOSITORY}/actions/artifacts/{artifact['id']}/zip"], zip_file)
    report = unpack(zip_file, output / 'extracted', artifact['size_in_bytes'], artifact['digest'])
    report.update({'runId': run_id, 'recipeCommit': expected_commit, 'artifactId': artifact['id'],
                   'runUrl': run['html_url'], 'passed': True})
    (output / 'artifact-check.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('run_id')
    parser.add_argument('expected_commit')
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    print(json.dumps(collect(args.run_id, args.expected_commit, args.output.resolve()), ensure_ascii=False))
