const { version } = require('../package.json');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const chrome = process.env.CHROME_BIN;
const root = path.resolve(__dirname, '..', 'src');
(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(chrome ? { executablePath: chrome } : {}),
    args: ['--no-sandbox'],
  });
  async function open(mode) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.addInitScript(
      ({ mode, version }) => {
        if (mode === 'browser') return;
        window.__TAURI__ = {
          core: { invoke: async () => ({ connected: false }) },
          app: {
            getVersion: async () => {
              if (mode === 'error') throw new Error('version unavailable');
              return mode === 'malformed' ? 'dev' : version;
            },
          },
        };
      },
      { mode, version },
    );
    await page.route('http://keystudio.test/**', async (route) => {
      const url = new URL(route.request().url());
      const target = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
      if (!target.startsWith(root + path.sep)) return route.fulfill({ status: 403 });
      const types = {
        '.html': 'text/html',
        '.js': 'application/javascript',
        '.json': 'application/json',
        '.css': 'text/css',
      };
      try {
        await route.fulfill({
          status: 200,
          contentType: types[path.extname(target)],
          body: fs.readFileSync(target),
        });
      } catch {
        await route.fulfill({ status: 404 });
      }
    });
    await page.goto('http://keystudio.test/', { waitUntil: 'networkidle' });
    return { page, errors };
  }
  try {
    for (const [mode, expected] of [
      ['desktop', 'v' + version],
      ['error', '版本未知'],
      ['malformed', '版本未知'],
      ['browser', '浏览器预览'],
    ]) {
      const { page, errors } = await open(mode);
      assert.strictEqual(await page.title(), 'Keyboard Hub · GK600FS');
      assert.strictEqual(await page.locator('.window-title').innerText(), 'KEYBOARD HUB');
      assert.strictEqual(await page.locator('.brand strong').innerText(), 'KEYBOARD HUB');
      await page.locator('#window-version').getByText(expected, { exact: true }).waitFor();
      assert.strictEqual(
        await page.locator('#window-version').getAttribute('aria-label'),
        `应用版本：${expected}`,
      );
      await page.locator('[data-page=settings]').click();
      await page.locator('#app-version').getByText(expected, { exact: true }).waitFor();
      await page.locator('[data-page=light]').click();
      await page.locator('[data-page=settings]').click();
      await page.locator('#app-version').getByText(expected, { exact: true }).waitFor();
      await page.setViewportSize({ width: 1024, height: 700 });
      const brandFits = await page.locator('.brand').evaluate((brand) => {
        const text = brand.querySelector('strong').getBoundingClientRect();
        const bounds = brand.getBoundingClientRect();
        return text.right <= bounds.right && text.height < 20;
      });
      assert(brandFits, 'brand name should fit on one line at minimum window width');
      assert.deepStrictEqual(errors, []);
      await page.close();
    }
    console.log('PASS: Tauri version, failure/preview labels, settings rerender and accessibility label');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
