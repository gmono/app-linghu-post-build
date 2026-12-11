// 仅GitHub原生Runner使用；固定官方发行版与摘要，不在开发机启动Windows环境。
import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';

if(process.env.GITHUB_ACTIONS!=='true')throw Error('Podman原生安装只允许在本项目GitHub CI内执行');
const root=path.resolve(process.argv[2]??'');
if(!process.argv[2]||!process.env.RUNNER_TEMP||!root.startsWith(path.resolve(process.env.RUNNER_TEMP)+path.sep))throw Error('安装暂存目录必须属于Runner临时目录');
const specs={
  win32:{file:'podman-remote-release-windows_amd64.zip',bytes:30615016,sha256:'ec14bd2f64140854b8a92194c5fc6aad3be04b20e5468d70ddf1a4264c14c102'},
  darwin:{file:'podman-installer-macos-amd64.pkg',bytes:58087904,sha256:'b9bad32646acea5505a7dea15fd82b92844471fba38fe0caab7ad767322ab331'},
};
const spec=specs[process.platform];if(!spec||process.arch!=='x64')throw Error('本次仅验证Windows/macOS x86_64');
await fs.mkdir(root,{recursive:true});const archive=path.join(root,spec.file),partial=archive+'.part';
process.env.NODE_TLS_REJECT_UNAUTHORIZED='1';
for(;;){
  try{
    const response=await fetch('https://github.com/podman-container-tools/podman/releases/download/v5.2.5/'+spec.file,{signal:AbortSignal.timeout(180000)});
    if([408,429].includes(response.status)||response.status>=500)throw Error('网络HTTP '+response.status);
    if(!response.ok)throw Error('发行包HTTP '+response.status);
    const {createWriteStream}=await import('node:fs');
    await pipeline(Readable.fromWeb(response.body),createWriteStream(partial));
    if((await fs.stat(partial)).size!==spec.bytes)throw Error('发行包大小不符');
    const hash=createHash('sha256');for await(const chunk of createReadStream(partial))hash.update(chunk);
    if(hash.digest('hex')!==spec.sha256)throw Error('发行包SHA-256不符');
    await fs.rename(partial,archive);break;
  }catch(error){
    if(!/网络HTTP|fetch failed|timeout|timed out|aborted|terminated|ECONN|ENET|EAI_AGAIN|TLS|socket/i.test(String(error)))throw error;
    console.error('Podman发行包网络故障，5秒后重试');await new Promise(r=>setTimeout(r,5000));
  }
}
let executable;
if(process.platform==='win32'){
  const destination=path.join(root,'program');await fs.mkdir(destination,{recursive:true});
  if(!process.env.SystemRoot||!path.isAbsolute(process.env.SystemRoot))throw Error('Windows系统目录无效，不能选择原生解压程序');
  const nativeTar=path.join(process.env.SystemRoot,'System32','tar.exe');
  execFileSync(nativeTar,['-xf',archive,'-C',destination],{stdio:'inherit'});
  const matches=[];let count=0;
  async function walk(folder){for(const e of await fs.readdir(folder,{withFileTypes:true})){if(++count>5000)throw Error('发行包文件数异常');const file=path.join(folder,e.name);if(e.isDirectory())await walk(file);else if(e.name==='podman.exe')matches.push(file);}}
  await walk(destination);if(matches.length!==1)throw Error('Podman程序不唯一');executable=matches[0];
}else{
  execFileSync('sudo',['installer','-pkg',archive,'-target','/'],{stdio:'inherit'});
  executable='/opt/podman/bin/podman';await fs.access(executable);
}
const version=execFileSync(executable,['--version'],{encoding:'utf8'}).trim();
if(!/\b5\.2\.5\b/.test(version))throw Error('Podman实际版本不符');
await fs.appendFile(process.env.GITHUB_ENV,'PODMAN_EXECUTABLE='+executable+'\n');
await fs.writeFile(path.join(root,'installation.json'),JSON.stringify({version,platform:process.platform,executable,...spec,verified:true},null,2)+'\n');
console.log(JSON.stringify({version,platform:process.platform,archiveVerified:true,executable}));
