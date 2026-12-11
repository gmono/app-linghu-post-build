import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { KeyboardStatus } from './keyboard-status.mjs';
import { observeRuntimeTiming } from './runtime-timing.mjs';

const destination = process.argv[2];
if (!destination) throw Error('缺少诊断日志路径');
observeRuntimeTiming(value => process.stdout.write(JSON.stringify(value) + '\n'));
const status = { launch: null, agent: null, page: null, keyboard: false, keyboardPaths: [], keyboardCases: [], layoutErrors: [] };
const keyboard = new KeyboardStatus(status);
// 从私有checkout复用虚拟Responses/Files；公开工具不复制应用源码，不接外部模型。
const fixtureRoot = process.env.LINGHU_DIAGNOSTIC_FIXTURE_ROOT || process.cwd();
const { startAgentStreamFixture, functionCall, fixtureKey, fixtureModel } = await import(pathToFileURL(path.resolve(fixtureRoot, 'tests/helpers/agent-stream-fixture.mjs')));
const fixture = startAgentStreamFixture();
const endpoint = await fixture.start();
let scene;
status.coverage = { endpoint, apiKey: fixtureKey, model: fixtureModel, records: [] };
http.createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS, GET');
  if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
  if (request.method === 'GET') {
    status.latestKeyboard = keyboard.latest;
    status.coverage.stage = scene?.stage;
    status.coverage.closed = scene?.closed;
    status.coverage.outputs = scene?.outputs;
    status.coverage.errors = fixture.errors;
    status.coverage.requests = fixture.requests;
    status.coverage.uploads = fixture.uploads;
    status.coverage.releases = fixture.releases;
    // 保留实际汇总，失败时可区分场景遗漏、请求计数和夹具错误；不修改判断结果。
    if (status.coverage.records.length === 72) {
      const { apiKey, ...coverage } = status.coverage;
      fs.writeFileSync(path.join(path.dirname(destination), 'coverage-summary.json'), JSON.stringify(coverage, null, 2) + '\n');
    }
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(status)); return;
  }
  let body = '';
  request.on('data', chunk => { body += chunk; if (body.length > 32_768) request.destroy(); });
  request.on('end', () => {
    try {
      const value = { ...JSON.parse(body), receivedAt: Date.now(), receivedMonotonicMs: performance.now() };
      if (request.url === '/coverage/start') {
        const projectId = keyboard.latest?.path?.match(/^\/edit\/(?:html|image|drawing|designer)\/([a-f0-9-]+)$/)?.[1];
        if (!projectId || !['preview', 'chat'].includes(value.mode) || !['normal','stop-thinking','stop-parameters','stop-running','stop-text','interrupt-old','plain','error','retry','summary'].includes(value.name)) { response.writeHead(400); response.end(); return; }
        const read = functionCall('native-read', 'read_project', { id: projectId, section: 'overview', offset: 0, limit: 1000 });
        const calls = value.name === 'normal' ? [read, functionCall('native-snapshot', 'get_snapshot', {}), functionCall('native-denied', 'read_resource', { id: '00000000-0000-4000-8000-000000000000', offset: 0, limit: 100 })] : [read];
        scene = fixture.scene(value.name, calls);
        const token = 'native-' + (status.coverage.records.length + fixture.requests.length + 1);
        status.coverage.current = { path: keyboard.latest.path, mode: value.mode, name: value.name, token, startedAt: value.receivedAt };
        response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ token })); return;
      }
      if (request.url === '/coverage/release') {
        if (!scene?.release || scene.stage !== value.stage) { response.writeHead(409); response.end(); return; }
        scene.release(); response.writeHead(204); response.end(); return;
      }
      if (request.url === '/coverage/record') {
        const entry = { type: 'native-agent-coverage', time: Date.now(), ...status.coverage.current, ...value };
        status.coverage.records.push(entry);
        fs.appendFileSync(destination, JSON.stringify(entry) + '\n');
        response.writeHead(204); response.end(); return;
      }
      if (request.url === '/v1/responses') {
        if (request.headers.authorization !== 'Bearer native-diagnostic-only' || value.model !== 'virtual-native-wk') { response.writeHead(403); response.end(); return; }
        response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        const event = value => response.write('data: ' + JSON.stringify(value) + '\n\n');
        event({ type: 'response.reasoning_summary_text.delta', delta: '原生中转检查' });
        setTimeout(() => {
          event({ type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: '虚拟提供商连接成功' });
          event({ type: 'response.completed', response: { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '虚拟提供商连接成功' }] }] } });
          response.end();
        }, 120);
        return;
      }
      if (value.type === 'native-keyboard-dismissal') {
        if (!keyboard.beginDismissal(value.mode)) { response.writeHead(409); response.end(); return; }
        value.path = keyboard.latest.path;
        value.time = Date.now();
      }
      fs.appendFileSync(destination, JSON.stringify(value) + '\n');
      // 原始事件按到达顺序保留；实时指针按源采样时间推进，防止并行HTTP乱序回退UI。
      if (value.type === 'native-launch' && value.time >= (status.launch?.time ?? 0)) {
        status.launch = value;
        if ((status.agent?.time ?? 0) < value.time) status.agent = null;
      }
      if (value.type === 'native-agent' && value.time >= (status.launch?.time ?? 0) && value.time >= (status.agent?.time ?? 0)) status.agent = value;
      if (value.type === 'ui-state' && value.time >= (status.launch?.time ?? 0) && value.time >= (status.page?.time ?? 0)) status.page = value;
      if (value.type === 'native-coverage-ready' && value.time >= (status.launch?.time ?? 0) && value.time >= (status.coverage.ready?.time ?? 0)) status.coverage.ready = value;
      if (value.type === 'native-agent-ui' && value.time >= (status.coverage.ui?.time ?? 0)) status.coverage.ui = value;
      keyboard.observe(value);
      if (value.type === 'layout-error') status.layoutErrors.push(value);
      response.writeHead(204);
    }
    catch { response.writeHead(400); }
    response.end();
  });
}).listen(9394, '127.0.0.1');
