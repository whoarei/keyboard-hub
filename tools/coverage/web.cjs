'use strict';
// Build an ephemeral, instrumented copy. No change to the front-end assets
// consumed by Tauri. The copy is under coverage/ to use the locked node_modules.
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createInstrumenter } = require('istanbul-lib-instrument');
const { createCoverageMap } = require('istanbul-lib-coverage');
const root = path.resolve(__dirname, '../..'),
  work = path.resolve(process.argv[2]);
assert.equal(path.dirname(work), path.join(root, 'coverage'));
const data = path.join(work, 'hits');
fs.mkdirSync(data, { recursive: true });
fs.mkdirSync(path.join(work, 'tools'));
for (const name of ['src', 'tests', 'package.json', 'GK600FS_USB通信协议.md', 'GK600FS_USB通信协议.html']) {
  fs.cpSync(path.join(root, name), path.join(work, name), { recursive: true });
}
const productionTools = ['desktop.cjs', 'dev-server.cjs', 'render_protocol.cjs'];
const tools = [
  ...productionTools,
  'run-ui-tests.cjs',
  'test-node.cjs',
  ...fs.readdirSync(path.join(root, 'tools')).filter((name) => /^ui-.*\.cjs$/.test(name)),
];
for (const name of tools) fs.copyFileSync(path.join(root, 'tools', name), path.join(work, 'tools', name));
const files = [
  ...fs
    .readdirSync(path.join(root, 'src'), { recursive: true })
    .filter((f) => f.endsWith('.js'))
    .map((f) => 'src/' + f.split(path.sep).join('/')),
  ...productionTools.map((n) => 'tools/' + n),
];
const all = createCoverageMap({});
for (const name of files) {
  const instrument = createInstrumenter({ esModules: name.endsWith('.js'), compact: true, autoWrap: false });
  const source = fs.readFileSync(path.join(root, name), 'utf8');
  fs.writeFileSync(path.join(work, name), instrument.instrumentSync(source, name));
  all.addFileCoverage(instrument.lastFileCoverage());
}
function run(file, args = []) {
  const proc = spawnSync(process.execPath, [...args, file], {
    cwd: work,
    env: { ...process.env, KH_COV_DATA: data, PLAYWRIGHT_MODULE: path.join(__dirname, 'playwright.cjs') },
    stdio: 'inherit',
  });
  if (proc.error) throw proc.error;
  assert.equal(proc.status, 0, file + ' failed');
}
fs.writeFileSync(
  path.join(work, 'save.cjs'),
  "process.on('exit',()=>require('node:fs').writeFileSync(require('node:path').join(process.env.KH_COV_DATA,'node.json'),JSON.stringify(globalThis.__coverage__||{})))",
);
run('tools/test-node.cjs', ['--require', './save.cjs']);
run('tools/run-ui-tests.cjs');
const scripts = tools.filter((name) => /^ui-(?:.*-)?(?:test|smoke)\.cjs$/.test(name));
for (const file of ['node', ...scripts]) {
  const hits = JSON.parse(fs.readFileSync(path.join(data, file + '.json'), 'utf8'));
  assert(Object.keys(hits).length > 0, 'Coverage not collected for ' + file);
  all.merge(hits);
}
const metrics = {};
for (const name of files) {
  const item = all.fileCoverageFor(name);
  metrics[name] = { ...item.toSummary().toJSON(), missed: item.getUncoveredLines().map(Number) };
}
fs.writeFileSync(path.join(work, 'web.json'), JSON.stringify(metrics));
