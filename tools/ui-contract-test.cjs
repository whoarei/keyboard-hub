'use strict';
// The Rust mock runtime consumes this very same wire contract. Only generated
// macro IDs may differ between runs, so normalize that one identifier.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { scenario, review, readDraft } = require('./ui-fixture.cjs');
const contract = require('../tests/device-contract.json');

async function run(browser) {
  await scenario(browser, 'Tauri payloads and responses match the shared Rust fixtures', async (page) => {
    await page.evaluate(async (fixtures) => {
      window.__TAURI__.core.invoke = async (cmd, args) => {
        if (cmd === 'get_device_status') return fixtures.status;
        const which =
          cmd === 'apply_lighting'
            ? 'lighting'
            : cmd === 'replace_top_keymap'
              ? 'keys'
              : args.request.clearMacroTable
                ? 'clear'
                : 'macro';
        window.review.writes.push({ cmd, args });
        return fixtures[which].result;
      };
      await window.review.poll();
    }, contract);
    async function check(which, selector) {
      const expected = structuredClone(contract[which]);
      if (which === 'macro') {
        const id = (await readDraft(page)).profiles[0].macros[0].id;
        assert(id);
        expected.args.request.macros[0].id = id;
        expected.args.request.bindings[0].macroId = id;
      }
      const before = await page.evaluate(() => window.review.writes.length);
      await page.click(selector);
      await page.locator('#refresh:enabled').waitFor();
      const calls = await page.evaluate(() => window.review.writes);
      assert.equal(calls.length, before + 1);
      assert.deepEqual(calls.at(-1), { cmd: expected.cmd, args: expected.args });
      const result = { lighting: 'lighting', keys: 'keymap', macro: 'macro', clear: 'macro' }[which];
      assert.match(await page.innerText('#' + result + '-result'), /已获设备确认.*尚未读回/);
    }
    await check('lighting', '#sync');
    await page.click('[data-page=keys]');
    await page.click('[data-key="12"]');
    await page.selectOption('#mapping-type', { label: '键盘按键' });
    await page.selectOption('#mapping-value', '4');
    await check('keys', await review(page, 'keymap'));
    await page.click('[data-page=macro]');
    page.once('dialog', (d) => d.accept('键盘宏'));
    await page.click('#add-macro');
    page.once('dialog', (d) => d.accept('KeyA'));
    await page.click('#add-key-event');
    await page.selectOption('#repeat-mode', 'count');
    await page.fill('#repeat-count', '3');
    await page.dispatchEvent('#repeat-count', 'change');
    const id = (await readDraft(page)).profiles[0].macros[0].id;
    await page.click('[data-page=keys]');
    await page.click('[data-key="13"]');
    await page.selectOption('#mapping-type', { label: '宏定义' });
    await page.selectOption('#mapping-value', id);
    await check('macro', await review(page, 'macro'));
    page.once('dialog', (d) => d.accept());
    await page.click('#delete-macro');
    await check('clear', await review(page, 'macro'));
    await page.evaluate((error) => {
      const invoke = window.__TAURI__.core.invoke;
      window.__TAURI__.core.invoke = async (cmd, args) => {
        if (cmd === 'replace_top_keymap') throw error;
        return invoke(cmd, args);
      };
    }, contract.staleError);
    await page.click(await review(page, 'keys'));
    const warning = await page.innerText('#keymap-result');
    assert(warning.includes(contract.staleError.message));
    assert.match(warning, /未发送/);
    assert.doesNotMatch(warning, /状态可能已改变/);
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
