'use strict';
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { scenario } = require('./ui-fixture.cjs');
const { version } = require('../package.json');

const prefs = 'keyboardHub.updates.v1';
const release = { version: '3.0.0', notes: '修复配置同步\n<img src=x onerror=alert(1)>', size: 2097152 };
async function setup(p, mode = 'available', initial = {}) {
  await p.evaluate(([key, data]) => localStorage.setItem(key, JSON.stringify(data)), [prefs, initial]);
  await p.addInitScript(
    ({ mode, release }) => {
      document.addEventListener('readystatechange', () => {
        if (document.readyState !== 'interactive') return;
        const core = window.__TAURI__.core,
          native = core.invoke;
        const u = (window.updates = { calls: [], mode });
        core.Channel = class {};
        core.invoke = async (cmd, args) => {
          if (!cmd.includes('update')) return native(cmd, args);
          u.calls.push(cmd);
          if (cmd === 'restore_update') return u.mode === 'cached' ? release : null;
          if (cmd === 'check_for_update') {
            if (u.mode === 'offline') throw 'check';
            if (u.mode === 'cached' && u.calls.includes('restore_update')) return { ...release, ready: true };
            return u.mode === 'current' ? null : release;
          }
          if (cmd === 'download_update') {
            u.channel = args.progress;
            return new Promise((resolve, reject) => {
              u.resolve = resolve;
              u.reject = reject;
            });
          }
          if (cmd === 'cancel_update') return u.reject('cancelled');
          if (cmd === 'install_update') {
            if (u.error) throw u.error;
            return new Promise(() => {});
          }
          if (cmd === 'open_update_page') throw 'browser';
          throw Error(cmd);
        };
      });
    },
    { mode, release },
  );
  await p.reload();
  await p.waitForSelector('#window-version:enabled');
}
const action = (p, button) => p.click('[data-update=' + button + ']');
const calls = (p) => p.evaluate(() => window.updates.calls);
const settings = (p) => p.click('[data-page=settings]');
const currentPrefs = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), prefs);

