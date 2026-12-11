"""发布检查器拒绝被替换核心、源码及越界归档。"""
import copy
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest

from verify_delivery import digest, source_archive, verify


def sha(content):
    return hashlib.sha256(content).hexdigest()


class DeliveryTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.repo = self.root / 'repo'
        self.repo.mkdir()
        self.recipe = self.repo / 'ffmpeg-build'
        self.recipe.mkdir()
        (self.recipe / 'source-lock.json').write_text('{"locked":true}')
        (self.recipe / 'build.sh').write_text('echo fixture')
        for arguments in (['init', '-q'], ['add', '.'], ['-c', 'user.name=check', '-c', 'user.email=check@localhost', 'commit', '-qm', 'fixture']):
            subprocess.check_call(['git', '-C', str(self.repo), *arguments])
        self.commit = subprocess.check_output(['git', '-C', str(self.repo), 'rev-parse', 'HEAD'], text=True).strip()
        self.delivery = self.root / 'delivery'
        (self.delivery / 'core').mkdir(parents=True)
        (self.delivery / 'check').mkdir()
        patch = b'fixture patch'
        tree = [{'path': 'upstream-build.patch', 'bytes': len(patch), 'sha256': sha(patch)}]
        tree_bytes = json.dumps(tree).encode()
        self.manifest = {'recipeCommit': self.commit, 'sourceTreeSha256': sha(tree_bytes), 'sourceFiles': 1,
                         'sourceLockSha256': digest(self.recipe / 'source-lock.json'), 'patchSha256': sha(patch),
                         'emsdkImage': 'fixture@sha256:abc', 'upstreamCoreCommit': '0' * 40,
                         'wasmCliVerificationPassed': True}
        self.entries = {'context/upstream-build.patch': patch, 'source-tree.json': tree_bytes,
                        'source-provenance.json': json.dumps(self.manifest).encode(),
                        **{'recipe/' + file.name: file.read_bytes() for file in self.recipe.iterdir()}}
        self.archive()
        core = []
        for name in ('ffmpeg-core.js', 'ffmpeg-core.wasm'):
            file = self.delivery / 'core' / name
            file.write_bytes(('fixture ' + name).encode())
            core.append({'file': name, 'bytes': file.stat().st_size, 'sha256': digest(file)})
        (self.delivery / 'check/core-check.json').write_text(json.dumps({'passed': True, 'cases': [1, 2, 3, 4], 'sourceFiles': core}))
        self.refresh()

    def archive(self, extra=None):
        with tarfile.open(self.delivery / 'ffmpeg-corresponding-source.tar.gz', 'w:gz') as archive:
            for name, content in self.entries.items():
                entry = tarfile.TarInfo(name)
                entry.size = len(content)
                archive.addfile(entry, io.BytesIO(content))
            if extra:
                archive.addfile(extra)

    def refresh(self):
        self.manifest['files'] = [{'file': file, 'bytes': (self.delivery / file).stat().st_size,
                                   'sha256': digest(self.delivery / file)} for file in
                                  ('core/ffmpeg-core.js', 'core/ffmpeg-core.wasm', 'ffmpeg-corresponding-source.tar.gz')]
        (self.delivery / 'manifest.json').write_text(json.dumps(self.manifest))

    def test_source_recipe_and_wasm_identity_all_match(self):
        report = verify(self.delivery, self.repo, self.commit)
        self.assertTrue(report['passed'])
        self.assertEqual(report['recipeFilesVerified'], 2)
        self.assertFalse(report['archiveExtracted'])

    def test_core_replacement_and_false_wasm_report_rejected(self):
        (self.delivery / 'core/ffmpeg-core.js').write_text('replacement')
        with self.assertRaisesRegex(ValueError, '大小|摘要'):
            verify(self.delivery, self.repo, self.commit)
        self.refresh()
        with self.assertRaisesRegex(ValueError, '实际WASM报告'):
            verify(self.delivery, self.repo, self.commit)

    def test_source_change_and_missing_recipe_rejected(self):
        self.entries['context/upstream-build.patch'] = b'changed patch'
        self.archive()
        with self.assertRaisesRegex(ValueError, '实际源码树'):
            source_archive(self.delivery / 'ffmpeg-corresponding-source.tar.gz', self.manifest, self.repo)

    def test_missing_recipe_rejected(self):
        del self.entries['recipe/build.sh']
        self.archive()
        with self.assertRaisesRegex(ValueError, '配方缺失'):
            source_archive(self.delivery / 'ffmpeg-corresponding-source.tar.gz', self.manifest, self.repo)

    def test_archive_escape_and_link_escape_rejected(self):
        for name, target in (('../escape', None), ('context/escape', '../../outside')):
            with self.subTest(name=name):
                extra = tarfile.TarInfo(name)
                if target:
                    extra.type = tarfile.SYMTYPE
                    extra.linkname = target
                self.archive(extra)
                with self.assertRaisesRegex(ValueError, '路径|链接'):
                    source_archive(self.delivery / 'ffmpeg-corresponding-source.tar.gz', self.manifest, self.repo)

    def test_wrong_commit_and_extra_delivery_file_rejected(self):
        with self.assertRaisesRegex(ValueError, '来源提交'):
            verify(self.delivery, self.repo, '0' * 40)
        changed = copy.deepcopy(self.manifest)
        changed['files'].append({'file': '../private'})
        (self.delivery / 'manifest.json').write_text(json.dumps(changed))
        with self.assertRaisesRegex(ValueError, '清单无效'):
            verify(self.delivery, self.repo, self.commit)


if __name__ == '__main__':
    unittest.main()
