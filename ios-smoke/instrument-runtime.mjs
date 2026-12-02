import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(process.argv[2]);
const index = path.join(root, 'index.html');
const html = fs.readFileSync(index, 'utf8');
if (!html.includes('<head>')) throw Error('前端入口缺少 head，不能插入诊断观察器');
fs.copyFileSync(fileURLToPath(new URL('./runtime-observer.js', import.meta.url)), path.join(root, 'native-runtime-observer.js'));
// 仅诊断包复用已安装的官方 IPC/Channel 实现，不手写或伪造 Rust 通道。
const tauri = path.resolve('node_modules/@tauri-apps/api');
const diagnostic = path.join(root, 'diagnostic-tauri');
fs.mkdirSync(path.join(diagnostic, 'external/tslib'), { recursive: true });
fs.copyFileSync(path.join(tauri, 'core.js'), path.join(diagnostic, 'core.js'));
fs.copyFileSync(path.join(tauri, 'external/tslib/tslib.es6.js'), path.join(diagnostic, 'external/tslib/tslib.es6.js'));
fs.writeFileSync(index, html.replace('<head>', '<head><script src="/native-runtime-observer.js"></script>'));
console.log('独立原生诊断包已加入只读导航观察器；正式构建不运行此步骤');
