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
  await page.addInitScript(() => {
    window.calls = [];
    window.windowCalls = [];
    window.pending = null;
    window.fail = false;
    window.connected = true;
    window.holdStatus = false;
    window.releaseStatus = null;
    window.__TAURI__ = {
      window: {
        getCurrentWindow: () => ({
          isMaximized: async () => false,
          close: async () => window.windowCalls.push('close'),
          minimize: async () => {},
          toggleMaximize: async () => {},
        }),
      },
      core: {
        invoke: async (cmd, args) => {
          window.calls.push({ cmd, args });
          if (cmd === 'get_device_status') {
            if (window.holdStatus) return new Promise((resolve) => (window.releaseStatus = resolve));
            return { connection_id: 1, connected: window.connected, vendor_id: '05AC', product_id: '024F' };
          }
          if (cmd === 'sync_macros') {
            if (window.fail) throw Error('模拟宏表失败');
            return new Promise((resolve) => {
              window.pending = resolve;
            });
          }
          if (cmd === 'apply_lighting' || cmd === 'replace_top_keymap') throw Error('unexpected other write');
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
  const macro = {
    id: 'm1',
    name: '测试宏',
    events: [
      { type: '按下', value: 'KeyA' },
      { type: '延时', value: 10 },
      { type: '释放', value: 'KeyA' },
    ],
    repeat: { mode: 'once', count: 1 },
  };
  const profile = {
    id: 'p',
    name: '测试方案',
    light: {
      effect: '静态恒亮',
      brightness: 50,
      speed: 50,
      color: '#ff0000',
      perKey: {},
      randomColor: false,
      direction: 'right',
    },
    mapping: {
      top: { 13: { type: '宏定义', value: 'm1' }, 12: { type: '键盘按键', value: '4' } },
      fn: { 56: { type: '宏定义', value: 'm1' } },
    },
    macros: [macro],
  };
  await page.goto('http://keystudio.test/', { waitUntil: 'networkidle' });
  await page.evaluate(
    (p) => localStorage.setItem('keystudio.gk600fs.v1', JSON.stringify({ profiles: [p], activeId: 'p' })),
    profile,
  );
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('[data-page=macro]').click();
  await page.evaluate(() => {
    window.holdStatus = true;
    window.releaseStatus = null;
  });
  await page.locator('#refresh').click();
  await page.waitForFunction(() => window.releaseStatus !== null);
  await page.locator('#macro-preview').click();
  assert(await page.locator('#macro-sync-confirm').isDisabled());
  assert((await page.locator('#macro-review-reason').innerText()).includes('正在检测设备'));
  await page.evaluate(() => {
    window.holdStatus = false;
    window.releaseStatus({ connection_id: 1, connected: true, vendor_id: '05AC', product_id: '024F' });
  });
  await page.waitForFunction(() => !document.querySelector('#macro-sync-confirm').disabled);
  assert.equal(await page.locator('#macro-review-reason').innerText(), '');
  const review = page.locator('#macro-preview-dialog');
  const reviewText = await review.innerText();
  assert(reviewText.includes('整个宏表和整个基础层'));
  assert(reviewText.includes('无法从设备读回或备份'));
  assert(reviewText.includes('Fn 层已有宏绑定'));
  assert(reviewText.includes('两步写入'));
  assert(reviewText.includes('仅草稿，不写入'));
  assert(await page.locator('#macro-sync-confirm').isEnabled());
  await page.locator('#macro-preview-close').click();
  assert.equal((await page.evaluate(() => window.calls)).filter((c) => c.cmd === 'sync_macros').length, 0);
  await page.locator('#macro-preview').click();
  await page.locator('#macro-sync-confirm').click();
  await page.waitForFunction(() => window.pending !== null);
  let calls = (await page.evaluate(() => window.calls)).filter((c) => c.cmd === 'sync_macros');
  assert.deepStrictEqual(calls[0].args, {
    connectionId: 1,
    request: {
      clearMacroTable: false,
      macros: [{ id: 'm1', events: macro.events, repeat: { mode: 'once', count: 1 } }],
      bindings: [{ keyIndex: 13, macroId: 'm1' }],
      mappings: [{ keyIndex: 12, usage: 4 }],
    },
  });
  assert(await page.locator('#macro-preview').isDisabled());
  assert(await page.locator('#refresh').isDisabled());
  await page.locator('#window-close').click();
  assert.equal(await page.locator('#toast').innerText(), '正在同步，请稍候');
  assert.deepStrictEqual(await page.evaluate(() => window.windowCalls), []);
  await page.locator('[data-page=light]').click();
  assert(await page.locator('#sync').isDisabled());
  await page.locator('[data-page=keys]').click();
  assert(await page.locator('#keymap-sync').isDisabled());
  await page.locator('[data-page=macro]').click();
  await page.evaluate(() => window.pending({ applied: true, readback_verified: false }));
  await page
    .locator('#macro-result')
    .getByText(/宏表和基础层命令已获设备确认，尚未读回或验证实体按键执行/)
    .waitFor();
  await page.locator('#repeat-mode').selectOption('count');
  assert(
    (await page.locator('#macro-result').innerText()).includes(
      '先前宏写入已获设备确认，但设备或草稿状态已变化，请检查键盘',
    ),
  );
  await page.locator('#repeat-mode').selectOption('once');
  await page.locator('#macro-preview').click();
  await page.locator('#macro-sync-confirm').click();
  await page.waitForFunction(() => window.calls.filter((c) => c.cmd === 'sync_macros').length === 2);
  await page.locator('[data-page=keys]').click();
  await page.locator('[data-key="12"]').click();
  await page.locator('#reset-mapping').click();
  await page.evaluate(() => window.pending({ applied: true }));
  await page.locator('[data-page=macro]').click();
  await page.waitForTimeout(300);
  assert(
    (await page.locator('#macro-result').innerText()).includes(
      '先前宏写入已获设备确认，但设备或草稿状态已变化，请检查键盘',
    ),
  );
  await page.locator('#macro-preview').click();
  await page.locator('#macro-sync-confirm').click();
  await page.waitForFunction(() => window.calls.filter((c) => c.cmd === 'sync_macros').length === 3);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.pending({ applied: true });
  });
  await page.waitForTimeout(100);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page
    .locator('#macro-result')
    .getByText(/先前宏写入已获设备确认，但设备或草稿状态已变化，请检查键盘/)
    .waitFor();
  await page.locator('#macro-preview').click();
  await page.locator('#macro-sync-confirm').click();
  await page.waitForFunction(() => window.calls.filter((c) => c.cmd === 'sync_macros').length === 4);
  await page.evaluate(() => window.pending({ applied: true }));
  await page
    .locator('#macro-result')
    .getByText(/^宏表和基础层命令已获设备确认/)
    .waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page
    .locator('#macro-result')
    .getByText(/先前宏写入已获设备确认，但设备或草稿状态已变化，请检查键盘/)
    .waitFor();
  await page.locator('#macro-preview').click();
  await page.locator('#macro-sync-confirm').click();
  await page.waitForFunction(() => window.calls.filter((c) => c.cmd === 'sync_macros').length === 5);
  await page.evaluate(() => window.pending({ applied: true }));
  await page
    .locator('#macro-result')
    .getByText(/^宏表和基础层命令已获设备确认/)
    .waitFor();
  await page.evaluate(() => (window.connected = false));
  await page.locator('#refresh').click();
  await page
    .locator('#macro-result')
    .getByText(/先前宏写入已获设备确认，但设备或草稿状态已变化，请检查键盘/)
    .waitFor();
  await page.evaluate(() => (window.connected = true));
  await page.locator('#refresh').click();
  assert((await page.locator('#macro-result').innerText()).includes('先前宏写入已获设备确认'));
  await page.evaluate(() => (window.fail = true));
  await page.locator('#macro-preview').click();
  await page.locator('#macro-sync-confirm').click();
  await page
    .locator('#macro-result')
    .getByText(/宏同步失败：.*模拟宏表失败.*可能已部分更新/)
    .waitFor();
  await page.locator('#repeat-mode').selectOption('count');
  assert((await page.locator('#macro-result').innerText()).includes('宏同步失败'));
  assert.equal(
    (await page.evaluate(() => window.calls)).filter(
      (c) => c.cmd === 'apply_lighting' || c.cmd === 'replace_top_keymap',
    ).length,
    0,
  );
  assert.equal(errors.length, 0, errors.join('\n'));
  await browser.close();
  console.log(
    'PASS: dynamic confirmation after device detection, explicit review, Top-only request, mutual exclusion, close guard, persistent acknowledgement and failure state',
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
