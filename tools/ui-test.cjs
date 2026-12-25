const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('fs'),
  path = require('path'),
  assert = require('assert');
(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_BIN,
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } }),
    errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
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
  assert.equal(await page.locator('[data-key]').count(), 99);
  assert(await page.locator('#sync').isDisabled());
  await page.locator('#brightness').fill('42');
  await page.reload();
  assert.equal(await page.locator('#brightness').inputValue(), '42');
  await page.locator('[data-page=keys]').click();
  await page.locator('[data-key="56"]').click();
  await page.locator('#mapping-type').selectOption({ label: '多媒体' });
  await page.locator('#mapping-value').selectOption({ label: '静音' });
  await page.locator('[data-layer=fn]').click();
  await page.locator('[data-key="1"]').click();
  assert(await page.getByText('此按键在原软件中不可设置 Fn 层功能。').isVisible());
  await page.locator('[data-page=macro]').click();
  page.once('dialog', (d) => d.accept('测试宏'));
  await page.locator('#add-macro').click();
  await page.locator('#record-macro').click();
  await page.keyboard.press('a');
  await page.keyboard.press('Escape');
  assert((await page.locator('.event-row').count()) >= 2);
  await page.locator('[data-page=profiles]').click();
  await page.locator('#duplicate-profile').click();
  assert.equal(await page.locator('[data-profile]').count(), 2);
  await page.evaluate(() => {
    window.__exports = [];
    URL.createObjectURL = (blob) => {
      window.__exports.push(blob);
      return 'blob:test';
    };
    HTMLAnchorElement.prototype.click = function () {};
  });
  await page.locator('#export-profile').click();
  const exported = await page.evaluate(async () => JSON.parse(await window.__exports[0].text()));
  assert.equal(exported.format, 'keystudio-profile');
  await page.locator('#import-file').setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      '{"format":"keystudio-profile","version":1,"profile":{"name":"bad","light":{},"mapping":{},"macros":[]}}',
    ),
  });
  assert.equal(await page.locator('[data-profile]').count(), 2);
  await page.locator('#import-file').setInputFiles({
    name: 'good.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(exported)),
  });
  assert.equal(await page.locator('[data-profile]').count(), 3);
  await page.reload();
  await page.locator('[data-page=profiles]').click();
  assert.equal(await page.locator('[data-profile]').count(), 3);
  await page.locator('[data-page=settings]').click();
  assert(await page.getByText('Fn 层和逐键灯光尚不可直接同步。', { exact: false }).isVisible());
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.locator('[data-page=light]').click();
  assert.equal(await page.locator('.key').count(), 99);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1024);
  if (!process.env.UI_SKIP_SCREENSHOTS)
    await page.screenshot({ path: 'tools/ui-preview-1024.png', fullPage: true });
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log(
    'PASS: 99-key layout, local persistence, lighting, mapping/Fn restriction, macro record, profiles, export/import validation, browser sync disabled, settings, 1024px; page errors:',
    errors.length,
  );
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
