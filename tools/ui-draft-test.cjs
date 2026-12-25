'use strict';
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { key, scenario, readDraft, review } = require('./ui-fixture.cjs');

function profile() {
  return {
    id: 'draft',
    name: '测试方案',
    light: { effect: '静态恒亮', brightness: 60, speed: 45, color: '#abcdef', perKey: {} },
    mapping: { top: {}, fn: {} },
    macros: [],
  };
}
const sample = {
  id: 'm',
  name: '测试宏',
  events: [
    { type: '按下', value: 'KeyA' },
    { type: '释放', value: 'KeyA' },
  ],
};
async function seed(page, items) {
  const raw = JSON.stringify({ profiles: items, activeId: items[0].id });
  await page.evaluate(
    ([key, raw]) => {
      localStorage.clear();
      localStorage.setItem(key, raw);
    },
    [key, raw],
  );
  await page.reload();
  await page.locator('#profile-select').waitFor();
  return raw;
}
async function loadFile(page, p) {
  await page.click('[data-page=profiles]');
  await page.locator('#import-file').setInputFiles({
    name: 'p.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ format: 'keystudio-profile', version: 1, profile: p })),
  });
  await page.locator('[data-profile]').nth(1).waitFor();
}
async function runChecks(browser) {
  await scenario(browser, 'broken required fields never authorize an empty table', async (page) => {
    for (const field of ['macros', 'top', 'mapping', 'fn']) {
      for (const value of [null, false, 0, '', undefined]) {
        const p = profile();
        const owner = ['top', 'fn'].includes(field) ? p.mapping : p;
        owner[field] = value;
        const raw = await seed(page, [p]);
        assert(await page.isVisible('#draft-notice'), field + ' ' + value);
        assert(await page.isDisabled('#sync'));
        assert(await page.isDisabled(await review(page, 'macro')));
        await page.click('#macro-preview-close');
        await page.click('[data-page=keys]');
        assert(await page.isDisabled('#keymap-sync'));
        assert.equal(await page.evaluate(() => window.review.writes.length), 0);
        await page.click('[data-page=light]');
        await page.fill('#brightness', '39');
        assert(
          await page.evaluate(
            ([key, raw]) =>
              Object.keys(localStorage).some(
                (k) => k.startsWith(key + '.recovery.') && localStorage.getItem(k) === raw,
              ),
            [key, raw],
          ),
        );
        assert(await page.isDisabled('#sync'));
      }
    }
    await page.reload();
    await page.locator('#draft-notice').waitFor();
    await page.click('#retry-save');
    await page.locator('#sync:enabled').waitFor();
    await page.reload();
    await page.locator('#sync:enabled').waitFor();
    assert(await page.isHidden('#draft-notice'));
  });
  await scenario(browser, 'valid empty tables and optional v1 fields stay compatible', async (page) => {
    await seed(page, [profile()]);
    assert(await page.isHidden('#draft-notice'));
    assert(await page.isEnabled(await review(page, 'macro')));
    const p = profile();
    p.macros = [sample];
    p.mapping.top[13] = { type: '宏定义', value: 'm' };
    await seed(page, [p]);
    assert(await page.isHidden('#draft-notice'));
    assert(await page.isEnabled(await review(page, 'macro')));
  });
  await scenario(
    browser,
    'all keyboard labels are distinct and both reviews identify source and target',
    async (page) => {
      const p = profile();
      p.mapping.top = { 20: { type: '键盘按键', value: '40' }, 86: { type: '键盘按键', value: '88' } };
      await seed(page, [p]);
      await page.click('[data-page=keys]');
      const labels = await page.evaluate(async () => {
        const { keyDescription } = await import('/domain/keymap.js');
        return (await (await fetch('/keyboard-layout.json')).json()).map(keyDescription);
      });
      assert.equal(new Set(labels).size, 99);
      await page.click('#keymap-sync');
      const list = await page.innerText('#keymap-review .keymap-review-list');
      assert.match(list, /主键区 1 → 主键区 ENTER/);
      assert.match(list, /小键盘 1 → 小键盘 ENTER/);
      assert.match(list, /0x28/);
      assert.match(list, /0x58/);
      await page.click('#keymap-review-cancel');
      await review(page, 'macro');
      const text = await page.innerText('#macro-preview-dialog');
      assert.match(text, /主键区 1 → 主键区 ENTER/);
      assert.match(text, /小键盘 1 → 小键盘 ENTER/);
    },
  );
  await scenario(browser, 'locked Fn mappings can be removed without losing the macro', async (page) => {
    const p = profile();
    p.macros = [sample];
    p.mapping.top[13] = { type: '宏定义', value: 'm' };
    p.mapping.fn[1] = { type: '宏定义', value: 'm' };
    await loadFile(page, p);
    assert(await page.isDisabled(await review(page, 'macro')));
    await page.click('#macro-preview-close');
    await page.click('[data-page=keys]');
    await page.click('[data-layer=fn]');
    await page.click('[data-key="1"]');
    assert(await page.isHidden('#mapping-type'));
    await page.click('#reset-mapping');
    assert(await page.isHidden('#reset-mapping'));
    const imported = (await readDraft(page)).profiles.at(-1);
    assert.deepEqual(imported.mapping.fn, {});
    assert.equal(imported.macros.length, 1);
    assert.equal(imported.mapping.top[13].value, 'm');
    assert(await page.isEnabled(await review(page, 'macro')));
  });
  await scenario(
    browser,
    'ordinary inert Fn drafts do not block macro writes, physical Fn remains locked',
    async (page) => {
      const p = profile();
      p.mapping.fn[96] = { type: '键盘按键', value: '4' };
      await seed(page, [p]);
      assert(await page.isEnabled(await review(page, 'macro')));
      await page.click('#macro-preview-close');
      await page.click('[data-page=keys]');
      await page.click('[data-key="96"]');
      assert(await page.isHidden('#mapping-type'));
      await page.click('[data-layer=fn]');
      assert(await page.isHidden('#mapping-type'));
      await page.click('#reset-mapping');
      assert.deepEqual((await readDraft(page)).profiles[0].mapping.fn, {});
    },
  );
  await scenario(
    browser,
    'normalized target is identical in the editor, both reviews and outgoing data',
    async (page) => {
      const p = profile();
      p.mapping.top[13] = { type: '键盘按键', value: '004' };
      await loadFile(page, p);
      assert.equal((await readDraft(page)).profiles.at(-1).mapping.top[13].value, '4');
      await page.click('[data-page=keys]');
      await page.click('[data-key="13"]');
      assert.equal(await page.inputValue('#mapping-value'), '4');
      await page.click('#keymap-sync');
      assert.match(await page.innerText('#keymap-review'), /F12 → A/);
      await page.click('#keymap-review-cancel');
      const confirm = await review(page, 'macro');
      assert(await page.isEnabled(confirm));
      assert.match(await page.innerText('#macro-preview-dialog'), /基础层 F12 → A/);
      await page.click(confirm);
      assert.deepEqual(await page.evaluate(() => window.review.writes[0].args.request.mappings), [
        { keyIndex: 13, usage: 4 },
      ]);
    },
  );
  await scenario(
    browser,
    'unreleased keys stay out of storage when playback settings change',
    async (page) => {
      const p = profile();
      p.macros = [sample];
      await seed(page, [p]);
      await page.click('[data-page=macro]');
      await page.click('#record-macro');
      await page.keyboard.down('b');
      await page.selectOption('#repeat-mode', 'count');
      assert.deepEqual((await readDraft(page)).profiles[0].macros[0].events, sample.events);
      await page.keyboard.up('b');
      await page.click('#record-macro');
      const m = (await readDraft(page)).profiles[0].macros[0];
      assert.equal(m.repeat.mode, 'count');
      assert.deepEqual(
        m.events.filter((e) => e.value === 'KeyB').map((e) => e.type),
        ['按下', '释放'],
      );
    },
  );

  await scenario(browser, 'a malformed imported key never replaces the active draft', async (page) => {
    const p = profile();
    p.mapping.top[13] = { type: '键盘按键', value: '4x' };
    await page.click('[data-page=profiles]');
    await page.locator('#import-file').setInputFiles({
      name: 'bad.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ format: 'keystudio-profile', version: 1, profile: p })),
    });
    await page
      .locator('#toast')
      .getByText(/导入失败.*目标按键/)
      .waitFor();
    assert.equal(await page.locator('[data-profile]').count(), 1);
    assert.equal(await page.evaluate(() => window.review.writes.length), 0);
  });
  await scenario(
    browser,
    'zero timestamp interval stays explicit, even after changing playback options',
    async (page) => {
      const p = profile();
      p.macros = [{ ...sample, events: [] }];
      await seed(page, [p]);
      await page.click('[data-page=macro]');
      await page.click('#record-macro');
      await page.evaluate(() => {
        const time = performance.now();
        for (const kind of ['keydown', 'keyup']) {
          const e = new KeyboardEvent(kind, { key: 'e', code: 'KeyE', cancelable: true });
          Object.defineProperty(e, 'timeStamp', { value: time });
          window.dispatchEvent(e);
        }
      });
      await page.selectOption('#repeat-mode', 'toggle');
      assert.equal(await page.locator('.event-row').count(), 3);
      assert.deepEqual((await readDraft(page)).profiles[0].macros[0].events, []);
      await page.click('#record-macro');
      assert.deepEqual((await readDraft(page)).profiles[0].macros[0].events, [
        { type: '按下', value: 'KeyE' },
        { type: '延时', value: 0 },
        { type: '释放', value: 'KeyE' },
      ]);
    },
  );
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
