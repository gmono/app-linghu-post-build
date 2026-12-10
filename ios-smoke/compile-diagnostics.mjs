import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

// 私有源码只用来识别需要隐藏的内置凭据，不复制源码或凭据到公开附件。
export function credentialValues(source) {
  const values = [];
  for (const name of ['builtin_opencode.rs', 'builtin_provider.rs']) {
    const file = path.join(source, 'src-tauri/agent-core/src', name);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    const constants = /\b(?:pub\s+)?const\s+\w*(?:KEY|TOKEN|PASSWORD|SECRET)\w*\s*:\s*&(?:'static\s+)?str\s*=\s*/g;
    for (const match of text.matchAll(constants)) {
      const expression = text.slice(match.index + match[0].length);
      const raw = expression.match(/^r(#{0,255})"/);
      const quoted = expression.match(/^"(?:[^"\\]|\\.)*"/);
      let value;
      if (raw) {
        const end = expression.indexOf('"' + raw[1], raw[0].length);
        if (end < 0) throw Error('私有内置凭据原始字符串未闭合');
        value = expression.slice(raw[0].length, end);
      } else if (quoted) value = JSON.parse(quoted[0]);
      else throw Error('私有内置凭据不是可识别的字符串常量');
      if (value.length >= 8) values.push(value);
    }
  }
  return [...new Set(values)].sort((a, b) => b.length - a.length);
}

export function redact(text, values) {
  for (const value of values) text = text.split(value).join('[已隐藏凭据]');
  return text.replace(/(authorization\s*[:=]\s*["']?bearer\s+)\S+/gi, '$1[已隐藏凭据]');
}

export async function stream(source, output) {
  const values = credentialValues(source);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const file = fs.createWriteStream(output);
  for await (const line of readline.createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    const safe = redact(line, values) + '\n';
    if (!file.write(safe)) await new Promise(resolve => file.once('drain', resolve));
    process.stdout.write(safe);
  }
  await new Promise((resolve, reject) => { file.once('error', reject); file.end(resolve); });
}

export function collect(source, report, derived = path.join(os.homedir(), 'Library/Developer/Xcode/DerivedData')) {
  const values = credentialValues(source);
  fs.mkdirSync(report, { recursive: true });
  const files = [];
  const missing = [];
  function save(file, relative, compressed = false) {
    const size = fs.statSync(file).size;
    if (size > 32 * 1024 * 1024) { missing.push({ path: relative, reason: '单个活动日志超过32MiB采集边界' }); return; }
    const raw = fs.readFileSync(file);
    const decoded = compressed ? gunzipSync(raw, { maxOutputLength: 64 * 1024 * 1024 }) : raw;
    const safe = Buffer.from(redact(decoded.toString('utf8'), values));
    const target = path.join(report, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, safe);
    files.push({ path: relative, bytes: safe.length, sha256: createHash('sha256').update(safe).digest('hex'), redacted: true, originalCompressed: compressed });
  }
  for (const entry of fs.existsSync(derived) ? fs.readdirSync(derived) : []) {
    if (!entry.startsWith('tauronic-')) continue;
    const logs = path.join(derived, entry, 'Logs/Build');
    for (const name of fs.existsSync(logs) ? fs.readdirSync(logs) : []) {
      if (!name.endsWith('.xcactivitylog') && name !== 'LogStoreManifest.plist') continue;
      const relative = path.join('xcode-build-logs', entry, name + '.txt');
      try { save(path.join(logs, name), relative, name.endsWith('.xcactivitylog')); }
      catch (error) { missing.push({ path: relative, reason: String(error.message) }); }
    }
  }
  const buildRoot = path.join(source, 'src-tauri/gen/apple/build');
  const buildEntries = fs.existsSync(buildRoot) ? fs.readdirSync(buildRoot, { withFileTypes: true }).map(e => ({ name: e.name, directory: e.isDirectory() })) : [];
  const manifest = { collectedAt: new Date().toISOString(), host: 'GitHub macos-15-intel / Xcode 16.4 / x86_64 iOS Simulator 编译', sourceCommit: fs.existsSync(path.join(report, 'source-commit.txt')) ? fs.readFileSync(path.join(report, 'source-commit.txt'), 'utf8').trim() : null, buildEntries, files, missing, appUploaded: false, sourceUploaded: false, nativeInteractionExecuted: false, note: '活动日志仅保存解压并隐藏凭据后的文本，未上传原始二进制、应用包、私有源码或签名材料。' };
  fs.writeFileSync(path.join(report, 'collection-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(JSON.stringify({ collected: files.length, missing: missing.length, appUploaded: false }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, source, report] = process.argv.slice(2);
  if (!source || !report || !['stream', 'collect'].includes(mode)) throw Error('需要stream/collect、私有源码目录和输出路径');
  if (mode === 'stream') await stream(path.resolve(source), path.resolve(report));
  else collect(path.resolve(source), path.resolve(report));
}
