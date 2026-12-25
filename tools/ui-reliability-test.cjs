// No live Tauri bridge, hardware, user profiles or network requests.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const src = path.resolve(__dirname, '../src');
const origin = 'http://keyboard-review.test';
const key = 'keystudio.gk600fs.v1';
const mime = {
  '.js': 'application/javascript',
  '.html': 'text/html',
  '.json': 'application/json',
  '.css': 'text/css',
};

function mockDesktop() {
  window.review = { connected: true, closeCalls: 0, writes: [] };
  const nativeInterval = window.setInterval.bind(window);
  window.setInterval = (fn, ms, ...args) => {
    // Let each test drive the same status callback as the regular 5 s timer.
    if (ms !== 5000) return nativeInterval(fn, ms, ...args);
    window.review.poll = () => fn(...args);
    return 0;
  };
  window.__TAURI__ = {
    app: { getVersion: async () => '0.1.1' },
    window: {
      getCurrentWindow: () => ({
        isMaximized: async () => false,
        close: async () => {
          window.review.closeCalls++;
        },
      }),
    },
    core: {
      invoke: async (cmd, args) => {
        if (cmd === 'get_device_status') {
          return window.review.connected
            ? {
                connected: true,
                connection_id: window.review.id ?? 9,
                vendor_id: '05AC',
                product_id: '024F',
                manufacturer: 'SOAI',
                product: 'Gaming Keyboard',
                version: '0117',
              }
            : { connected: false };
        }
        if (!['apply_lighting', 'replace_top_keymap', 'sync_macros'].includes(cmd)) {
          throw Error('Unexpected command ' + cmd);
        }
        window.review.writes.push({ cmd, args });
        if (window.review.reject) {
          window.review.id = 10;
          throw window.review.reject;
        }
        return new Promise((resolve) => {
          window.review.finish = () => resolve({ applied: true, readback_verified: false });
        });
      },
    },
  };
}

async function scenario(browser, label, run) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 920 } });
  const errors = [];
  try {
    await context.addInitScript(mockDesktop);
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const file = path.resolve(src, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
      const type = mime[path.extname(file)];
      if (!file.startsWith(src + path.sep) || !type || !fs.existsSync(file)) return route.abort();
      await route.fulfill({ contentType: type + '; charset=UTF-8', body: fs.readFileSync(file) });
    });
    async function open() {
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(origin + '/');
      await page.locator('#sync:enabled').waitFor();
      return page;
    }
    await run(await open(), open);
    assert.deepEqual(errors, [], label + ' page errors');
    console.log('PASS', label);
  } finally {
    await context.close();
  }
}

async function readDraft(page) {
  return page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
}

async function review(page, action) {
  if (action === 'macro') {
    await page.click('[data-page=macro]');
    await page.click('#macro-preview');
    return '#macro-sync-confirm';
  }
  await page.click('[data-page=keys]');
  await page.click('#keymap-sync');
  return '#keymap-review-confirm';
}

