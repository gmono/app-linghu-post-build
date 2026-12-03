import http from 'node:http';
import fs from 'node:fs';

const destination = process.argv[2];
if (!destination) throw Error('缺少诊断日志路径');
const status = { agent: null, keyboard: false, keyboardPaths: [], keyboardCases: [], layoutErrors: [] };
http.createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS, GET');
  if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
  if (request.method === 'GET') { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(status)); return; }
  let body = '';
  request.on('data', chunk => { body += chunk; if (body.length > 32_768) request.destroy(); });
  request.on('end', () => {
    try {
      const value = JSON.parse(body);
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
      fs.appendFileSync(destination, JSON.stringify(value) + '\n');
      if (value.type === 'native-agent') status.agent = value;
      if (value.type === 'keyboard' && value.open) {
        const key=value.path+'|'+value.mode;
        if (value.inputVisible && value.previewStable && value.keyboardSettled) {
          if (!status.keyboardPaths.includes(value.path)) status.keyboardPaths.push(value.path);
          if (!status.keyboardCases.includes(key)) status.keyboardCases.push(key);
        } else if (!value.inputVisible || !value.previewStable) {
          status.keyboardCases = status.keyboardCases.filter(value => value !== key);
          if (!status.keyboardCases.some(key => key.startsWith(value.path+'|'))) status.keyboardPaths = status.keyboardPaths.filter(path => path !== value.path);
        }
        status.keyboard = status.keyboardCases.length > 0;
      }
      if (value.type === 'layout-error') status.layoutErrors.push(value);
      response.writeHead(204);
    }
    catch { response.writeHead(400); }
    response.end();
  });
}).listen(9394, '127.0.0.1');
