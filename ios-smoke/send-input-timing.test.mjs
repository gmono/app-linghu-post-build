import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import fs from 'node:fs';
const source = fs.readFileSync(new URL('./runtime-observer.js', import.meta.url), 'utf8');
function observer() {
  const start = source.indexOf('  const observeSendInput =');
  const end = source.indexOf('  for (const type of', start);
  assert(start > 0 && end > start);
  const records = [];
  const read = vm.runInNewContext(source.slice(start, end) + '\nobserveSendInput', { report: value => records.push(value), performance: { now: () => 1200 } });
  return { records, read };
}
function input(token, type = 'click') {
  const button = { matches: selector => selector === '.agent-send-button', closest: () => ({ querySelector: () => ({ value: token }) }), disabled: false };
  return { type, isTrusted: true, timeStamp: 1180, composedPath: () => [{}, button] };
}
test('只读记录可信发送的源事件与采样时钟，不修改输入或点击', () => {
  const { read, records } = observer();
  for (const type of ['pointerdown', 'pointerup', 'click']) read(input('native-12', type));
  assert.equal(records.length, 3);
  assert.deepEqual(Array.from(records, record => record.event), ['pointerdown', 'pointerup', 'click']);
  assert(records.every(record => record.token === 'native-12' && record.trusted && record.eventTimestamp === 1180 && record.sampledMonotonicMs === 1200));
});
test('普通输入和无关按钮不进入诊断记录', () => {
  const { read, records } = observer();
  for (const token of ['用户的私密消息', 'native-12 其他内容', '']) read(input(token));
  read({ composedPath: () => [{ matches: () => false }] });
  assert.equal(records.length, 0);
});
