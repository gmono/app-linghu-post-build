import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import fs from 'node:fs';
const observer=fs.readFileSync(new URL('./runtime-observer.js',import.meta.url),'utf8');
const check=observer.slice(observer.indexOf('    const builtin = before.providers.find'),observer.indexOf('    for (const [operation, value]'));
const builtin={id:'codex-default',name:'测试时默认提供商',selectionOnly:true,defaultModelId:'gpt-6.1-terra'};
function validate(provider){return vm.runInNewContext(check,{before:{providers:[provider]}});}
test('当前公开默认模型摘要通过旧包独立诊断契约',()=>{assert.doesNotThrow(()=>validate(builtin));});
test('凭据／endpoint泄露与可编辑内置配置仍严格拒绝',()=>{
  for(const field of ['endpoint','apiKey','api_key','model','hasApiKey'])assert.throws(()=>validate({...builtin,[field]:'fixture-only'}));
  assert.throws(()=>validate({...builtin,selectionOnly:false}));
  assert.throws(()=>validate({...builtin,defaultModelId:''}));
});
