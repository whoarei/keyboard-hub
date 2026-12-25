'use strict';
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { scenario, readDraft, review, key } = require('./ui-fixture.cjs');
async function answer(p, selector, text) {
  p.once('dialog', (d) => (text === null ? d.dismiss() : d.accept(text)));
  await p.click(selector);
}
const active = async (p) => {
  const draft = await readDraft(p);
  return draft.profiles.find((x) => x.id === draft.activeId);
};
const gotoPage = (p, page) => p.click('[data-page=' + page + ']');
async function run(browser) {
  for (const [kind, ms] of [
    ['light', 5000],
    ['keys', 9000],
    ['macro', 16000],
  ]) {
    await scenario(browser, kind + ' stays protected across the warning deadline', async (p) => {
      const selector = kind === 'light' ? '#sync' : await review(p, kind);
      const t = new Date('2025-01-01T00:00:00Z');
      await p.clock.install({ time: t });
      await p.clock.pauseAt(new Date(+t + 1000));
      await p.locator(selector).evaluate((button) => button.click());
      await p.clock.fastForward(ms - 1);
      assert(await p.isHidden('#pending-write'));
      await p.clock.fastForward(1);
      assert(await p.isVisible('#pending-write'));
      assert(await p.isDisabled('#refresh'));
      const result = await p.evaluate(async () => {
        const { sendWrite } = await import('/services/device.js');
        document.querySelector('#window-close').click();
        try {
          await sendWrite('apply_lighting', {}, 9);
          return null;
        } catch (e) {
          return e.stage;
        }
      });
      assert.equal(result, 'not_sent');
      assert.deepEqual(
        await p.evaluate(() => [window.review.closeCalls, window.review.writes.length]),
        [0, 1],
      );
      await p.evaluate(() => window.review.finish());
      await p.clock.resume();
      await p.locator('#refresh:enabled').waitFor();
      assert(await p.isHidden('#pending-write'));
      await p.click('#window-close');
      assert.equal(await p.evaluate(() => window.review.closeCalls), 1);
    });
  }

  await scenario(
    browser,
    'a failed poll invalidates an open review and allows a new review after recovery',
    async (p) => {
      await review(p, 'macro');
      await p.evaluate(async () => {
        const invoke = window.__TAURI__.core.invoke;
        window.__TAURI__.core.invoke = async () => {
          throw Error('scan failed');
        };
        await window.review.poll();
        window.__TAURI__.core.invoke = invoke;
      });
      assert(await p.isHidden('#macro-preview-dialog'));
      assert.equal(await p.innerText('#top-status'), '未检测到设备');
      await p.evaluate(() => window.review.poll());
      const button = await review(p, 'macro');
      assert(await p.isEnabled(button));
      assert.equal(await p.evaluate(() => window.review.writes.length), 0);
    },
  );

  await scenario(
    browser,
    'storage read failure disables writes without overwriting the saved draft',
    async (p) => {
      await p.fill('#brightness', '61');
      await p.evaluate(() => {
        window.oldGet = Storage.prototype.getItem;
        Storage.prototype.getItem = () => {
          throw Error('read failed');
        };
      });
      await p.fill('#brightness', '32');
      assert(await p.isVisible('#draft-notice'));
      assert(await p.isDisabled('#sync'));
      await p.evaluate(() => {
        Storage.prototype.getItem = window.oldGet;
      });
      assert.equal((await active(p)).light.brightness, 61);
    },
  );
  await scenario(browser, 'missing keyboard layout fails visibly without an enabled write', async (p) => {
    await p.route('**/keyboard-layout.json', (route) => route.fulfill({ status: 404 }));
    await p.reload();
    await p
      .locator('#content')
      .getByText(/启动失败/)
      .waitFor();
    assert(await p.isDisabled('#sync'));
    assert.equal(await p.evaluate(() => window.review.writes.length), 0);
  });
  await scenario(
    browser,
    'unsaved edits stay local until user accepts reloading a conflicting draft',
    async (a, open) => {
      await a.fill('#brightness', '47');
      const b = await open();
      await a.fill('#brightness', '53');
      await b.locator('#draft-notice').waitFor();
      await b.fill('#brightness', '21');
      await answer(b, '#retry-save', null);
      assert.equal(await b.inputValue('#brightness'), '21');
      assert(await b.isDisabled('#sync'));
      await answer(b, '#retry-save', '');
      await b.locator('#sync:enabled').waitFor();
      assert.equal(await b.inputValue('#brightness'), '53');
      assert.equal((await active(a)).light.brightness, 53);
    },
  );

  await scenario(
    browser,
    'macro preview validates mouse pairs, unsupported keys, sorted mappings and modes',
    async (p) => {
      const result = await p.evaluate(async () => {
        const { macroPreviewDraft, macroSyncRequest } = await import('/domain/macros.js');
        const { newProfile } = await import('/stores/profiles.js');
        const layout = await (await fetch('/keyboard-layout.json')).json();
        const profile = newProfile();
        const m = { id: 'm', name: '组合', repeat: { mode: 'toggle', count: 1 }, events: [] };
        profile.macros.push(m);
        profile.mapping.top = {
          13: { type: '宏定义', value: 'm' },
          12: { type: '键盘按键', value: '4' },
          2: { type: '键盘按键', value: '5' },
        };
        profile.mapping.top[8] = { type: '宏定义', value: 'm' };
        const check = () => macroPreviewDraft(profile, layout);
        const pair = (kind, key) => [
          { type: kind + '按下', value: key },
          { type: kind + '释放', value: key },
        ];
        m.events = [
          ...pair('鼠标', '右键'),
          ...pair('鼠标', '中键'),
          ...pair('', 'F12'),
          ...pair('', 'F24'),
          ...pair('', 'Digit3'),
        ];
        const draft = check();
        const req = macroSyncRequest(profile, draft);
        const invalid = [];
        for (const list of [
          pair('鼠标', '侧键'),
          pair('', 'F25'),
          pair('', 'F+1'),
          [pair('鼠标', '左键')[0]],
          [{ type: '延时', value: -1 }],
          [{ type: '异常' }],
        ]) {
          m.events = list;
          invalid.push(check().errors.length);
        }
        m.events = pair('', 'F13');
        m.repeat.count = 0;
        invalid.push(check().errors.length);
        m.repeat.count = 1;
        profile.mapping.top[2] = { type: '多媒体', value: '静音' };
        invalid.push(check().errors.length);
        return { errors: draft.errors, req, invalid };
      });
      assert.deepEqual(result.errors, []);
      assert.equal(result.req.macros[0].events.length, 10);
      assert.deepEqual(
        result.req.bindings.map((b) => b.keyIndex),
        [8, 13],
      );
      assert.deepEqual(result.req.mappings, [
        { keyIndex: 2, usage: 5 },
        { keyIndex: 12, usage: 4 },
      ]);
      assert(result.invalid.every((n) => n > 0));
    },
  );
}
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_BIN });
  try {
    await run(browser);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
