const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const chrome = process.env.CHROME_BIN;
const root = path.resolve(__dirname, '..', 'src');
(async () => {
  const browser = await chromium.launch({headless: true, ...(chrome ? { executablePath: chrome } : {}), args: ['--no-sandbox']});
  async function open(mode) {
    const page = await browser.newPage({viewport: {width: 1440, height: 920}});
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.addInitScript(mode => {
      if (mode === 'browser') return;
      window.__TAURI__ = {
        core: { invoke: async () => ({connected: false}) },
        app: { getVersion: async () => { if (mode === 'error') throw new Error('version unavailable'); return '0.1.1'; } },
      };
    }, mode);
    await page.route('http://keystudio.test/**', async route => {
      const url = new URL(route.request().url());
      const target = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
      if (!target.startsWith(root + path.sep)) return route.fulfill({status: 403});
      const types = {'.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json', '.css': 'text/css'};
      try { await route.fulfill({status: 200, contentType: types[path.extname(target)], body: fs.readFileSync(target)}); }
      catch { await route.fulfill({status: 404}); }
    });
    await page.goto('http://keystudio.test/', {waitUntil: 'networkidle'});
    return {page, errors};
  }
  try {
    for (const [mode, expected] of [['desktop', 'v0.1.1'], ['error', '版本未知'], ['browser', '浏览器预览']]) {
      const {page, errors} = await open(mode);
      await page.locator('#window-version').getByText(expected, {exact:true}).waitFor();
      assert.strictEqual(await page.locator('#window-version').getAttribute('aria-label'), `应用版本：${expected}`);
      await page.locator('[data-page=settings]').click();
      await page.locator('#app-version').getByText(expected, {exact:true}).waitFor();
      await page.locator('[data-page=light]').click();
      await page.locator('[data-page=settings]').click();
      await page.locator('#app-version').getByText(expected, {exact:true}).waitFor();
      assert.deepStrictEqual(errors, []);
      await page.close();
    }
    console.log('PASS: Tauri version, failure/preview labels, settings rerender and accessibility label');
  } finally {await browser.close();}
})().catch(error => {console.error(error); process.exitCode = 1;});
