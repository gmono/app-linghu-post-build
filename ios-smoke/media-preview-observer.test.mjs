import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import fs from 'node:fs';

// 仅验证诊断观察器生命周期；这些桩不构成任何平台真实播放验收。
function harness(kind = 'audio') {
  const reports = [], timers = new Map();
  let nextTimer = 0, mutation, visible = false, pixel = [255, 0, 0, 255], rejectPlay, loads = 0, pixelReads = 0;
  let monotonic = 0, drawMs = 0, readMs = 0;
  const uri = 'store://11111111-1111-4111-8111-111111111111';
  const fixture = { uri, name: 'fixture', kind, duration: 4, colorChangeAt: 2 };
  const button = { style: {}, setAttribute() {}, remove() { this.removed = true; } };
  const detail = { querySelector: () => ({ textContent: uri }), append() {} };
  const media = Object.assign(new EventTarget(), {
    isConnected: true, currentTime: 0, duration: 4, currentSrc: 'blob:fixture', readyState: 4,
    paused: true, error: null, controls: true, preload: kind === 'video' ? 'auto' : 'metadata',
    videoWidth: 320, videoHeight: 240, closest: () => detail,
    play: () => new Promise((_, reject) => { rejectPlay = reject; }), pause() { this.paused = true; },
    load() { loads++; return 'original-load'; },
  });
  const row = { getAttribute: () => '查看资源 fixture', querySelector: () => ({ textContent: uri }) };
  const document = Object.assign(new EventTarget(), {
    documentElement: {},
    querySelector: selector => selector.startsWith('input') ? {} : selector.includes('audio') && visible ? media : null,
    querySelectorAll: () => [row],
    createElement: tag => tag === 'button' ? button : { getContext: () => ({ drawImage() { monotonic += drawMs; }, getImageData: () => { monotonic += readMs; pixelReads++; return { data: pixel }; } }) },
  });
  const context = {
    window: {}, document, location: { pathname: '/resources' }, crypto: { randomUUID: () => 'probe' },
    DataTransfer: class { files = []; }, AbortSignal, Event, performance: { now: () => monotonic },
    fetch: async (url, options) => {
      if (url.endsWith('/events')) reports.push(JSON.parse(options.body));
      return { ok: true, json: async () => [fixture] };
    },
    MutationObserver: class { constructor(callback) { this.callback = callback; } observe(target) { if (target === document.documentElement) mutation = this.callback; } disconnect() {} },
    setInterval: callback => { const id = ++nextTimer; timers.set(id, callback); return id; },
    clearInterval: id => timers.delete(id),
    setTimeout: callback => { const id = ++nextTimer; timers.set(id, callback); return id; },
    clearTimeout: id => timers.delete(id),
  };
  vm.runInNewContext(fs.readFileSync(new URL('./media-preview-observer.js', import.meta.url), 'utf8'), context);
  return {
    media, button, reports, timers,
    async ready() { for (let i = 0; i < 20; i++) await Promise.resolve(); visible = true; mutation(); await this.flush(); },
    async flush() { for (let i = 0; i < 20; i++) await Promise.resolve(); },
    detach() { media.isConnected = false; visible = false; mutation(); },
    async rejectAfterClose() { rejectPlay(Error('关闭后play被取消')); await this.flush(); },
    latest: () => reports.at(-1),
    loads: () => loads,
    pixelReads: () => pixelReads,
    setSampleCost(draw, read) { drawMs = draw; readMs = read; },
    setPixel(value) { pixel = value; for (const callback of [...timers.values()]) callback(); },
  };
}

test('已卸载媒体迟到error不污染下一个预览，清除按钮与采样计时器', async () => {
  const h = harness(); await h.ready();
  assert.equal(h.latest().cases.audio.metadata, true);
  h.detach(); h.media.error = { code: 4 }; h.media.dispatchEvent(new Event('error')); await h.flush();
  assert.deepEqual(h.latest().errors, []);
  assert.equal(h.latest().cases.audio.events.some(event => event.type === 'error'), false);
  assert.equal(h.timers.size, 0);
  assert.equal(h.button.removed, true);
});

test('仍连接的媒体真实error必须失败，不能因生命周期过滤而漏报', async () => {
  const h = harness(); await h.ready();
  h.media.error = { code: 4 }; h.media.dispatchEvent(new Event('error')); await h.flush();
  assert.equal(h.latest().errors.length, 1);
  assert.match(h.latest().errors[0], /4/);
  assert.equal(h.latest().cases.audio.error, 4);
});

test('关闭后的play拒绝与暂停计时回调不得回写已完成预览', async () => {
  const h = harness(); await h.ready();
  h.button.onclick({ isTrusted: false }); h.detach(); await h.rejectAfterClose();
  assert.deepEqual(h.latest().errors, []);
  assert.equal(h.timers.size, 0);
});

