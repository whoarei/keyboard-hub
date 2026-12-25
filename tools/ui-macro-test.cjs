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
  const page = await browser.newPage({ viewport: { width: 1024, height: 700 } }),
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
  await page.locator('[data-page=macro]').click();
  page.once('dialog', (d) => d.accept('宏测试'));
  await page.locator('#add-macro').click();
  await page.locator('#repeat-mode').selectOption('count');
  await page.locator('#repeat-count').fill('12');
  await page.locator('#repeat-count').dispatchEvent('change');
  await page.locator('#mouse-event-button').selectOption({ label: '右键' });
  await page.locator('#mouse-event-down').click();
  assert.equal(await page.locator('#mouse-event-button').inputValue(), '右键');
  await page.locator('#mouse-event-up').click();
  assert.equal(await page.locator('.event-row').count(), 2);
  await page.reload();
  await page.locator('[data-page=macro]').click();
  assert.equal(await page.locator('#repeat-mode').inputValue(), 'count');
  assert.equal(await page.locator('#repeat-count').inputValue(), '12');
  assert((await page.locator('.event-row').allTextContents()).join(' ').includes('鼠标释放'));
  await page.locator('[data-page=keys]').click();
  await page.locator('#mapping-type').selectOption({ label: 'Windows 快捷方式' });
  for (const x of ['注销', '睡眠', '关机', '重启'])
    assert(await page.locator('#mapping-value option').getByText(x, { exact: true }).count());
  await page.locator('[data-page=profiles]').click();
  await page.evaluate(() => {
    window.__exports = [];
    URL.createObjectURL = (blob) => {
      window.__exports.push(blob);
      return 'blob:test';
    };
    HTMLAnchorElement.prototype.click = function () {};
  });
  await page.locator('#export-profile').click();
  let exported = await page.evaluate(async () => JSON.parse(await window.__exports[0].text()));
  assert.deepEqual(exported.profile.macros[0].repeat, { mode: 'count', count: 12 });
  assert.equal(exported.profile.macros[0].events[0].type, '鼠标按下');
  await page.locator('#import-file').setInputFiles({
    name: 'new.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(exported)),
  });
  assert.equal(await page.locator('[data-profile]').count(), 2);
  delete exported.profile.macros[0].repeat;
  exported.profile.macros[0].events = [];
  await page.locator('#import-file').setInputFiles({
    name: 'old.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(exported)),
  });
  assert.equal(await page.locator('[data-profile]').count(), 3);
  await page.locator('[data-page=macro]').click();
  assert.equal(await page.locator('#repeat-mode').inputValue(), 'once');
  assert.equal(await page.locator('#repeat-count').inputValue(), '1');
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log(
    'PASS: mouse press/release, repeat mode/count, persistence, shortcuts, new and legacy import/export; no page errors',
  );
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
