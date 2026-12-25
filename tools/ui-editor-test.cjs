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
  await scenario(
    browser,
    'manual events, delay limits, edit order, repeated playback and persistence',
    async (p) => {
      await gotoPage(p, 'macro');
      for (const invalid of [null, '  ']) await answer(p, '#add-macro', invalid);
      assert.equal(await p.locator('[data-macro]').count(), 0);
      await answer(p, '#add-macro', 'one');
      for (const invalid of [' ', null]) await answer(p, '#rename-macro', invalid);
      assert.equal((await active(p)).macros[0].name, 'one');
      await answer(p, '#rename-macro', 'two');
      for (const omitted of ['', null]) await answer(p, '#add-key-event', omitted);
      await answer(p, '#add-key-event', 'F13');
      await answer(p, '#add-delay-event', '100');
      await p.reload();
      await gotoPage(p, 'macro');
      const macro = async () => (await active(p)).macros[0];
      assert.equal((await macro()).name, 'two');
      const expected = [
        { type: '按下', value: 'F13' },
        { type: '释放', value: 'F13' },
        { type: '延时', value: 100 },
      ];
      assert.deepEqual((await macro()).events, expected);
      assert.match(await p.locator('.event-row').last().innerText(), /100 ms/);
      for (const invalid of [null, '-1', '65536', 'abc']) await answer(p, '#add-delay-event', invalid);
      assert.deepEqual((await macro()).events, expected);
      await p.click('[data-event-down="2"]');
      await p.click('[data-event-up="0"]');
      assert.deepEqual((await macro()).events, expected);
      await p.click('[data-event-up="2"]');
      assert.deepEqual((await macro()).events, [expected[0], expected[2], expected[1]]);
      await p.click('[data-event-down="1"]');
      await p.click('[data-event-delete="2"]');
      await answer(p, '#add-delay-event', '0');
      await answer(p, '#add-delay-event', '65535');
      await p.selectOption('#repeat-mode', 'count');
      for (const n of ['255', '0', '256', '2.5']) {
        await p.fill('#repeat-count', n);
        await p.dispatchEvent('#repeat-count', 'change');
        assert.equal(await p.inputValue('#repeat-count'), '255');
      }
      await p.reload();
      await gotoPage(p, 'macro');
      assert.deepEqual((await macro()).events, [
        expected[0],
        expected[1],
        { type: '延时', value: 0 },
        { type: '延时', value: 65535 },
      ]);
      assert.deepEqual((await macro()).repeat, { mode: 'count', count: 255 });
      assert.equal(await p.evaluate(() => window.review.writes.length), 0);
    },
  );

  await scenario(browser, 'profile deletion, cancellation, last-profile guard and reload', async (p) => {
    await gotoPage(p, 'profiles');
    assert(await p.isDisabled('#delete-profile'));
    for (const invalid of [' ', null]) {
      await answer(p, '#new-profile', invalid);
      await answer(p, '#rename-profile', invalid);
    }
    assert.equal(await p.locator('[data-profile]').count(), 1);
    await answer(p, '#new-profile', 'second');
    const original = await readDraft(p);
    await answer(p, '#delete-profile', null);
    assert.deepEqual(await readDraft(p), original);
    await answer(p, '#delete-profile', '');
    await p.reload();
    await gotoPage(p, 'profiles');
    const after = await readDraft(p);
    assert.deepEqual(after.profiles, [original.profiles[0]]);
    assert.equal(after.activeId, original.profiles[0].id);
    assert(await p.isDisabled('#delete-profile'));
  });

  await scenario(
    browser,
    'preset and per-key colors are saved, restored, validated and cleared',
    async (p) => {
      await p.click('[data-effect="动态呼吸"]');
      assert.equal((await active(p)).light.effect, '动态呼吸');
      await p.selectOption('#effect-select', '逐键自定义');
      await p.click('[data-key="13"]');
      await p.click('[data-color="#ff0000"]');
      await p.reload();
      await p.locator('#profile-select').waitFor();
      assert.equal(await p.inputValue('#effect-select'), '逐键自定义');
      assert.equal((await active(p)).light.perKey['13'], '#ff0000');
      assert(await p.isDisabled('#sync'));
      await p.click('#clear-key-colors');
      assert.deepEqual((await active(p)).light.perKey, {});
      assert.equal(await p.evaluate(() => window.review.writes.length), 0);
    },
  );

  await scenario(browser, 'invalid file fields cannot replace a valid profile', async (p) => {
    await p.fill('#brightness', '40');
    const baseline = await readDraft(p);
    const valid = { format: 'keystudio-profile', version: 1, profile: baseline.profiles[0] };
    await gotoPage(p, 'profiles');
    const m = { id: 'a', name: 'macro', events: [], repeat: { mode: 'count', count: 1 } };
    for (const mutate of [
      (x) => (x.version = 4),
      (x) => (x.profile.light.randomColor = 'true'),
      (x) => (x.profile.light.direction = 'sideways'),
      (x) => (x.profile.light.perKey = { 500: '#00aa44' }),
      (x) => (x.profile.light.perKey = { 1: 'red' }),
      (x) => (x.profile.mapping.fn = null),
      (x) => (x.profile.mapping.top[999] = { type: '键盘按键', value: '4' }),
      (x) => (x.profile.macros = [m, m]),
      (x) => (x.profile.macros = [{ ...m, repeat: { mode: 'count', count: 0 } }]),
      (x) => (x.profile.macros = [{ ...m, events: [{ type: '延时', value: 65536 }] }]),
      (x) => (x.profile.macros = [{ ...m, events: [{ type: '鼠标按下', value: '侧键' }] }]),
      (x) => (x.profile.macros = [{ ...m, events: [{ type: '按下', value: '' }] }]),
    ]) {
      const copy = structuredClone(valid);
      mutate(copy);
      await p.evaluate(() => (document.querySelector('#toast').textContent = ''));
      await p.locator('#import-file').setInputFiles({
        name: 'bad.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(copy)),
      });
      await p
        .locator('#toast')
        .getByText(/导入失败/)
        .waitFor();
      assert.deepEqual(await readDraft(p), baseline);
    }
    assert.equal(await p.locator('[data-profile]').count(), 1);
  });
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
