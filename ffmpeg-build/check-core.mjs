// 命令行WASM验收；这是构建检查，不能替代真实Tauri和手机验收。
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const directory=path.resolve(process.argv[2]??'');
const output=path.resolve(process.argv[3]??'');
assert(process.argv[2]&&process.argv[3],'需要核心目录和报告目录');
await fs.mkdir(output,{recursive:true});
globalThis.self={location:{href:pathToFileURL(path.join(directory,'ffmpeg-core.js')).href}};
const {default:createCore}=await import(pathToFileURL(path.join(directory,'ffmpeg-core.js')).href);
const wasm=await fs.readFile(path.join(directory,'ffmpeg-core.wasm'));
const core=await createCore({wasmBinary:wasm});
let log=[];
core.setLogger(event=>log.push(event.message));
function run(args,success=true){
  core.reset();log=[];
  const result=core.exec(...args);
  const text=log.join('\n');
  if(success)assert.equal(result,0,text.slice(-12000));
  else assert.notEqual(result,0,'非法参数应返回非零');
  return text;
}
const sourceFiles=[];
for(const name of ['ffmpeg-core.js','ffmpeg-core.wasm']){
  const bytes=name.endsWith('.wasm')?wasm:await fs.readFile(path.join(directory,name));
  sourceFiles.push({file:name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
}
const report={node:process.version,host:process.platform,sourceFiles,cases:[],realTauriVerified:false,physicalPhonesVerified:false,passed:false};
try{
  const version=run(['-version']);
  assert.match(version,/--enable-gpl/);
  const encoders=run(['-hide_banner','-encoders']);
  const required=['libx264','libx265','libvpx','libvpx-vp9','libmp3lame','libtheora','libvorbis','libopus','libwebp','aac','png'];
  for(const name of required)assert(new RegExp('\\s'+name+'\\s').test(encoders),'缺少编码器：'+name);
  const filters=run(['-hide_banner','-filters']);
  for(const name of ['ass','drawtext','zscale'])assert(new RegExp('\\s'+name+'\\s').test(filters),'缺少滤镜：'+name);
  report.cases.push({name:'完整编码器与字体缩放滤镜',encoders:required,filters:['ass','drawtext','zscale']});
  await fs.writeFile(path.join(output,'version.txt'),version+'\n');
  await fs.writeFile(path.join(output,'encoders.txt'),encoders+'\n');
  await fs.writeFile(path.join(output,'filters.txt'),filters+'\n');
  run(['-linghu-invalid-option'],false);
  report.cases.push({name:'错误退出及reset恢复'});
  const fixture=path.join(output,'fixture.mp4');
  execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=red:s=64x48:r=6:d=0.5','-f','lavfi','-i','color=blue:s=64x48:r=6:d=0.5','-f','lavfi','-i','sine=frequency=440:sample_rate=8000:duration=1','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0[out]','-map','[out]','-map','2:a','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',fixture]);
  const bytes=await fs.readFile(fixture);
  assert(bytes.length<128*1024,'夹具必须有界');
  core.FS.writeFile('input.mp4',bytes);
  run(['-i','input.mp4','-vf','scale=32:24,hflip,fps=6','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-c:a','aac','-b:a','64k','-t','1','result.mp4']);
  const video=core.FS.readFile('result.mp4');
  const file=path.join(output,'result.mp4');
  await fs.writeFile(file,video);
  const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',file],{encoding:'utf8'}));
  const visual=probe.streams.find(stream=>stream.codec_type==='video');
  const audio=probe.streams.find(stream=>stream.codec_type==='audio');
  assert.equal(visual.codec_name,'h264');assert.equal(visual.width,32);assert.equal(visual.height,24);
  assert.equal(audio.codec_name,'aac');assert(Math.abs(Number(probe.format.duration)-1)<0.3);
  const pixels=execFileSync('ffmpeg',['-v','error','-i',file,'-map','0:v:0','-vf','scale=1:1','-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
  assert.equal(pixels.length,18);assert(pixels[0]>200&&pixels[2]<40&&pixels[17]>200&&pixels[15]<40);
  const pcm=execFileSync('ffmpeg',['-v','error','-i',file,'-map','0:a:0','-ac','1','-ar','8000','-f','f32le','pipe:1']);
  let energy=0;for(let at=0;at<pcm.length;at+=4)energy+=pcm.readFloatLE(at)**2;
  const rms=Math.sqrt(energy/(pcm.length/4));assert(rms>0.03);
  report.cases.push({name:'真实H264及AAC转码与独立逐帧解码',bytes:video.length,frames:6,rms,probe,sha256:createHash('sha256').update(video).digest('hex')});
  run(['-i','input.mp4','-vn','-c:a','libmp3lame','-ar','16000','result.mp3']);
  run(['-i','result.mp3','-c:a','flac','result.flac']);
  await fs.writeFile(path.join(output,'result.flac'),core.FS.readFile('result.flac'));
  const flac=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',path.join(output,'result.flac')],{encoding:'utf8'}));
  assert.equal(flac.streams[0].sample_rate,'16000');assert.equal(flac.streams[0].codec_name,'flac');
  report.cases.push({name:'MP3及FLAC往返',sampleRate:16000});
  report.passed=true;
}catch(error){report.error=String(error.stack??error);throw error;}
finally{await fs.writeFile(path.join(output,'core-check.json'),JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,report:path.join(output,'core-check.json')}));
