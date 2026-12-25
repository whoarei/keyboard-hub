// Browser-level contract tests. Native drag/double-click and OS window geometry
// still require a Tauri/Windows smoke test; browser mocks cannot verify them.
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
  try {
    async function createPage(mockDesktop) {
      const page = await browser.newPage({ viewport: { width: 1024, height: 700 } });
      const errors = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      if (mockDesktop) {
        await page.addInitScript(() => {
          window.__windowCalls = [];
          window.__maximized = false;
          window.__windowFailure = false;
          const windowApi = {
            minimize: async () => window.__windowCalls.push('minimize'),
            toggleMaximize: async () => {
              if (window.__windowFailure) throw new Error('injected failure');
              window.__maximized = !window.__maximized;
              window.__windowCalls.push('toggleMaximize');
            },
            close: async () => window.__windowCalls.push('close'),
            isMaximized: async () => window.__maximized,
          };
          window.__mockWindow = windowApi;
          window.__TAURI__ = {
            window: { getCurrentWindow: () => windowApi },
            core: { invoke: async () => ({ connected: false }) },
          };
        });
      }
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

    const { page, errors } = await createPage(true);
    assert.strictEqual(await page.locator('.window-drag').getAttribute('data-tauri-drag-region'), 'deep');
    assert.strictEqual(await page.locator('#window-maximize').getAttribute('aria-label'), '最大化');
    await page.locator('#window-maximize').click();
    assert.strictEqual(await page.locator('#window-maximize').getAttribute('aria-label'), '还原');
    assert(
      await page
        .locator('#window-maximize')
        .evaluate((element) => element.classList.contains('is-maximized')),
    );
    await page.locator('#window-maximize').click();
    assert.strictEqual(await page.locator('#window-maximize').getAttribute('aria-label'), '最大化');
    await page.evaluate(() => {
      window.__maximized = true;
      window.dispatchEvent(new Event('resize'));
    });
    await page.waitForFunction(
      () => document.querySelector('#window-maximize').getAttribute('aria-label') === '还原',
    );
    await page.locator('#window-minimize').click();
    await page.locator('#window-close').click();
    assert.deepStrictEqual(await page.evaluate(() => window.__windowCalls), [
      'toggleMaximize',
      'toggleMaximize',
      'minimize',
      'close',
    ]);
    await page.evaluate(() => {
      window.__windowFailure = true;
    });
    await page.locator('#window-maximize').click();
    await page
      .locator('#toast')
      .getByText(/切换窗口大小失败/)
      .waitFor();

    for (const [method, control, text] of [
      ['minimize', '#window-minimize', '最小化失败'],
      ['close', '#window-close', '关闭窗口失败'],
      ['isMaximized', null, '读取窗口状态失败'],
    ]) {
      await page.evaluate((name) => {
        window.__mockWindow[name] = async () => {
          throw Error('injected failure');
        };
      }, method);
      if (control) await page.click(control);
      else await page.evaluate(() => window.dispatchEvent(new Event('resize')));
      await page.locator('#toast').getByText(new RegExp(text)).waitFor();
    }
    const before = await page.evaluate(() => ({
      bar: document.querySelector('.window-titlebar').getBoundingClientRect().top,
      side: document.querySelector('.sidebar').getBoundingClientRect().top,
      height: document.documentElement.scrollHeight,
    }));
    await page.evaluate(() => window.scrollTo(0, 350));
    const after = await page.evaluate(() => ({
      bar: document.querySelector('.window-titlebar').getBoundingClientRect().top,
      side: document.querySelector('.sidebar').getBoundingClientRect().top,
      scroll: window.scrollY,
    }));
    assert(before.height > 700 && after.scroll > 0, 'page must actually scroll');
    assert.strictEqual(before.bar, 0);
    assert.strictEqual(before.side, 36);
    assert.strictEqual(after.bar, 0);
    assert.strictEqual(after.side, 36);
    assert.deepStrictEqual(errors, []);
    await page.close();

    const preview = await createPage(false);
    for (const id of ['window-minimize', 'window-maximize', 'window-close'])
      assert(await preview.page.locator('#' + id).isDisabled());
    assert.deepStrictEqual(preview.errors, []);
    await preview.page.close();
    console.log(
      'PASS: window controls, maximized state, failure messaging, drag marker, sticky scroll, browser fallback',
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
