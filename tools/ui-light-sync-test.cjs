const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('fs'),
  path = require('path'),
  assert = require('assert');
(async () => {
  const b = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_BIN,
    args: ['--no-sandbox'],
  });
  const page = await b.newPage({ viewport: { width: 1440, height: 920 } }),
    errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    window.calls = [];
    window.failSync = false;
    window.__TAURI__ = {
      core: {
        invoke: async (cmd, args) => {
          if (cmd === 'get_device_status') return { connection_id: 1, connected: true };
          if (cmd === 'apply_lighting') {
            window.calls.push(args);
            await new Promise((r) => setTimeout(r, 150));
            if (window.failSync) throw Error('injected failure');
            return { applied: true, readback_verified: false };
          }
          throw Error('unknown');
        },
      },
    };
  });
  await page.route('http://keystudio.test/**', async (route) => {
    const u = new URL(route.request().url()),
      f = path.resolve('src', '.' + (u.pathname === '/' ? '/index.html' : u.pathname)),
      ext = path.extname(f);
    try {
      await route.fulfill({
        status: 200,
        contentType: {
          '.html': 'text/html',
          '.js': 'application/javascript',
          '.json': 'application/json',
          '.css': 'text/css',
        }[ext],
        body: fs.readFileSync(f),
      });
    } catch {
      await route.fulfill({ status: 404 });
    }
  });
  await page.goto('http://keystudio.test/', { waitUntil: 'networkidle' });
  assert(await page.getByText(/随波逐流约 20%、80% 及 10\/15 已现场观察/).isVisible());
  assert(await page.locator('#sync').isEnabled());
  await page.locator('#verified-setup').click();
  await page.locator('[data-color="#b5e882"]').click();
  await page.locator('#random-color').selectOption('false');
  await page.locator('#direction').selectOption('left');
  await page.locator('#brightness').fill('50');
  assert(await page.locator('#sync').isEnabled());
  await page.locator('#sync').click();
  assert(await page.locator('#sync').isDisabled());
  await page.locator('#lighting-result').getByText('灯效命令已获设备确认，尚未读回验证。').waitFor();
  let c = await page.evaluate(() => window.calls[0]);
  assert.deepStrictEqual(c, {
    connectionId: 1,
    request: {
      mode: 'static',
      brightness: 8,
      speed: 10,
      red: 181,
      green: 232,
      blue: 130,
      randomColor: false,
      direction: 1,
    },
  });
  await page.locator('#speed').fill('33');
  await page.locator('#sync').click();
  await page.locator('#lighting-result').getByText('灯效命令已获设备确认，尚未读回验证。').waitFor();
  assert.equal((await page.evaluate(() => window.calls[1])).request.speed, 5);
  await page.locator('#effect-select').selectOption('动态呼吸');
  assert.equal(await page.locator('#effect-select option[value="动态呼吸"]').innerText(), '动态呼吸');
  assert(await page.locator('#sync').isEnabled());
  await page.locator('#sync').click();
  await page.locator('#lighting-result').getByText('灯效命令已获设备确认，尚未读回验证。').waitFor();
  assert.equal((await page.evaluate(() => window.calls[2])).request.mode, 'breathing');
  await page.locator('#effect-select').selectOption('漫天飞雪');
  assert(await page.locator('#sync').isEnabled());
  assert.equal(
    await page.locator('#effect-select option[value="漫天飞雪"]').innerText(),
    '漫天飞雪（已观察到变化）',
  );
  await page.locator('#effect-select').selectOption('逐键自定义');
  assert(await page.locator('#sync').isDisabled());
  await page.locator('#effect-select').selectOption({ label: '随波逐流' });
  await page.evaluate(() => (window.failSync = true));
  await page.locator('#sync').click();
  await page
    .locator('#lighting-result')
    .getByText(/同步失败：.*injected failure/)
    .waitFor();
  await page.locator('[data-page=keys]').click();
  assert(await page.locator('#sync').isDisabled());
  assert.equal(errors.length, 0, errors.join());
  console.log(
    'PASS: verified-scope gating, brightness scaling, complete request, busy state, ACK-not-readback, error state, cross-page disabled',
  );
  await b.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
