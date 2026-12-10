import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import fs from 'node:fs';
const source=fs.readFileSync(new URL('./runtime-observer.js',import.meta.url),'utf8');
const project=vm.runInNewContext(source.match(/const toolState = (.*);/)[1]);
test('原生诊断读取真实参数区域，不把调用名或其他代码块当成参数',()=>{
  const nodes={pre:{textContent:'read_project'},'.tool-call-toggle':{getAttribute:()=> 'true'},'[data-tool-arguments]':{textContent:'{"id":"partial'}};
  const card={dataset:{tool:'read_project',status:'receiving'},querySelector:key=>nodes[key]};
  const value=project(card);
  assert.equal(value.expanded,true);assert.equal(value.argumentLength,nodes['[data-tool-arguments]'].textContent.length);assert.equal(value.hasResult,false);
  delete nodes['[data-tool-arguments]'];
  assert.equal(project(card).argumentLength,0);
});
test('结果须有真实结果区域，提示文案出现结果两字不算执行回执',()=>{
  const nodes={'.tool-call-detail':{textContent:'稍后显示结果'},'[data-tool-result]':{textContent:'{"ok":false}'}};
  const card={dataset:{tool:'read_resource',status:'failed'},querySelector:key=>nodes[key]};
  assert.equal(project(card).hasResult,true);delete nodes['[data-tool-result]'];assert.equal(project(card).hasResult,false);
});
