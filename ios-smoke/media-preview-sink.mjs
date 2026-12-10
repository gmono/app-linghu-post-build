import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const directory = process.argv[2], destination = process.argv[3];
if (!directory || !destination) throw Error('缺少媒体夹具目录或日志路径');
// 有界生成30秒单声道WAV，不编码Base64、不把资源包读成JS数组。
const rate = 16000, samples = rate * 30;
const header = Buffer.alloc(44);
header.write('RIFF'); header.writeUInt32LE(36 + samples * 2, 4); header.write('WAVEfmt ', 8);
header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
header.write('data', 36); header.writeUInt32LE(samples * 2, 40);
const wav = fs.openSync(path.join(directory, 'audio.wav'), 'w');
try {
  fs.writeSync(wav, header);
  for (let start = 0; start < samples; start += 4096) {
    const chunk = Buffer.alloc(Math.min(4096, samples - start) * 2);
    for (let i = 0; i < chunk.length / 2; i++) chunk.writeInt16LE(Math.round(7000 * Math.sin(2 * Math.PI * 440 * (start + i) / rate)), i * 2);
    fs.writeSync(wav, chunk);
  }
} finally { fs.closeSync(wav); }
const fixtures = [
  { file: 'audio.wav', name: '原生媒体专项音频.wav', type: 'audio/wav', kind: 'audio', duration: 30 },
  { file: 'video.mp4', name: '原生媒体专项视频.mp4', type: 'video/mp4', kind: 'video', duration: 30, colorChangeAt: 10, width: 320, height: 240 },
];
for (const fixture of fixtures) {
  const file = path.join(directory, fixture.file), hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  Object.assign(fixture, { size: fs.statSync(file).size, sha256: hash.digest('hex') });
}
fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify({ fixtures }, null, 2) + '\n');
let latest = null;
fs.writeFileSync(destination, '');
http.createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  response.setHeader('Cache-Control', 'no-store');
  if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
  if (request.method === 'GET' && request.url === '/status') {
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ latest, fixtures })); return;
  }
  if (request.method === 'GET' && request.url === '/fixtures') {
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(fixtures)); return;
  }
  const fixture = fixtures.find(value => request.url === '/fixture/' + value.file);
  if (request.method === 'GET' && fixture) {
    let start = 0, end = fixture.size - 1;
    if (request.headers.range) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range);
      if (!match || Number(match[1]) >= fixture.size || (match[2] && Number(match[2]) < Number(match[1]))) {
        response.writeHead(416, { 'Content-Range': 'bytes */' + fixture.size }); response.end(); return;
      }
      start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), end) : end;
      response.statusCode = 206;
      response.setHeader('Content-Range', `bytes ${start}-${end}/${fixture.size}`);
    }
    response.setHeader('Content-Type', fixture.type); response.setHeader('Accept-Ranges', 'bytes');
    response.setHeader('Content-Length', end - start + 1);
    const stream = fs.createReadStream(path.join(directory, fixture.file), { start, end });
    stream.on('error', () => response.destroy()); response.on('close', () => stream.destroy()); stream.pipe(response); return;
  }
  if (request.method === 'POST' && request.url === '/events') {
    let body = '', tooLarge = false;
    request.on('data', chunk => { body += chunk; if (body.length > 65536) { tooLarge = true; request.destroy(); } });
    request.on('end', () => {
      if (tooLarge) return;
      try {
        const value = JSON.parse(body);
        if (value.type !== 'media-preview-state' || typeof value.runId !== 'string' || !Number.isFinite(value.sequence) || !Number.isFinite(value.startedAt)) throw Error('无效媒体报告');
        fs.appendFileSync(destination, JSON.stringify(value) + '\n');
        if (!latest || value.startedAt > latest.startedAt || value.runId === latest.runId && value.sequence > latest.sequence) latest = value;
        response.writeHead(204); response.end();
      } catch { response.writeHead(400); response.end(); }
    });
    return;
  }
  response.writeHead(404); response.end();
}).listen(9396, '127.0.0.1', () => console.log('本机媒体夹具服务就绪：9396；不连接外部网络或计费模型'));
