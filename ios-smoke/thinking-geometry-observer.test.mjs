import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import fs from 'node:fs';
const source = fs.readFileSync(new URL('./runtime-observer.js', import.meta.url), 'utf8');
function observer() {
  const rectSource = source.match(/const rectState = (.*);/);
  const geometrySource = source.match(/const thoughtGeometry = (.*);/);
  assert(rectSource && geometrySource, '独立观察器缺少 DOM 几何采样');
  const rectState = vm.runInNewContext(rectSource[1]);
  return vm.runInNewContext(geometrySource[1], { rectState, getComputedStyle: node => ({ transform: node.transform ?? 'none' }) });
}
const rect = (x, y, width, height) => ({ x, y, width, height });
const node = (bounds, extra = {}) => ({ getBoundingClientRect: () => bounds, ...extra });
test('保留真实视觉尺寸与独立布局偏移，可与 iPhone AX frame 对照', () => {
  const read = observer(), row = node(rect(8, 609, 386, 164), { style: { top: '2125px' }, dataset: { index: '25' } });
  const list = node(rect(0, 240, 402, 543), { scrollTop: 1766, clientHeight: 543, scrollHeight: 2309 });
  const thread = node(rect(8, -1516, 386, 2289));
  const targets = { '.thinking-toggle': node(rect(26, 617, 350, 44)), '.thinking-content': node(rect(26, 661, 350, 72)) };
  const turn = { querySelector: selector => targets[selector], closest: selector => ({ '.agent-virtual-message': row, '.agent-message-list': list, '.agent-message-thread': thread })[selector] };
  const value = read(turn);
  assert.equal(value.thinkingButton.height, 44); assert.equal(value.thinkingContent.height, 72);
  assert.equal(value.virtualRow.height, 164); assert.equal(value.virtualRowLayoutTop, '2125px');
  assert.equal(value.virtualRowTransform, 'none'); assert.equal(value.virtualRowIndex, '25');
  assert.equal(value.thread.height, 2289); assert.equal(value.listScrollTop, 1766);
  assert.equal(value.listClientHeight, 543); assert.equal(value.listScrollHeight, 2309);
});
test('没有思考或虚拟行时只记空值，不访问资源、执行点击或改写布局', () => {
  const read = observer();
  const value = read({ querySelector: () => null, closest: () => null });
  for (const field of ['thinkingButton', 'thinkingContent', 'virtualRow', 'thread', 'list', 'virtualRowLayoutTop', 'virtualRowTransform', 'virtualRowIndex', 'listScrollTop', 'listClientHeight', 'listScrollHeight']) assert.equal(value[field], null);
});
