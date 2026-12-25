const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('fs');
const path = require('path');
(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_BIN,
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.route('http://keystudio.test/**', async (route) => {
    let u = new URL(route.request().url());
    let file = path.resolve('src', '.' + (u.pathname === '/' ? '/index.html' : u.pathname));
    let ext = path.extname(file);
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
      await route.fulfill({ status: 404, body: 'missing' });
    }
  });
  await page.goto('http://keystudio.test/', { waitUntil: 'networkidle' });
  if (!process.env.UI_SKIP_SCREENSHOTS)
    await page.screenshot({ path: 'tools/ui-preview.png', fullPage: true });
  require('node:assert/strict').deepEqual(errors, []);
  console.log('PASS: startup without browser errors');
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
