"""官方附件身份、归档预算及读取重试的发布回归。"""
import hashlib
import io
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from collect_candidate import collect, gh, unpack


class CandidateTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.zip = self.root / 'artifact.zip'

    def archive(self, name='delivery/manifest.json', link=False):
        with zipfile.ZipFile(self.zip, 'w') as archive:
            item = zipfile.ZipInfo(name)
            if link:
                item.create_system = 3
                item.external_attr = 0o120777 << 16
            archive.writestr(item, b'fixture')
        self.size = self.zip.stat().st_size
        self.digest = 'sha256:' + hashlib.sha256(self.zip.read_bytes()).hexdigest()

    def test_real_crc_and_official_digest_before_extract(self):
        self.archive()
        report = unpack(self.zip, self.root / 'extracted', self.size, self.digest)
        self.assertTrue(report['zipCrcVerified'])
        self.assertEqual((self.root / 'extracted/delivery/manifest.json').read_bytes(), b'fixture')

    def test_wrong_official_digest_does_not_extract(self):
        self.archive()
        with self.assertRaisesRegex(ValueError, '官方附件摘要'):
            unpack(self.zip, self.root / 'extracted', self.size, 'sha256:' + '0' * 64)
        self.assertFalse((self.root / 'extracted').exists())

    def test_escape_and_symlink_rejected(self):
        for name, link in (('../escape', False), ('/absolute', False), ('delivery/link', True)):
            with self.subTest(name=name):
                self.archive(name, link)
                with self.assertRaisesRegex(ValueError, '附件路径|链接'):
                    unpack(self.zip, self.root / 'extracted', self.size, self.digest)
                self.assertFalse((self.root / 'extracted').exists())

    def test_failed_or_different_workflow_not_downloaded(self):
        base = {'status': 'completed', 'conclusion': 'success', 'head_sha': 'a' * 40,
                'path': '.github/workflows/ffmpeg-core.yml', 'event': 'workflow_dispatch',
                'head_repository': {'full_name': 'gmono/app-linghu-post-build'}}
        for changes in ({'conclusion': 'failure'}, {'head_sha': 'b' * 40}, {'path': '.github/workflows/build.yml'}):
            with self.subTest(changes=changes), patch('collect_candidate.gh', return_value={**base, **changes}) as command:
                with self.assertRaises(ValueError):
                    collect('123', 'a' * 40, self.root / 'output')
                self.assertEqual(command.call_count, 1)
                self.assertFalse((self.root / 'output').exists())

    def test_network_only_fixed_five_second_retry(self):
        failed = subprocess.CompletedProcess([], 1, b'', b'HTTP 503 Service Unavailable')
        success = subprocess.CompletedProcess([], 0, b'{"ok":true}', b'')
        with patch('collect_candidate.subprocess.run', side_effect=[failed, success]), patch('collect_candidate.time.sleep') as sleep:
            self.assertEqual(gh(['api', 'fixture']), {'ok': True})
            sleep.assert_called_once_with(5)
        denied = subprocess.CompletedProcess([], 1, b'', b'HTTP 403 Forbidden')
        with patch('collect_candidate.subprocess.run', return_value=denied), patch('collect_candidate.time.sleep') as sleep:
            with self.assertRaisesRegex(RuntimeError, '403'):
                gh(['api', 'fixture'])
            sleep.assert_not_called()


if __name__ == '__main__':
    unittest.main()
