// All tests use Playwright route fixtures and never open a real HID device.
const { readdirSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const tests = readdirSync(__dirname)
  .filter((name) => /^ui-(?:.*-)?(?:test|smoke)\.cjs$/.test(name))
  .sort();
if (!tests.length) throw Error('No UI tests found');
const failed = [];
for (const file of tests) {
  console.log('Running', file);
  const run = spawnSync(process.execPath, [path.join(__dirname, file)], {
    cwd: path.resolve(__dirname, '..'),
    stdio: 'inherit',
    timeout: 120000,
    env: { ...process.env, UI_SKIP_SCREENSHOTS: '1' },
  });
  if (run.error) console.error(run.error);
  if (run.status !== 0) failed.push(file);
}
console.log('UI scripts passed', tests.length - failed.length, '/', tests.length);
if (failed.length) {
  console.error('Failed', failed);
  process.exitCode = 1;
}
