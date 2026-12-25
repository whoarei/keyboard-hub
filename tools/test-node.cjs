'use strict';
const assert = require('node:assert/strict');
const { once, EventEmitter } = require('node:events');
const { createPreviewServer } = require('./dev-server.cjs');
const { startDesktop } = require('./desktop.cjs');
const { checkDocument, renderProtocol } = require('./render_protocol.cjs');

function launcher(platform = 'win32') {
  const host = Object.assign(new EventEmitter(), {
    platform,
    stdout: { write() {} },
    execPath: process.execPath,
  });
  const children = [],
    errors = [];
  const spawn = (name, args) => {
    const child = Object.assign(new EventEmitter(), {
      name,
      args,
      stdout: new EventEmitter(),
      killed: false,
      kill() {
        this.killed = true;
      },
    });
    children.push(child);
    return child;
  };
  startDesktop(spawn, host, { error: (e) => errors.push(e) });
  return { host, children, server: children[0], errors };
}

function testLauncher() {
  for (const platform of ['win32', 'linux']) {
    const { server, host, children } = launcher(platform);
    server.stdout.emit('data', 'Pre');
    assert.equal(children.length, 1);
    server.stdout.emit('data', 'view: http://127.0.0.1');
    server.stdout.emit('data', 'Preview: second');
    assert.equal(children.length, 2);
    assert.equal(children[1].name, platform === 'win32' ? 'cargo.exe' : 'cargo');
    assert.deepEqual(children[1].args, ['run', '--manifest-path', 'src-tauri/Cargo.toml']);
    children[1].emit('exit', 0);
    assert(server.killed);
    assert.equal(host.exitCode, 0);
  }
  const fail = launcher();
  fail.server.emit('error', Error('missing'));
  fail.server.emit('exit', 1);
  assert.equal(fail.host.exitCode, 1);
  assert.equal(fail.children.length, 1);
  assert(fail.errors.includes('missing'));
  const error = launcher();
  error.server.stdout.emit('data', 'Preview:');
  error.children[1].emit('error', Error('failed'));
  assert(error.server.killed);
  assert.equal(error.host.exitCode, 1);
  for (const started of [false, true]) {
    const x = launcher();
    if (started) x.server.stdout.emit('data', 'Preview:');
    x.host.emit('SIGINT');
    assert(x.children.every((c) => c.killed));
  }
}

async function testServer() {
  const server = createPreviewServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    for (const [url, type] of [
      ['/', 'text/html'],
      ['/app.js', 'text/javascript'],
      ['/styles.css', 'text/css'],
      ['/keyboard-layout.json', 'application/json'],
    ]) {
      const res = await fetch(base + url);
      assert.equal(res.status, 200);
      assert(res.headers.get('content-type').startsWith(type));
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert((await res.text()).length > 0);
    }
    assert.equal((await fetch(base + '/does-not-exist.txt')).status, 404);
    assert.equal((await fetch(base + '/%ZZ')).status, 400);
  } finally {
    const closed = once(server, 'close');
    server.close();
    await closed;
  }
}
(async () => {
  testLauncher();
  await testServer();
  const md = '# Title\n\n## Scope\n\n### Detail';
  const html = renderProtocol(md);
  checkDocument(md, html.replaceAll('\n', '\r\n'));
  assert.throws(() => checkDocument(md, html + '!'), /differs/);
  console.log('PASS: desktop lifecycle, preview server and document freshness');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
