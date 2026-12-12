import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import fs from 'node:fs';
const observer=fs.readFileSync(new URL('./runtime-observer.js',import.meta.url),'utf8');
const check=observer.slice(observer.indexOf('    const candidates = before.providers.filter'),observer.indexOf('    for (const [operation, value]'));
assert(check.includes('publicFields'),'必须实际运行观察器中的完整契约，不能空片段通过');
const builtin={id:'opencode-go-default',name:'测试时默认提供商',selectionOnly:true,enabled:true,defaultModelId:'deepseek-v4.1-flash'};
function validate(...providers){return vm.runInNewContext(check,{before:{providers}});}
test('当前OpenCode Go及既有Terra公开摘要都可诊断，不固定旧内置ID',()=>{
  assert.doesNotThrow(()=>validate(builtin));
  assert.doesNotThrow(()=>validate({id:'codex-default',name:builtin.name,selectionOnly:true,defaultModelId:'gpt-6.1-terra'}));
});
test('凭据／endpoint泄露与可编辑内置配置仍严格拒绝',()=>{
  for(const field of ['endpoint','apiKey','api_key','model','hasApiKey'])assert.throws(()=>validate({...builtin,[field]:'fixture-only'}));
  assert.throws(()=>validate({...builtin,selectionOnly:false}));
  assert.throws(()=>validate({...builtin,defaultModelId:''}));
  assert.throws(()=>validate({...builtin,enabled:false}));
  assert.throws(()=>validate({...builtin,enabled:'true'}));
  assert.throws(()=>validate({...builtin,id:''}));
});
test('缺失或重复内置摘要拒绝；修改和删除断言使用找到的实际ID',()=>{
  assert.throws(()=>validate());assert.throws(()=>validate(builtin,{...builtin,id:'another-builtin'}));
  assert.match(observer,/\['remove', \{id:builtin\.id\}\]/);
  assert.match(observer,/\['save', \{id:builtin\.id,/);
});