test('实际H264蓝帧色偏仍识别主色，灰色与绿色不能冒充红蓝帧', async () => {
  const h = harness('video'); await h.ready();
  h.media.currentTime = 2.5;
  h.setPixel([31, 60, 248, 255]); await h.flush();
  assert.equal(h.latest().cases.video.blue, true);
  const other = harness('video'); await other.ready(); other.media.currentTime = 2.5;
  other.setPixel([210, 210, 210, 255]); await other.flush();
  assert.equal(other.latest().cases.video.blue, false);
  other.setPixel([0, 255, 0, 255]); await other.flush();
  assert.equal(other.latest().cases.video.blue, false);
});

test('已验证红蓝帧后停止重复取像素，媒体进度及错误仍持续观察', async () => {
  const h = harness('video'); await h.ready();
  assert.equal(h.pixelReads(), 1);
  h.media.currentTime = 2.5; h.setPixel([31, 60, 248, 255]); await h.flush();
  assert.equal(h.latest().cases.video.red, true);
  assert.equal(h.latest().cases.video.blue, true);
  assert.equal(h.pixelReads(), 2);
  for (let i = 0; i < 5; i++) {
    h.media.currentTime = 2.6 + i / 10;
    h.setPixel([0, 0, 0, 0]);
  }
  await h.flush();
  assert.equal(h.pixelReads(), 2);
  assert.equal(h.latest().cases.video.currentTime, 3);
  h.media.error = { code: 4 }; h.media.dispatchEvent(new Event('error')); await h.flush();
  assert.equal(h.latest().cases.video.error, 4);
  assert.equal(h.latest().errors.length, 1);
  assert.equal(h.pixelReads(), 2);
});

test('独立记录视频到Canvas绘制与像素读回耗时，不把延迟采样伪装为播放失败', async () => {
  const h = harness('video'); await h.ready();
  h.setSampleCost(15000, 7);
  h.media.currentTime = 2.5; h.setPixel([31, 60, 248, 255]); await h.flush();
  const entry = h.latest().cases.video;
  assert.equal(entry.pixelSampling.attempts, 2);
  assert.equal(entry.pixelSampling.last.drawMs, 15000);
  assert.equal(entry.pixelSampling.last.readMs, 7);
  assert.equal(entry.pixelSampling.last.mediaTime, 2.5);
  assert.equal(entry.pixelSampling.maxDrawMs, 15000);
  assert.equal(entry.pixelSampling.maxReadMs, 7);
  assert.equal(entry.events.filter(event => event.type === 'slow-pixel-sample').length, 1);
  assert.equal(entry.blue, true);
  assert.deepEqual(h.latest().errors, []);
});

test('已确认红帧后等待蓝帧时间窗，不为相同颜色重复同步读回', async () => {
  const h = harness('video'); await h.ready();
  assert.equal(h.latest().cases.video.red, true);
  assert.equal(h.pixelReads(), 1);
  for (const time of [0.5, 1, 1.7, 1.9, 2, 2.1]) {
    h.media.currentTime = time; h.setPixel([255, 0, 0, 255]);
  }
  await h.flush();
  assert.equal(h.pixelReads(), 1);
  assert.equal(h.latest().cases.video.currentTime, 2.1);
  h.media.currentTime = 2.5; h.setPixel([31, 60, 248, 255]); await h.flush();
  assert.equal(h.pixelReads(), 2);
  assert.equal(h.latest().cases.video.blue, true);
});

test('重载诊断保留原调用及返回值，卸载恢复原方法', async () => {
  const h = harness('video'), original = h.media.load; await h.ready();
  assert.notEqual(h.media.load, original);
  assert.equal(h.media.load(), 'original-load'); await h.flush();
  assert.equal(h.loads(), 1);
  assert.equal(h.latest().cases.video.events.at(-1).type, 'load-call');
  h.detach(); assert.equal(h.media.load, original);
  assert.equal(h.media.load(), 'original-load'); assert.equal(h.loads(), 2);
});

test('恢复播放必须有实际时钟前进，点击与旧进度不能冒充恢复成功', async () => {
  const h = harness('video'); await h.ready();
  h.media.currentTime = 1; h.setPixel([255, 0, 0, 255]);
  h.media.currentTime = 2.5; h.media.paused = false; h.setPixel([31, 60, 248, 255]);
  h.button.onclick({ isTrusted: true }); h.setPixel([31, 60, 248, 255]); await h.flush();
  assert.equal(h.latest().cases.video.pausedStable, true);
  h.button.onclick({ isTrusted: true }); h.setPixel([31, 60, 248, 255]); await h.flush();
  assert.equal(h.latest().cases.video.resumed, false);
  assert.equal(h.latest().cases.video.completed, false);
  h.media.paused = false; h.media.currentTime = 2.6;
  h.setPixel([31, 60, 248, 255]); await h.flush();
  assert.equal(h.latest().cases.video.resumed, false);
  h.media.currentTime = 2.8; h.setPixel([31, 60, 248, 255]); await h.flush();
  assert.equal(h.latest().cases.video.resumeSample.advanced, true);
  assert.equal(h.latest().cases.video.resumed, true);
  assert.equal(h.latest().cases.video.completed, true);
});
