// 真实Manager→专用Podman Machine→Ubuntu容器；不把编译或夹具计作容器通过。
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import {spawn,execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
const [binary,podman,work,output]=process.argv.slice(2);
assert(binary&&podman&&work&&output,'需要Manager、Podman、绝对工作目录及报告');
assert(path.isAbsolute(work));
await fs.mkdir(work,{recursive:true});
const server=net.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));
const token=randomBytes(32).toString('hex'),root=path.join(work,'root'),config=path.join(work,'config.json');
const backend=process.env.LINGHU_MANAGER_BACKEND??'machine';assert(['local','machine'].includes(backend));
const dataRoot=process.env.LINGHU_MANAGER_DATA_ROOT??root;assert(path.isAbsolute(dataRoot));
await fs.writeFile(config,JSON.stringify({version:1,listen:'127.0.0.1:'+port,token,root:dataRoot,podman,defaultImage:'docker.io/library/ubuntu:22.04',backend:{kind:backend,...(backend==='machine'&&process.platform==='win32'?{provider:'wsl'}:{})}}),{mode:0o600});
const report={platform:process.platform,backend,sourceCommit:process.env.SOURCE_REF??null,cases:[],progress:[],podmanExecuted:false,machineReady:false,physicalRemotePhoneVerified:false};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
let child,client,created,log='';
async function start(){child=spawn(binary,['--config',config],{stdio:['ignore','pipe','pipe']});child.stdout.on('data',d=>log+=d);child.stderr.on('data',d=>log+=d);child.on('error',e=>log+=e.message);}
async function stop(){client?.close();client=undefined;if(child&&child.exitCode===null){const done=new Promise(r=>child.once('exit',r));child.kill();await Promise.race([done,pause(5000)]);if(child.exitCode===null){child.kill('SIGKILL');await Promise.race([done,pause(3000)]);}}}
async function connect(){
  let ws;for(let i=0;i<100;i++){
    ws=new WebSocket('ws://127.0.0.1:'+port);try{await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});break;}
    catch{ws.close();if(child.exitCode!==null)throw Error('Manager启动失败：'+log);await pause(100);ws=undefined;}
  }
  assert(ws,'Manager未监听');let sequence=0;const pending=new Map(),events=[];
  ws.addEventListener('message',event=>{
    const data=JSON.parse(event.data);if(data.event){events.push(data);if(data.event==='request.progress'){report.progress.push({text:data.text,at:Date.now()});console.log(data.text);}return;}
    const task=pending.get(data.id);if(task){pending.delete(data.id);clearTimeout(task.timer);task.resolve(data);}
  });
  ws.addEventListener('close',()=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('连接已关闭'));}pending.clear();});
  const request=(method,params={},id='container-'+(++sequence))=>new Promise((resolve,reject)=>{
    pending.set(id,{resolve,reject,timer:setTimeout(()=>{pending.delete(id);reject(Error('请求超时：'+method));},method==='workspace.create'||method==='engine.start'?900000:60000)});
    ws.send(JSON.stringify({v:1,id,method,params}));
  });
  const auth=await request('hello',{token});assert(auth.ok);return{request,events,close:()=>ws.close()};
}
async function ok(method,params,id){const r=await client.request(method,params,id);assert(r.ok,JSON.stringify(r));return r.result;}
async function shell(command,id){const result=await ok('shell.exec',{workspaceId:created,command},id);assert(result.success);return client.events.filter(x=>x.id===id&&x.event==='shell.output');}
try{
  if(process.platform==='darwin')report.hypervisorSupport=execFileSync('sysctl',['-n','kern.hv_support'],{encoding:'utf8'}).trim();
  if(process.platform==='win32'){
    try{report.wslStatus=execFileSync('wsl.exe',['--status'],{encoding:'utf16le',stdio:['ignore','pipe','pipe']}).trim();}catch(e){report.wslPreflightError='WSL状态命令退出'+e.status;}
  }
  await start();client=await connect();
  report.podmanExecuted=true;
  const initial=await ok('manager.status');assert.equal(initial.backend.kind,backend);const identity=initial.backend.machineName;report.machineName=identity;report.storageRoot=initial.root;
  const ready=await ok('engine.start');report.machineReady=backend==='machine';assert.equal(ready.machineName,identity);report.cases.push(backend==='machine'?'真实专用Machine初始化及独立配置／镜像目录校验':'真实Linux本地后端及独立存储配置');
  const w=await ok('workspace.create',{name:'原生CI Ubuntu22.04容器'});created=w.id;assert.equal(w.state,'running');report.cases.push('真实Ubuntu22.04容器创建');
  const output=await shell('set -eu; grep VERSION_ID /etc/os-release; printf "持久内容🙂" > /workspace/persist.txt; printf "流式标准输出"; printf "流式标准错误" >&2','shell-first');
  assert(output.some(x=>x.stream==='stdout'&&x.text.includes('22.04')));assert(output.some(x=>x.stream==='stdout'&&x.text.includes('流式标准输出')));assert(output.some(x=>x.stream==='stderr'&&x.text.includes('流式标准错误')));report.cases.push('容器真实Shell及分段stdout／stderr、Unicode');
  await ok('workspace.stop',{workspaceId:created});await ok('workspace.start',{workspaceId:created});
  assert((await shell('cat /workspace/persist.txt','shell-persist')).some(x=>x.text==='持久内容🙂'));report.cases.push('工作区停止启动后挂载文件持久化');
  const hanging=client.request('shell.exec',{workspaceId:created,command:'trap "" TERM; while :; do printf x >> /workspace/stop-test.txt; sleep 0.05; done'},'shell-cancel');
  const deadline=Date.now()+10000;while(Date.now()<deadline){try{if((await fs.stat(path.join(dataRoot,'workspaces',created,'work/stop-test.txt'))).size>0)break;}catch{}await pause(100);}
  const file=path.join(dataRoot,'workspaces',created,'work/stop-test.txt');assert((await fs.stat(file)).size>0);
  assert((await ok('shell.cancel',{requestId:'shell-cancel'})).stopped);assert.equal((await hanging).ok,false);
  const n=(await fs.stat(file)).size;await pause(700);assert.equal((await fs.stat(file)).size,n);report.cases.push('忽略TERM的真实容器进程组停止且文件不再增长');
  await stop();await start();client=await connect();const restarted=await ok('manager.status');assert.equal(restarted.backend.machineName,identity);
  assert((await shell('cat /workspace/persist.txt','shell-restart')).some(x=>x.text==='持久内容🙂'));report.cases.push('Manager重启复用同一引擎身份与工作区数据');
  const removed=created;await ok('workspace.remove',{workspaceId:created});created=undefined;assert(!(await ok('workspace.list')).workspaces.some(x=>x.id===removed));report.cases.push('真实容器及专用工作区删除');
  if(backend==='machine'){await ok('engine.stop');report.cases.push('仅停止本实例的专用Machine');}report.passed=true;
}catch(error){report.passed=false;report.error=String(error.stack??error);report.processLog=log;process.exitCode=1;}
finally{
  if(client){if(created)await client.request('workspace.remove',{workspaceId:created}).catch(()=>{});if(backend==='machine')await client.request('engine.stop').catch(()=>{});}
  await stop();report.checkedAt=new Date().toISOString();await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({passed:report.passed,podmanExecuted:report.podmanExecuted,cases:report.cases,error:report.error}));
}
