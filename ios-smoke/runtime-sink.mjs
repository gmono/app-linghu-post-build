import http from 'node:http';
import fs from 'node:fs';

const destination = process.argv[2];
if (!destination) throw Error('缺少诊断日志路径');
http.createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS, GET');
  if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
  if (request.method === 'GET') { response.end('ok'); return; }
  let body = '';
  request.on('data', chunk => { body += chunk; if (body.length > 32_768) request.destroy(); });
  request.on('end', () => {
    try { const value = JSON.parse(body); fs.appendFileSync(destination, JSON.stringify(value) + '\n'); response.writeHead(204); }
    catch { response.writeHead(400); }
    response.end();
  });
}).listen(9394, '127.0.0.1');
