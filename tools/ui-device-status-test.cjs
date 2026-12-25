const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('fs'),
  path = require('path'),
  assert = require('assert');
async function serve(page) {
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
}
(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_BIN,
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } }),
    errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    window.statusCount = 0;
    window.connected = true;
    window.pendingWrite = false;
    window.resolveWrite = null;
    const nativeInterval = window.setInterval;
    window.setInterval = (fn, ms, ...args) => {
      if (ms === 5000) {
        window.pollDevice = () => fn(...args);
        return 1;
      }
      return nativeInterval(fn, ms, ...args);
    };
    window.__TAURI__ = {
      core: {
        invoke: async (cmd, args) => {
          if (cmd === 'get_device_status') {
            window.statusCount++;
            return {
              connection_id: 1,
              connected: window.connected,
              vendor_id: '05AC',
              product_id: '024F',
              version: '0117',
              interface: 'MI_02',
            };
          }
          if (cmd === 'apply_lighting' || cmd === 'replace_top_keymap') {
            if (window.pendingWrite) await new Promise((r) => (window.resolveWrite = r));
            return { applied: true, readback_verified: false };
          }
          throw Error('unexpected ' + cmd);
        },
      },
    };
  });
  await serve(page);
  await page.goto('http://keystudio.test/', { waitUntil: 'networkidle' });
  await page.locator('#top-status').getByText('设备已连接').waitFor();
  await page.locator('#verified-setup').click();
  await page.locator('#sync').click();
  await page.locator('#lighting-result').getByText('灯效命令已获设备确认，尚未读回验证。').waitFor();
  await page.locator('#brightness').fill('40');
  assert.equal(await page.locator('#lighting-result').innerText(), '');
  await page.locator('#sync').click();
  await page.locator('#lighting-result').getByText('灯效命令已获设备确认，尚未读回验证。').waitFor();
  await page.locator('[data-page=profiles]').click();
  await page.locator('#duplicate-profile').click();
  await page.locator('[data-page=light]').click();
  assert.equal(await page.locator('#lighting-result').innerText(), '');
  await page.locator('[data-page=keys]').click();
  await page.locator('[data-key="13"]').click();
  await page.locator('#mapping-type').selectOption({ label: '键盘按键' });
  await page.locator('#mapping-value').selectOption('68');
  await page.locator('#keymap-sync').click();
  await page.locator('#keymap-review-confirm').click();
  await page.locator('#keymap-result').getByText('基础层命令已获设备确认，尚未读回验证。').waitFor();
  await page.locator('#mapping-type').selectOption({ label: '默认功能' });
  assert.equal(await page.locator('#keymap-result').innerText(), '');
  await page.locator('#keymap-sync').click();
  await page.locator('#keymap-review-confirm').click();
  await page.locator('#keymap-result').getByText('基础层命令已获设备确认，尚未读回验证。').waitFor();
  await page.evaluate(() => {
    window.connected = false;
    window.pollDevice();
  });
  await page.locator('#top-status').getByText('未检测到设备').waitFor();
  assert.equal(await page.locator('#keymap-result').innerText(), '');
  assert(await page.locator('#keymap-sync').isDisabled());
  await page.evaluate(() => {
    window.connected = true;
    window.pollDevice();
  });
  await page.locator('#top-status').getByText('设备已连接').waitFor();
  assert(await page.locator('#keymap-sync').isEnabled());
  await page.evaluate(() => (window.pendingWrite = true));
  await page.locator('#keymap-sync').click();
  await page.locator('#keymap-review-confirm').click();
  await page.waitForFunction(() => !!window.resolveWrite);
  const before = await page.evaluate(() => window.statusCount);
  await page.evaluate(() => window.pollDevice());
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.statusCount), before);
  await page.evaluate(() => window.resolveWrite());
  await page.locator('#keymap-result').getByText('基础层命令已获设备确认，尚未读回验证。').waitFor();
  await page.evaluate(() => {
    window.resolveWrite = null;
    window.pendingWrite = true;
    window.simHidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.simHidden });
  });
  await page.locator('#keymap-sync').click();
  await page.locator('#keymap-review-confirm').click();
  await page.waitForFunction(() => !!window.resolveWrite);
  const beforeHidden = await page.evaluate(() => window.statusCount);
  await page.evaluate(() => {
    window.simHidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    window.connected = false;
    window.simHidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await page.evaluate(() => window.statusCount), beforeHidden);
  await page.evaluate(() => window.resolveWrite());
  await page.locator('#top-status').getByText('未检测到设备').waitFor();
  assert.equal(await page.locator('#keymap-result').innerText(), '');
  assert(await page.locator('#keymap-sync').isDisabled());
  assert((await page.evaluate(() => window.statusCount)) > beforeHidden);
  assert.equal(errors.length, 0, errors.join());
  const browserPage = await browser.newPage();
  await browserPage.addInitScript(() => {
    window.timers = [];
    window.setInterval = (fn, ms) => {
      window.timers.push(ms);
      return 1;
    };
  });
  await serve(browserPage);
  await browserPage.goto('http://keystudio.test/', { waitUntil: 'networkidle' });
  assert(!(await browserPage.evaluate(() => window.timers.includes(5000))));
  console.log(
    'PASS: sync result invalidation on edits/profile switch/disconnect; reconnect; polling waits for writes; hidden/disconnected during write invalidates late results and triggers refresh; browser no polling',
  );
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
