const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
async function serve(page) {
  await page.route('http://keystudio.test/**', async (route) => {
    const url = new URL(route.request().url());
    const file = path.resolve('src', '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    const ext = path.extname(file);
    try {
      await route.fulfill({
        status: 200,
        contentType: {
          '.html': 'text/html',
          '.js': 'application/javascript',
          '.json': 'application/json',
          '.css': 'text/css',
        }[ext],
        body: fs.readFileSync(file),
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
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    window.mockStatus = { connected: false, message: '检测到目标设备，但无法读取 HID 接口 <img src=x>' };
    window.__TAURI__ = {
      core: {
        invoke: async (command) => {
          if (command === 'get_device_status') return window.mockStatus;
          throw Error('unexpected command: ' + command);
        },
      },
    };
  });
  await serve(page);
  await page.goto('http://keystudio.test/', { waitUntil: 'networkidle' });
  await page.locator('[data-page=settings]').click();
  await page
    .locator('#device-status-message')
    .getByText('检测到目标设备，但无法读取 HID 接口 <img src=x>', { exact: true })
    .waitFor();
  assert.equal(await page.locator('#device-status-message img').count(), 0, 'backend text must be escaped');
  assert((await page.locator('.device-connection-help').innerText()).includes('USB 有线配置'));
  assert((await page.locator('.device-connection-help').innerText()).includes('数据线两端'));
  await page.evaluate(() => {
    window.mockStatus = {
      connection_id: 1,
      connected: true,
      message: '已识别配置接口（只读）',
      vendor_id: '05AC',
      product_id: '024F',
    };
  });
  await page.locator('#refresh-settings').click();
  await page.locator('#device-status-message').getByText('已识别配置接口（只读）').waitFor();
  assert.equal(
    await page.locator('.device-connection-help').count(),
    0,
    'connected state should not show disconnected guidance',
  );
  await page.evaluate(() => {
    window.mockStatus = { connected: false, message: '未检测到 GK600FS，请检查 USB 连接' };
  });
  await page.locator('#refresh-settings').click();
  await page.locator('#device-status-message').getByText('未检测到 GK600FS，请检查 USB 连接').waitFor();
  assert((await page.locator('.device-connection-help').innerText()).includes('有线模式'));
  await page.locator('[data-page=light]').click();
  assert((await page.locator('#sync').getAttribute('title')).includes('USB 有线'));
  await page.locator('[data-page=keys]').click();
  assert((await page.locator('#keymap-hint').innerText()).includes('USB 有线'));
  assert.equal(errors.length, 0, errors.join('\n'));
  const preview = await browser.newPage();
  await serve(preview);
  await preview.goto('http://keystudio.test/', { waitUntil: 'networkidle' });
  await preview.locator('[data-page=settings]').click();
  assert((await preview.locator('.device-connection-help').innerText()).includes('浏览器预览无法检测'));
  console.log(
    'PASS: disconnected wired guidance, escaped backend status, connected/refresh states, action hints and browser preview',
  );
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