async function run(browser) {
  await scenario(browser, 'automatic checks, skip, manual check and opt-out', async (p) => {
    await setup(p);
    await p.setViewportSize({ width: 1024, height: 700 });
    assert.deepEqual(await calls(p), ['restore_update', 'check_for_update']);
    assert(await p.isHidden('#update-dialog'));
    assert(await p.isVisible('#window-version.has-update'));
    await p.click('#update-notice');
    assert.equal(await p.innerText('.update-notes'), release.notes);
    assert.equal(await p.locator('.update-notes img').count(), 0);
    await action(p, 'dismiss');
    await p.click('#window-version');
    await action(p, 'skip');
    assert.equal((await currentPrefs(p)).skipped, release.version);
    await p.reload();
    await p.waitForSelector('#window-version:enabled');
    assert.deepEqual(await calls(p), ['restore_update']);
    await p.evaluate((k) => localStorage.setItem(k, JSON.stringify({ skipped: '3.0.0' })), prefs);
    await p.reload();
    await p.waitForSelector('#window-version:enabled');
    assert.deepEqual(await calls(p), ['restore_update', 'check_for_update']);
    assert(await p.isHidden('#update-notice'));
    await settings(p);
    await p.click('#update-check');
    await p.locator('#update-dialog[open]').waitFor();
    await p.evaluate(() => window.review.poll());
    assert(await p.isVisible('#update-dialog'));
    await p.keyboard.press('Escape');
    await p.click('#update-auto');
    assert.equal((await currentPrefs(p)).auto, false);
    await p.evaluate((k) => localStorage.setItem(k, JSON.stringify({ auto: false })), prefs);
    await p.reload();
    await p.waitForSelector('#window-version:enabled');
    assert.deepEqual(await calls(p), ['restore_update']);
    await settings(p);
    assert(!(await p.isChecked('#update-auto')));
    await p.evaluate(() => (window.updates.mode = 'current'));
    await p.click('#update-check');
    assert.match(await p.innerText('#update-status'), /最新版本/);
    assert.match(await p.innerText('#update-time'), /上次检查/);
  });
  await scenario(browser, 'failed auto check is silent, manual failure allows retry', async (p) => {
    await setup(p, 'offline');
    assert(await p.isHidden('#update-notice'));
    assert(await p.isHidden('#update-dialog'));
    await settings(p);
    await p.click('#update-check');
    assert.match(await p.innerText('#update-status'), /失败/);
    await p.evaluate(() => (window.updates.mode = 'available'));
    await p.click('#update-check');
    await action(p, 'download');
    await action(p, 'cancel');
    assert(await p.isHidden('#update-dialog'));
    await p.click('#window-version');
    await action(p, 'download');
    await p.evaluate(() => window.updates.reject('signature'));
    assert.match(await p.innerText('#update-error'), /校验失败/);
    assert.equal(await p.locator('[data-update=install]').count(), 0);
    await action(p, 'manual');
    assert.match(await p.innerText('#update-error'), /github.com/);
    await action(p, 'download');
    await p.evaluate(() => window.updates.reject('network'));
    assert.match(await p.innerText('#update-error'), /网络/);
  });
  await scenario(
    browser,
    'download survives polls and navigation, writes and failed saves block install',
    async (p) => {
      await setup(p);
      await p.click('#window-version');
      await action(p, 'download');
      await p.evaluate(() => window.updates.channel.onmessage({ total: 2097152, downloaded: 1048576 }));
      assert.equal(await p.locator('#update-progress').getAttribute('value'), '50');
      await action(p, 'dismiss');
      await settings(p);
      await p.evaluate(() => window.review.poll());
      await p.click('#update-check');
      assert.match(await p.innerText('#update-speed'), /50%/);
      await action(p, 'dismiss');
      await p.click('[data-page=light]');
      await p.evaluate(() => window.updates.resolve(true));
      await p.click('#update-notice');
      await action(p, 'dismiss');
      assert(!(await calls(p)).includes('install_update'));
      await p.click('#sync');
      await p.click('#window-version');
      await action(p, 'install');
      assert.match(await p.innerText('#update-error'), /等待写入/);
      await p.evaluate(() => window.review.finish());
      await p.waitForSelector('#sync:enabled');
      await p.evaluate(() => {
        window.storageWrite = Storage.prototype.setItem;
        Storage.prototype.setItem = () => {
          throw Error('full');
        };
      });
      await action(p, 'install');
      assert.match(await p.innerText('#update-error'), /保存/);
      assert(!(await calls(p)).includes('install_update'));
      await action(p, 'dismiss');
      await p.evaluate(() => {
        Storage.prototype.setItem = window.storageWrite;
        window.updates.error = 'busy';
      });
      await p.click('#retry-save');
      await p.click('#window-version');
      await action(p, 'install');
      assert.match(await p.innerText('#update-error'), /写入尚未结束/);
      await p.evaluate(() => (window.updates.error = 'install'));
      await action(p, 'install');
      assert.match(await p.innerText('#update-error'), /启动失败/);
      assert.equal((await currentPrefs(p)).installing, null);
      await p.evaluate(() => (window.updates.error = null));
      await action(p, 'install');
      await p.keyboard.press('Escape');
      assert.match(await p.innerText('#update-title'), /启动安装程序/);
      assert.equal((await currentPrefs(p)).installing.version, release.version);
      assert.equal(await p.evaluate(() => window.review.writes.length), 1);
    },
  );
  await scenario(browser, 'verified cache, macro recording guard and offline retry', async (p) => {
    await setup(p, 'cached');
    await p.click('[data-page=macro]');
    p.once('dialog', (d) => d.accept('测试'));
    await p.click('#add-macro');
    await p.click('#record-macro');
    await p.click('#window-version');
    assert.match(await p.innerText('#toast'), /停止宏录制/);
    await p.click('#record-macro');
    await p.click('#window-version');
    assert.match(await p.innerText('#update-title'), /准备就绪/);
    assert.deepEqual(await calls(p), ['restore_update', 'check_for_update']);
    await p.evaluate(() => (window.updates.mode = 'offline'));
    await action(p, 'check');
    await p.click('#window-version');
    assert.match(await p.innerText('#update-title'), /准备就绪/);
    await action(p, 'dismiss');
    await p.evaluate(
      ([k, data]) => localStorage.setItem(k, JSON.stringify({ installing: data })),
      [prefs, release],
    );
    await p.reload();
    await p.click('#update-notice');
    assert.match(await p.innerText('#update-title'), /未完成/);
    await action(p, 'check');
    assert.match(await p.innerText('#update-title'), /新版本/);
  });
  await scenario(browser, 'success only after the expected version starts', async (p) => {
    await setup(p, 'available', { installing: { ...release, version } });
    assert.match(await p.innerText('#update-notice'), /成功更新/);
    await p.click('#update-notice');
    assert.match(await p.innerText('#update-title'), /更新内容/);
    assert.equal((await currentPrefs(p)).installing, null);
    assert.deepEqual(await calls(p), []);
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
