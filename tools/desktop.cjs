const path = require('node:path');

// Launch the desktop client only once the local preview server is listening.
function startDesktop(spawn, host = process, log = console) {
  const server = spawn(host.execPath, [path.join(__dirname, 'dev-server.cjs')], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let cargo,
    ready = '';
  const fail = (error) => {
    log.error(error.message);
    host.exitCode = 1;
  };
  server.stdout.on('data', (chunk) => {
    host.stdout.write(chunk);
    if (cargo) return;
    ready += chunk.toString();
    if (!ready.includes('Preview:')) return;
    cargo = spawn(
      host.platform === 'win32' ? 'cargo.exe' : 'cargo',
      ['run', '--manifest-path', 'src-tauri/Cargo.toml'],
      { stdio: 'inherit' },
    );
    cargo.on('error', (error) => {
      fail(error);
      server.kill();
    });
    cargo.on('exit', (code) => {
      server.kill();
      host.exitCode = code ?? 1;
    });
  });
  server.on('error', fail);
  server.on('exit', (code) => {
    if (!cargo) {
      log.error('预览服务器无法启动，未启动桌面程序。');
      host.exitCode = code || 1;
    }
  });
  host.on('SIGINT', () => {
    if (cargo) cargo.kill();
    server.kill();
  });
}
module.exports = { startDesktop };
if (require.main === module) startDesktop(require('node:child_process').spawn);
