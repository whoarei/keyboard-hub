const { spawn } = require('child_process');
const path = require('path');
const server = spawn(process.execPath, [path.join(__dirname, 'dev-server.cjs')], {stdio: ['ignore', 'pipe', 'inherit']});
let cargo, started = false;
server.stdout.on('data', chunk => {
  process.stdout.write(chunk);
  if (!started && chunk.toString().includes('Preview:')) {
    started = true;
    cargo = spawn(process.platform === 'win32' ? 'cargo.exe' : 'cargo', ['run', '--manifest-path', 'src-tauri/Cargo.toml'], {stdio: 'inherit'});
    cargo.on('error', error => { console.error(error.message); server.kill(); process.exitCode = 1; });
    cargo.on('exit', code => { server.kill(); process.exitCode = code ?? 1; });
  }
});
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
server.on('exit', code => { if (!started) { console.error('预览服务器无法启动，未启动桌面程序。'); process.exitCode = code || 1; } });
process.on('SIGINT', () => { if (cargo) cargo.kill(); server.kill(); });
