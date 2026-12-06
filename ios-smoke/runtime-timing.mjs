import { channel } from 'node:diagnostics_channel';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

// 仅独立诊断进程：记录HTTP边界和宿主调度，不读取请求正文、凭据或资源。
export function observeRuntimeTiming(report, intervalMs = 5000) {
  const requests = new WeakMap();
  let serial = 0, previous = performance.now(), previousWall = Date.now();
  const eventLoop = monitorEventLoopDelay({ resolution: 20 });
  eventLoop.enable();
  const emit = value => report({ time: Date.now(), monotonic: performance.now(), ...value });
  let sampling = false;
  const sampleProcesses = () => {
    if (sampling) return;
    sampling = true;
    // comm仅进程名，绝不采集命令行参数或环境变量。
    execFile('/bin/ps', ['-axo', 'pid=,ppid=,%cpu=,rss=,state=,comm='], { timeout: 5000, maxBuffer: 1024 * 1024 }, (error, output) => {
      sampling = false;
      if (error) { emit({ type: 'sink-processes', error: '进程采样未完成', code: error.code }); return; }
      const rows = output.trim().split('\n').flatMap(line => {
        const match = line.trim().match(/^(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(.+)$/);
        return match ? [{ pid: +match[1], parent: +match[2], cpu: +match[3], rssKiB: +match[4], state: match[5], name: path.basename(match[6]) }] : [];
      });
      const states = {};
      for (const row of rows) states[row.state[0]] = (states[row.state[0]] ?? 0) + 1;
      emit({ type: 'sink-processes', cpuCount: os.cpus().length, totalMemory: os.totalmem(), count: rows.length, states,
        topCpu: [...rows].sort((a, b) => b.cpu - a.cpu).slice(0, 16), topRss: [...rows].sort((a, b) => b.rssKiB - a.rssKiB).slice(0, 16) });
    });
  };
  sampleProcesses();
  const processTimer = setInterval(sampleProcesses, 30000);
  processTimer.unref();
  const start = ({ request, response }) => {
    const pathname = request.url?.split('?')[0];
    const relevant = pathname === '/v1/responses' || pathname?.startsWith('/coverage/');
    const state = { id: ++serial, at: performance.now(), path: pathname, method: request.method, relevant, finished: false };
    requests.set(request, state);
    if (relevant) emit({ type: 'http-start', id: state.id, path: state.path, method: state.method });
    response.once('close', () => {
      if (!state.finished && relevant) emit({ type: 'http-close', id: state.id, path: state.path, elapsedMs: performance.now() - state.at });
    });
  };
  const finish = ({ request, response }) => {
    const state = requests.get(request);
    if (!state) return;
    state.finished = true;
    const elapsedMs = performance.now() - state.at;
    if (state.relevant || elapsedMs > 500) emit({ type: 'http-finish', id: state.id, path: state.path, status: response.statusCode, elapsedMs });
  };
  const started = channel('http.server.request.start'), finished = channel('http.server.response.finish');
  started.subscribe(start); finished.subscribe(finish);
  const timer = setInterval(() => {
    const now = performance.now(), wall = Date.now();
    emit({ type: 'sink-health', elapsedMs: now - previous, wallElapsedMs: wall - previousWall, loopMaxMs: eventLoop.max / 1e6, freeMemory: os.freemem(), processRss: process.memoryUsage().rss, load: os.loadavg() });
    previous = now; previousWall = wall; eventLoop.reset();
  }, intervalMs);
  timer.unref();
  return () => { clearInterval(timer); clearInterval(processTimer); eventLoop.disable(); started.unsubscribe(start); finished.unsubscribe(finish); };
}
