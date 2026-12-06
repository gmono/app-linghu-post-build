import { channel } from 'node:diagnostics_channel';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import os from 'node:os';

// 仅独立诊断进程：记录HTTP边界和宿主调度，不读取请求正文、凭据或资源。
export function observeRuntimeTiming(report, intervalMs = 5000) {
  const requests = new WeakMap();
  let serial = 0, previous = performance.now(), previousWall = Date.now();
  const eventLoop = monitorEventLoopDelay({ resolution: 20 });
  eventLoop.enable();
  const emit = value => report({ time: Date.now(), monotonic: performance.now(), ...value });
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
  return () => { clearInterval(timer); eventLoop.disable(); started.unsubscribe(start); finished.unsubscribe(finish); };
}
