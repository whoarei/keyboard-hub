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
    window.failKeymap = false;
    window.__TAURI__ = {
      core: {
        invoke: async (cmd, args) => {
          if (cmd === 'get_device_status') return { connection_id: 1, connected: true };
          if (cmd === 'replace_top_keymap') {
            window.calls.push(args);
            await new Promise((r) => setTimeout(r, 120));
            if (window.failKeymap) throw Error('模拟设备失败');
            return { applied: true, readback_verified: false };
          }
          throw Error('unexpected ' + cmd);
        },
      },
    };
  });
  await page.route('http://keystudio.test/**', async (route) => {
    const u = new URL(route.request().url()),
      f = path.resolve('src', '.' + (u.pathname === '/' ? '/index.html' : u.pathname)),
      ext = path.extname(f);
    try {
      let body = fs.readFileSync(f);
      await route.fulfill({
        status: 200,
        contentType: {
          '.html': 'text/html',
          '.js': 'application/javascript',
          '.json': 'application/json',
          '.css': 'text/css',
        }[ext],
        body,
      });
    } catch {
      await route.fulfill({ status: 404 });
    }
  });
  await page.goto('http://keystudio.test/', { waitUntil: 'networkidle' });
  await page.locator('[data-page=keys]').click();
  assert(
    await page
      .locator('.keymap-warning')
      .getByText(
        /已实测 F12→A 可输出 a；提交空基础层映射表后，F12 不再输出 a。其他组合及设备配置读回尚未验证/,
      )
      .isVisible(),
  );
  await page.locator('[data-key="13"]').click();
  await page.locator('#mapping-type').selectOption({ label: '键盘按键' });
  await page.locator('#mapping-value').selectOption('4');
  assert(await page.locator('#keymap-sync').isEnabled());
  await page.locator('#keymap-sync').click();
  assert(await page.locator('#keymap-review').isVisible());
  assert(await page.locator('#keymap-review').getByText('F12 → A').isVisible());
  assert.equal(await page.evaluate(() => window.calls.length), 0);
  await page.locator('#keymap-review-cancel').click();
  assert.equal(await page.evaluate(() => window.calls.length), 0);
  await page.locator('#keymap-sync').click();
  await page.locator('#keymap-review-confirm').click();
  await page.locator('#keymap-result').getByText('基础层命令已获设备确认，尚未读回验证。').waitFor();
  assert.deepStrictEqual(await page.evaluate(() => window.calls[0]), {
    connectionId: 1,
    request: { mappings: [{ keyIndex: 13, usage: 4 }] },
  });
  await page.locator('[data-key="12"]').click();
  await page.locator('#mapping-type').selectOption({ label: '禁用按键' });
  assert(await page.locator('#keymap-sync').isDisabled());
  assert(
    await page
      .locator('.keymap-errors')
      .getByText(/F11：禁用按键尚不支持/)
      .isVisible(),
  );
  await page.locator('#reset-mapping').click();
  await page.locator('[data-layer="fn"]').click();
  assert(await page.locator('#keymap-sync').isDisabled());
  await page.locator('[data-layer="top"]').click();
  await page.evaluate(() => (window.failKeymap = true));
  await page.locator('#keymap-sync').click();
  await page.locator('#keymap-review-confirm').click();
  await page
    .locator('#keymap-result')
    .getByText(/替换失败：.*模拟设备失败/)
    .waitFor();
  await page.locator('[data-key="13"]').click();
  await page.locator('#reset-mapping').click();
  await page.locator('#keymap-sync').click();
  assert(
    await page
      .locator('#keymap-review')
      .getByText('当前没有自定义映射：执行后整个基础层将恢复默认。')
      .isVisible(),
  );
  await page.evaluate(() => (window.failKeymap = false));
  await page.locator('#keymap-review-confirm').click();
  await page.locator('#keymap-result').getByText('基础层命令已获设备确认，尚未读回验证。').waitFor();
  assert.deepStrictEqual(await page.evaluate(() => window.calls[2]), {
    connectionId: 1,
    request: { mappings: [] },
  });
  assert.equal(errors.length, 0, errors.join());
  console.log(
    'PASS: validation scope, Top replacement review, F12 to A request, unsupported item gating, Fn gating, failure, empty-table restore request',
  );
  await b.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
