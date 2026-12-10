/** 真实Manager跨平台协议检查；不需要Podman、不模拟容器成功。 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {randomBytes,createHash} from 'node:crypto';
import net from 'node:net';
const [binary,work,output]=process.argv.slice(2);
assert(binary&&work&&output,'用法：node check-manager.mjs <程序> <独立测试目录> <报告>');
await fs.mkdir(work,{recursive:true});
const probe=net.createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
const token=randomBytes(32).toString('hex'),config=path.join(work,'config.json'),root=path.join(work,'root');
await fs.writeFile(config,JSON.stringify({version:1,listen:'127.0.0.1:'+port,token,root,podman:path.resolve(work,'unused-podman'),defaultImage:'docker.io/library/ubuntu:22.04'}),{mode:0o600});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms)),report={platform:process.platform,cases:[],podmanExecuted:false,physicalRemotePhoneVerified:false};
let child,log='',client;
async function start(){child=spawn(binary,['--config',config],{stdio:['ignore','pipe','pipe']});child.stdout.on('data',d=>log+=d);child.stderr.on('data',d=>log+=d);child.on('error',e=>log+=e.message);}
async function stop(){client?.close();client=undefined;if(child&&child.exitCode===null){const done=new Promise(resolve=>child.once('exit',resolve));child.kill();await Promise.race([done,pause(5000)]);if(child.exitCode===null){child.kill('SIGKILL');await Promise.race([done,pause(3000)]);}}}
async function connect(key){let ws;for(let i=0;i<100;i++){ws=new WebSocket('ws://127.0.0.1:'+port);try{await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});break;}catch{ws.close();if(child.exitCode!==null)throw Error('Manager启动失败：'+log);await pause(50);ws=undefined;}}assert(ws,'Manager未监听');ws.binaryType='arraybuffer';const pending=new Map();let seq=0;ws.addEventListener('message',event=>{let data,bytes;if(typeof event.data==='string')data=JSON.parse(event.data);else{const buffer=Buffer.from(event.data),n=buffer.readUInt32LE(0);assert(n<=8192);data=JSON.parse(buffer.subarray(4,4+n));bytes=buffer.subarray(4+n);}const task=pending.get(data.id);if(task&&!data.event){pending.delete(data.id);clearTimeout(task.timer);task.resolve({...data,bytes});}});ws.addEventListener('close',()=>{for(const task of pending.values()){clearTimeout(task.timer);task.reject(Error('连接已关闭'));}pending.clear();});const request=(method,params={},bytes)=>new Promise((resolve,reject)=>{const id='check-'+(++seq),header=JSON.stringify({v:1,id,method,params});pending.set(id,{resolve,reject,timer:setTimeout(()=>{pending.delete(id);reject(Error('协议请求超时：'+method));},10000)});if(bytes){const h=Buffer.from(header),n=Buffer.alloc(4);n.writeUInt32LE(h.length);ws.send(Buffer.concat([n,h,bytes]));}else ws.send(header);});return{close:()=>ws.close(),request,hello:await request('hello',{token:key})};}
async function ok(method,params,bytes){const r=await client.request(method,params,bytes);assert(r.ok,JSON.stringify(r));return r;}
async function readBytes(uri,size,expectedRevision){const chunks=[];for(let offset=0;offset<size;offset+=65536){const r=await ok('resource.read',{uri,offset,limit:65536,...(expectedRevision===undefined?{}:{expectedRevision})});assert(r.bytes.length<=65536);assert.equal(r.result.offset,offset);chunks.push(r.bytes);}return Buffer.concat(chunks);}
async function uploadBytes(params,bytes){const upload=(await ok('resource.upload.begin',{...params,size:bytes.length})).result.uploadId;for(let offset=0;offset<bytes.length;offset+=65536){const chunk=bytes.subarray(offset,offset+65536);assert.equal((await ok('resource.upload.chunk',{uploadId:upload,offset},chunk)).result.offset,offset+chunk.length);}return (await ok('resource.upload.finish',{uploadId:upload})).result;}
try{
 await start();client=await connect(token);assert(client.hello.ok);report.cases.push('真实程序启动与认证');const bad=await connect('invalid-token');assert.equal(bad.hello.ok,false);bad.close();report.cases.push('认证拒绝');
 const info=(await ok('resource.info')).result;assert(info.libraryId);report.libraryId=info.libraryId;
 const source=Buffer.from('中文🙂二进制资源往返'.repeat(8000));const upload=(await ok('resource.upload.begin',{name:'往返.txt',kind:'text',mimeType:'text/plain',size:source.length})).result.uploadId;
 for(let offset=0;offset<source.length;offset+=65536){const chunk=source.subarray(offset,offset+65536);assert.equal((await ok('resource.upload.chunk',{uploadId:upload,offset},chunk)).result.offset,offset+chunk.length);}
 const entry=(await ok('resource.upload.finish',{uploadId:upload})).result;assert(entry.uri.startsWith('pcstore://'+info.libraryId+'/'));report.cases.push('64KiB原始二进制分块上传');
 const chunks=[];for(let offset=0;offset<source.length;offset+=65536){const r=await ok('resource.read',{uri:entry.uri,offset,limit:65536});assert(r.bytes.length<=65536);assert.equal(r.result.offset,offset);chunks.push(r.bytes);}assert.deepEqual(Buffer.concat(chunks),source);report.cases.push('分块读取与逐字节校验');
 await ok('resource.rename',{uri:entry.uri,name:'改名.txt'});assert.equal((await ok('resource.stat',{uri:entry.uri})).result.name,'改名.txt');report.cases.push('改名及元信息');
 const denied=await client.request('resource.stat',{uri:'pcstore://'+info.libraryId+'/../../escape'});assert.equal(denied.ok,false);report.cases.push('拒绝路径穿越');
 const code=await uploadBytes({name:'代码.py',kind:'python-code',mimeType:'text/x-python'},Buffer.from('print("初始")\n'));assert.equal(code.documentRevision,1);
 const revisedBytes=Buffer.from('print("更新后的中文🙂")\n');const revised=await uploadBytes({name:code.name,kind:code.kind,mimeType:code.mimeType,uri:code.uri,expectedRevision:1},revisedBytes);assert.equal(revised.uri,code.uri);assert.equal(revised.documentRevision,2);assert.deepEqual(await readBytes(code.uri,revisedBytes.length,2),revisedBytes);
 assert.equal((await client.request('resource.upload.begin',{name:code.name,kind:code.kind,mimeType:code.mimeType,uri:code.uri,expectedRevision:1,size:10})).ok,false);assert.equal((await client.request('resource.read',{uri:code.uri,offset:0,limit:100,expectedRevision:1})).ok,false);report.cases.push('代码资源原子更新、CAS与旧版本拒绝');
 await stop();await start();client=await connect(token);assert(client.hello.ok);assert.equal((await ok('resource.info')).result.libraryId,info.libraryId);const saved=(await ok('resource.stat',{uri:entry.uri})).result;assert.equal(saved.name,'改名.txt');assert.deepEqual(await readBytes(entry.uri,source.length),source);assert.deepEqual(await readBytes(code.uri,revisedBytes.length,2),revisedBytes);report.cases.push('进程重启后的身份及逐字节内容持久化');
 await ok('resource.delete',{uri:code.uri});
 await ok('resource.delete',{uri:entry.uri});assert.equal((await client.request('resource.stat',{uri:entry.uri})).ok,false);assert.equal((await ok('resource.list',{offset:0,limit:20})).result.entries.length,0);report.cases.push('删除与列表一致');
 report.contentSha256=createHash('sha256').update(source).digest('hex');report.passed=true;
}catch(error){report.passed=false;report.error=String(error.stack??error);report.processLog=log;process.exitCode=1;}
finally{await stop();report.checkedAt=new Date().toISOString();await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:report.passed,cases:report.cases,error:report.error}));}
