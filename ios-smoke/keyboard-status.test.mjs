import assert from 'node:assert/strict';
import test from 'node:test';
import { KeyboardStatus } from './keyboard-status.mjs';

const fixture = () => {
  const status = { keyboard: false, keyboardPaths: [], keyboardCases: [] };
  const tracker = new KeyboardStatus(status);
  const event = (extra = {}) => tracker.observe({ type: 'keyboard', path: '/edit/html/fixture', mode: 'preview', open: true, inputVisible: true, previewStable: true, keyboardSettled: true, ...extra });
  return { status, tracker, event };
};

test('主动收键盘卸载输入后仍保留已通过的模式，两种模式累计完整', () => {
  const { status, tracker, event } = fixture();
  event(); assert(tracker.beginDismissal('preview'));
  event({ inputVisible: false, keyboardSettled: false });
  event({ open: false });
  event({ mode: 'chat' });
  assert.equal(status.keyboardCases.length, 2);
  assert.deepEqual(status.keyboardPaths, ['/edit/html/fixture']);
});

test('未主动收键盘时输入被挡必须撤销通过，晚到的页面或预览移位同样撤销', () => {
  const { status, tracker, event } = fixture();
  event(); event({ inputVisible: false }); assert.equal(status.keyboardCases.length, 0);
  event(); assert(tracker.beginDismissal('preview'));
  event({ previewStable: false }); assert.equal(status.keyboardCases.length, 0);
});

test('未稳定的模式不能结束验收，下一次打开恢复严格输入可见检查', () => {
  const { status, tracker, event } = fixture();
  event({ keyboardSettled: false }); assert.equal(tracker.beginDismissal('preview'), false);
  event(); assert.equal(tracker.beginDismissal('chat'), false);
  assert(tracker.beginDismissal('preview')); event({ open: false });
  event({ inputVisible: false }); assert.equal(status.keyboardCases.length, 0);
});

test('HTTP乱序不能让旧的未稳定采样覆盖较新的稳定键盘，新的遮挡仍撤销通过', () => {
  const { status, tracker, event } = fixture();
  event({ time: 200 });
  event({ time: 100, keyboardSettled: false });
  assert.equal(tracker.latest.time, 200);
  assert(tracker.beginDismissal('preview'));
  event({ time: 300, previewStable: false });
  assert.equal(status.keyboardCases.length, 0);
  assert.equal(tracker.beginDismissal('preview'), false);
});