async function runChecks(browser) {
  for (const action of ['lighting', 'keymap', 'macro']) {
    await scenario(browser, 'close-during-' + action, async (page) => {
      const confirm = action === 'lighting' ? '#sync' : await review(page, action);
      await page.click(confirm);
      await page.waitForFunction(() => window.review.writes.length === 1);
      await page.click('#window-close');
      assert.equal(await page.evaluate(() => window.review.closeCalls), 0);
      assert.equal(await page.evaluate(() => window.review.writes[0].args.connectionId), 9);
      await page.evaluate(() => window.review.finish());
      await page.locator('#refresh:enabled').waitFor();
      await page.click('#window-close');
      assert.equal(await page.evaluate(() => window.review.closeCalls), 1);
    });
  }
  await scenario(browser, 'empty-table-preview', async (page) => {
    await page.evaluate(async () => {
      window.review.connected = false;
      await window.review.poll();
    });
    const confirm = await review(page, 'macro');
    assert.equal(await page.evaluate(() => window.review.writes.length), 0);
    assert(await page.isDisabled(confirm));
    assert.doesNotMatch(await page.innerText('#macro-preview-dialog'), /已获本次设备确认/);
  });
  for (const action of ['macro', 'keymap']) {
    await scenario(browser, 'stale device review ' + action, async (page) => {
      const confirm = await review(page, action);
      const poll = (connected, id) =>
        page.evaluate(
          async ([connected, id]) => {
            Object.assign(window.review, { connected, id });
            await window.review.poll();
          },
          [connected, id],
        );
      await poll(false, 9);
      await poll(true, 9);
      assert(!(await page.isVisible(confirm)) || (await page.isDisabled(confirm)));
      await page.evaluate((selector) => document.querySelector(selector)?.click(), confirm);
      assert.equal(await page.evaluate(() => window.review.writes.length), 0);
      await page.evaluate(() => document.querySelector('dialog[open]')?.close());
      await review(page, action);
      assert(await page.isEnabled(confirm));
      await poll(true, 10);
      assert(!(await page.isVisible(confirm)) || (await page.isDisabled(confirm)));
      assert.equal(await page.evaluate(() => window.review.writes.length), 0);
    });
  }
  await scenario(browser, 'missing connection id fails closed', async (page) => {
    await page.evaluate(async () => {
      window.review.id = 0;
      await window.review.poll();
    });
    assert(await page.isDisabled('#sync'));
    await page.click('[data-page=keys]');
    assert(await page.isDisabled('#keymap-sync'));
    assert(await page.isDisabled(await review(page, 'macro')));
    assert.equal(await page.evaluate(() => window.review.writes.length), 0);
  });
  await scenario(browser, 'preflight rejection and partial write have distinct messages', async (page) => {
    for (const error of [
      { stage: 'not_sent', message: '键盘连接已变化' },
      { stage: 'macro_table', message: '宏表写入未完成，基础层尚未开始写入' },
      { stage: 'top_after_macro', message: '宏表已获设备确认，但基础层写入未完成' },
    ]) {
      await page.evaluate((e) => {
        window.review.reject = e;
      }, error);
      await page.click(await review(page, 'macro'));
      await page.locator('#refresh:enabled').waitFor();
      const result = await page.innerText('#macro-result');
      assert(result.includes(error.message));
      if (error.stage === 'not_sent') {
        assert(result.includes('未发送'));
        assert.doesNotMatch(result, /可能已部分更新/);
      } else assert(!result.includes('未发送'));
    }
  });
  await scenario(browser, 'device scan after failed write keeps the failure visible', async (page) => {
    await page.evaluate(() => {
      window.review.reject = { stage: 'unknown', message: '校验失败' };
    });
    await page.click('#sync');
    await page.locator('#refresh:enabled').waitFor();
    assert.match(await page.innerText('#lighting-result'), /校验失败/);
  });
  await scenario(browser, 'shared draft', async (a, open) => {
    await a.fill('#brightness', '68');
    const b = await open();
    await a.click('[data-page=profiles]');
    a.once('dialog', (d) => d.accept('窗口 A 新方案'));
    await a.click('#new-profile');
    await b.fill('#brightness', '45');
    const after = await readDraft(a);
    assert.equal(after.profiles.length, 2);
    assert.equal(after.profiles[1].name, '窗口 A 新方案');
    assert.equal(after.profiles[0].light.brightness, 68);
    assert(await b.isVisible('#draft-notice'));
    assert(await b.isDisabled('#sync'));
    await a.reload();
    await a.click('[data-page=profiles]');
    assert.equal(await a.locator('[data-profile]').count(), 2);
  });
  await scenario(browser, 'failed save blocks all writes until retry', async (page) => {
    await page.fill('#brightness', '52');
    await page.evaluate(() => {
      window.saveOriginal = Storage.prototype.setItem;
      Storage.prototype.setItem = () => {
        throw new DOMException('quota', 'QuotaExceededError');
      };
    });
    await page.click('[data-page=keys]');
    await page.click('[data-key="13"]');
    await page.selectOption('#mapping-type', { label: '键盘按键' });
    await page.selectOption('#mapping-value', '4');
    assert(await page.isVisible('#draft-notice'));
    assert.deepEqual((await readDraft(page)).profiles[0].mapping.top, {});
    assert(await page.isDisabled('#keymap-sync'));
    const confirm = await review(page, 'macro');
    assert(await page.isDisabled(confirm));
    await page.click('#macro-preview-close');
    await page.click('[data-page=light]');
    assert(await page.isDisabled('#sync'));
    assert.equal(await page.evaluate(() => window.review.writes.length), 0);
    await page.evaluate(() => {
      Storage.prototype.setItem = window.saveOriginal;
    });
    await page.click('#retry-save');
    assert(await page.isHidden('#draft-notice'));
    assert(await page.isEnabled('#sync'));
    assert.equal((await readDraft(page)).profiles[0].mapping.top[13].value, '4');
  });
  await scenario(browser, 'one invalid profile does not hide valid profiles', async (page) => {
    await page.fill('#brightness', '35');
    const draft = await readDraft(page);
    draft.profiles.push({ id: 'bad', name: '损坏', macros: {} });
    draft.activeId = 'bad';
    await page.evaluate(({ key, draft }) => localStorage.setItem(key, JSON.stringify(draft)), { key, draft });
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await page.locator('[data-page]').count(), 5);
    assert.equal(await page.inputValue('#brightness'), '35');
    assert(await page.isVisible('#draft-notice'));
    await page.click('[data-page=profiles]');
    assert.equal(await page.locator('[data-profile]').count(), 1);
    await page.click('#duplicate-profile');
    assert(
      await page.evaluate(
        ({ key, draft }) =>
          Object.keys(localStorage).some(
            (k) => k !== key && localStorage.getItem(k) === JSON.stringify(draft),
          ),
        { key, draft },
      ),
    );
  });
  await scenario(browser, 'malformed JSON is preserved before proceeding', async (page) => {
    const broken = '{"profiles":[';
    await page.evaluate(({ key, broken }) => localStorage.setItem(key, broken), { key, broken });
    await page.reload({ waitUntil: 'networkidle' });
    assert(await page.isDisabled('#sync'));
    assert(await page.isVisible('#draft-notice'));
    await page.evaluate(() => {
      window.setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = () => {
        throw Error('quota');
      };
    });
    await page.click('#retry-save');
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), key), broken);
    assert(await page.isDisabled('#sync'));
    await page.evaluate(() => {
      Storage.prototype.setItem = window.setItem;
    });
    await page.click('#retry-save');
    await page.click('#retry-save');
    assert(await page.isEnabled('#sync'));
    assert(
      await page.evaluate(
        (broken) => Object.keys(localStorage).some((k) => localStorage.getItem(k) === broken),
        broken,
      ),
    );
    assert.equal((await readDraft(page)).profiles.length, 1);
  });
  await scenario(browser, 'recording uses event time and preserves controls', async (page) => {
    await page.click('[data-page=macro]');
    page.once('dialog', (d) => d.accept('时钟测试'));
    await page.click('#add-macro');
    await page.click('#record-macro');
    const same = await page.evaluate(() => {
      const control = document.querySelector('#record-macro');
      const t = performance.now() + 1;
      for (const [kind, delta] of [
        ['keydown', 0],
        ['keyup', 137],
        ['keydown', 190],
        ['keyup', 203],
      ]) {
        const e = new KeyboardEvent(kind, { key: 'a', code: 'KeyA', cancelable: true });
        Object.defineProperty(e, 'timeStamp', { value: t + delta });
        window.dispatchEvent(e);
      }
      return control === document.querySelector('#record-macro');
    });
    assert(same);
    await page.click('#record-macro');
    const events = (await readDraft(page)).profiles[0].macros[0].events;
    assert.deepEqual(
      events.filter((e) => e.type === '延时').map((e) => e.value),
      [137, 53, 13],
    );
  });
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_BIN });
  try {
    await runChecks(browser);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
