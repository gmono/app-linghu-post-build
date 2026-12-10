import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { credentialValues, redact, collect } from './compile-diagnostics.mjs';

test('编译诊断隐藏私有内置凭据并保留真实错误', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'compile-redact-'));
  try {
    const dir = path.join(root, 'src-tauri/agent-core/src');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'builtin_provider.rs'), 'pub const API_KEY: &str = "fixture-credential-12345";\npub const MODEL: &str = "fixture-model";');
    fs.writeFileSync(path.join(dir, 'builtin_opencode.rs'), 'pub const API_KEY: &str = r##"fixture-raw-credential-67890"##;');
    const values = credentialValues(root);
    assert.deepEqual(values, ['fixture-raw-credential-67890', 'fixture-credential-12345']);
    const output = redact('error[E0277]: line with fixture-credential-12345 fixture-raw-credential-67890\nAuthorization: Bearer fixture-access-token\nfixture-model', values);
    assert.match(output, /error\[E0277\]/);
    assert.match(output, /fixture-model/);
    assert.doesNotMatch(output, /fixture-credential|fixture-raw-credential|fixture-access-token/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('活动日志采集保留编译错误且不复制应用或私有源码', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'compile-collect-'));
  try {
    const source = path.join(root, 'source');
    const credentials = path.join(source, 'src-tauri/agent-core/src');
    fs.mkdirSync(credentials, { recursive: true });
    fs.writeFileSync(path.join(credentials, 'builtin_opencode.rs'), 'pub const API_KEY: &str = "fixture-secret-67890";');
    const logs = path.join(root, 'DerivedData/tauronic-fixture/Logs/Build');
    fs.mkdirSync(logs, { recursive: true });
    fs.writeFileSync(path.join(logs, 'test.xcactivitylog'), gzipSync('SLF0\0error[E0277] fixture-secret-67890'));
    fs.mkdirSync(path.join(source, 'src-tauri/gen/apple/build/fixture.app'), { recursive: true });
    const report = path.join(root, 'report');
    collect(source, report, path.join(root, 'DerivedData'));
    const manifest = JSON.parse(fs.readFileSync(path.join(report, 'collection-manifest.json')));
    assert.equal(manifest.files.length, 1);
    assert.equal(manifest.appUploaded, false);
    assert.equal(manifest.sourceUploaded, false);
    const output = fs.readFileSync(path.join(report, manifest.files[0].path), 'utf8');
    assert.match(output, /error\[E0277\]/);
    assert.doesNotMatch(output, /fixture-secret/);
    assert.equal(fs.existsSync(path.join(report, 'fixture.app')), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
