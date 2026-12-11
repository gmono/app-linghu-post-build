// 仅隔离原生Tauri诊断副本：走产品导入、IDB和详情组件；附加按钮只为可信触摸下调用play/pause。
// 不改媒体源、静音、playsinline、CSP或宿主播放策略，不将此诊断按钮称作产品原生controls验收。
(() => {
  if (window.__linghuMediaPreviewObserver) return;
  window.__linghuMediaPreviewObserver = true;
  const endpoint = 'http://127.0.0.1:9396';
  const state = { type: 'media-preview-state', runId: crypto.randomUUID(), startedAt: Date.now(), sequence: 0, phase: '等待资源库', imported: false, resources: [], cases: {}, errors: [], csp: [] };
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  let pending = false, queued = null;
  const report = () => {
    state.sequence++; state.time = Date.now(); state.path = location.pathname;
    const event = JSON.parse(JSON.stringify(state));
    window.webkit?.messageHandlers?.linghuInputEvent?.postMessage(event);
    // 同时只传一个快照；网络故障固定5秒重试，同runId序号不会回滚服务端状态。
    queued = event;
    if (pending) return;
    pending = true;
    void (async () => {
      while (queued) {
        const snapshot = queued; queued = null;
        for (;;) {
          try {
            const response = await fetch(endpoint + '/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot), signal: AbortSignal.timeout(4000) });
            if (!response.ok) throw Error('报告HTTP ' + response.status);
            break;
          } catch { await pause(5000); }
        }
      }
      pending = false;
    })();
  };
  const fail = error => { state.phase = '失败'; state.errors.push(String(error) + (error?.stack ? '\n' + error.stack : '')); report(); };
  const wait = async (read, description, timeout = 30000) => {
    const until = Date.now() + timeout;
    while (Date.now() < until) { const value = read(); if (value) return value; await pause(100); }
    throw Error('等待超时：' + description);
  };
  document.addEventListener('securitypolicyviolation', event => { state.csp.push({ directive: event.effectiveDirective, uri: event.blockedURI }); report(); });
  const observed = new WeakSet(), active = new Set();
  function inspect() {
    const create = document.querySelector('button[aria-label="新建HTML项目"]');
    const startup = { exists: !!create, disabled: create?.disabled ?? null, ready: !!create && !create.disabled };
    if (JSON.stringify(startup) !== JSON.stringify(state.startup?.button)) {
      state.startup = { button: startup, elapsedMs: Date.now() - state.startedAt }; report();
    }
    for (const disposeIfDetached of active) disposeIfDetached();
    const media = document.querySelector('.resource-detail audio, .resource-detail video');
    if (!media || observed.has(media)) return;
    const detail = media.closest('.resource-detail'), uri = detail.querySelector('.resource-uri')?.textContent;
    const resource = state.resources.find(value => value.uri === uri);
    if (!resource) return;
    observed.add(media);
    const entry = state.cases[resource.kind] = { uri, name: resource.name, metadata: false, action: 'initial', pausedStable: false, resumed: false, red: false, blue: false, completed: false, fullscreen: false, events: [] };
    const control = document.createElement('button');
    control.type = 'button'; control.textContent = '诊断播放'; control.setAttribute('aria-label', '诊断播放');
    // 诊断按钮独立于产品控件，不改产品媒体区域的大小或位置；无子节点、无透明拦截。
    Object.assign(control.style, { position: 'fixed', left: '24px', bottom: 'max(24px, env(safe-area-inset-bottom))', width: '144px', height: '44px', zIndex: '20', border: '1px solid #fff', borderRadius: '22px', background: '#8f1d2c', color: '#fff', font: '16px system-ui', touchAction: 'manipulation' });
    detail.append(control);
    const canvas = document.createElement('canvas'); canvas.width = 1; canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    let pauseToken = 0, pauseTimer, timer, disposed = false;
    // 只观察调用和属性变化，不改变load/src/currentTime或播放策略。
    const ownLoad = Object.getOwnPropertyDescriptor(media, 'load');
    const originalLoad = media.load;
    if (typeof originalLoad === 'function') media.load = function (...args) {
      entry.events.push({ type: 'load-call', at: Date.now(), time: media.currentTime, stack: new Error().stack?.slice(0, 3000) });
      report(); return originalLoad.apply(this, args);
    };
    const sourceObserver = new MutationObserver(records => {
      for (const record of records) entry.events.push({ type: 'source-attribute', at: Date.now(), attribute: record.attributeName, previous: record.oldValue, value: media.getAttribute(record.attributeName), time: media.currentTime });
      report();
    });
    sourceObserver.observe(media, { attributes: true, attributeOldValue: true, attributeFilter: ['src', 'preload', 'poster'] });
    const listeners = [];
    const disposeIfDetached = () => {
      if (media.isConnected) return false;
      if (!disposed) {
        disposed = true; pauseToken++;
        clearInterval(timer); clearTimeout(pauseTimer);
        sourceObserver.disconnect();
        if (typeof originalLoad === 'function') { if (ownLoad) Object.defineProperty(media, 'load', ownLoad); else delete media.load; }
        for (const [type, listener] of listeners) media.removeEventListener(type, listener);
        control.onclick = null; control.remove(); active.delete(disposeIfDetached);
        entry.connected = false; report();
      }
      return true;
    };
    active.add(disposeIfDetached);
    control.onclick = event => {
      if (disposeIfDetached()) return;
      entry.trusted = event.isTrusted;
      if (!media.paused) {
        media.pause(); entry.action = 'pause'; const time = media.currentTime, token = ++pauseToken;
        control.textContent = '诊断继续'; control.setAttribute('aria-label', '诊断继续');
        pauseTimer = setTimeout(() => { if (!disposeIfDetached() && pauseToken === token) { entry.pauseSample = { before: time, after: media.currentTime, paused: media.paused }; entry.pausedStable = media.paused && Math.abs(media.currentTime - time) < 0.025; report(); } }, 450);
      } else {
        pauseToken++;
        entry.action = entry.action === 'initial' ? 'play' : 'resume';
        // 恢复点击只是意图；必须观测到真实播放时钟前进，不能用旧进度冒充恢复成功。
        if (entry.action === 'resume') { entry.resumed = false; entry.resumeSample = { before: media.currentTime, after: media.currentTime, advanced: false }; }
        // 在可信原生tap回调中同步调用，不在await或timer之后伪造用户激活。
        const playing = media.play();
        control.textContent = '诊断暂停'; control.setAttribute('aria-label', '诊断暂停');
        playing.catch(error => { if (!disposeIfDetached()) fail(error); });
      }
      report();
    };
    const snapshot = () => {
      if (disposeIfDetached()) return;
      Object.assign(entry, { connected: true, currentTime: media.currentTime, duration: Number.isFinite(media.duration) ? media.duration : null, readyState: media.readyState, paused: media.paused, error: media.error?.code ?? null, source: media.currentSrc, preload: media.preload, controls: media.controls, playsInline: media.playsInline ?? false });
      if (entry.resumeSample) {
        entry.resumeSample.after = media.currentTime;
        if (!media.paused && media.currentTime > entry.resumeSample.before + 0.2) { entry.resumeSample.advanced = true; entry.resumed = true; }
      }
      entry.metadata = media.readyState >= 1 && Math.abs(media.duration - resource.duration) < 0.15 && media.currentSrc.startsWith('blob:');
      if (resource.kind === 'video') {
        Object.assign(entry, { width: media.videoWidth, height: media.videoHeight });
        entry.metadata &&= media.videoWidth === 320 && media.videoHeight === 240;
        // 每种颜色确认后不重复读回；蓝帧窗口开始前只观察时钟，避免诊断自身阻塞UI。
        // iPhone实测无必要的getImageData同步阻塞15001ms；原生暂停／恢复和错误断言继续执行。
        const needsRed = !entry.red && entry.currentTime < resource.colorChangeAt - 0.25;
        const needsBlue = !entry.blue && entry.currentTime > resource.colorChangeAt + 0.2;
        if (media.readyState >= 2 && (needsRed || needsBlue)) {
          const sampling = entry.pixelSampling ??= { attempts: 0, maxDrawMs: 0, maxReadMs: 0, last: null };
          const sample = sampling.last = { at: Date.now(), mediaTime: entry.currentTime, drawMs: null, readMs: null, totalMs: null };
          const started = performance.now(); sampling.attempts++;
          try {
            context.drawImage(media, 0, 0, 1, 1);
            sample.drawMs = performance.now() - started;
            const readStarted = performance.now();
            const pixel = [...context.getImageData(0, 0, 1, 1).data];
            sample.readMs = performance.now() - readStarted;
            entry.pixel = pixel;
            // AVFoundation H264实测蓝色为[31,60,248]；验证主色差，仍拒绝灰色或其他颜色。
            if (media.currentTime < resource.colorChangeAt - 0.25 && pixel[0] > 180 && pixel[0] - Math.max(pixel[1], pixel[2]) > 140) entry.red = true;
            if (media.currentTime > resource.colorChangeAt + 0.2 && pixel[2] > 180 && pixel[2] - Math.max(pixel[0], pixel[1]) > 140) entry.blue = true;
          } catch (error) { fail(error); clearInterval(timer); }
          finally {
            sample.totalMs = performance.now() - started;
            sampling.maxDrawMs = Math.max(sampling.maxDrawMs, sample.drawMs ?? 0);
            sampling.maxReadMs = Math.max(sampling.maxReadMs, sample.readMs ?? 0);
            if (sample.totalMs >= 1000) entry.events.push({ type: 'slow-pixel-sample', ...sample });
          }
        }
      }
      entry.completed = entry.metadata && entry.pausedStable && entry.resumed && entry.trusted === true && entry.currentTime > 2.3 && entry.error === null && (resource.kind === 'audio' || entry.red && entry.blue);
      report();
    };
    for (const type of ['loadstart', 'emptied', 'abort', 'suspend', 'stalled', 'seeking', 'seeked', 'loadedmetadata', 'playing', 'pause', 'ended', 'error', 'webkitbeginfullscreen', 'webkitendfullscreen']) {
      const listener = () => {
        if (disposeIfDetached()) return;
        entry.events.push({ type, at: Date.now(), time: media.currentTime, connected: true, code: media.error?.code ?? null });
        if (type === 'webkitbeginfullscreen') entry.fullscreen = true;
        if (type === 'webkitendfullscreen') entry.fullscreen = false;
        if (type === 'error') fail('真实媒体元素解码错误：' + media.error?.code);
        snapshot();
      };
      listeners.push([type, listener]); media.addEventListener(type, listener);
    }
    timer = setInterval(snapshot, 200);
    snapshot();
  }
  new MutationObserver(inspect).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled', 'aria-disabled'] });
  inspect();
  void (async () => {
    const input = await wait(() => document.querySelector('input[aria-label="导入资源文件"]'), '产品资源导入入口', 180000);
    const fixtures = await (await fetch(endpoint + '/fixtures')).json();
    const existing = name => [...document.querySelectorAll('.resource-row-main')].find(node => node.getAttribute('aria-label') === '查看资源 ' + name);
    await wait(() => !document.querySelector('.resource-actions [role="status"]')?.textContent.includes('读取中'), '资源库读取');
    const transfer = new DataTransfer();
    for (const fixture of fixtures) {
      if (existing(fixture.name)) continue;
      const response = await fetch(endpoint + '/fixture/' + fixture.file);
      if (!response.ok) throw Error('媒体夹具HTTP ' + response.status);
      const blob = await response.blob();
      if (blob.size !== fixture.size) throw Error('夹具字节数不符');
      transfer.items.add(new File([blob], fixture.name, { type: fixture.type }));
    }
    if (transfer.files.length) {
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      state.imported = true;
    }
    for (const fixture of fixtures) {
      const row = await wait(() => existing(fixture.name), '已持久化资源 ' + fixture.name);
      const uri = row.querySelector('small')?.textContent;
      if (!/^store:\/\/[a-f\d-]{36}$/.test(uri)) throw Error('产品未返回正式资源GUID');
      state.resources.push({ ...fixture, uri });
    }
    state.phase = '资源就绪'; report(); inspect();
  })().catch(fail);
  report();
})();
