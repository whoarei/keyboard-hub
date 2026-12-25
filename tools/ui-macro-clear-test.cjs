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
    window.__TAURI__ = {
      core: {
        invoke: async (cmd, args) => {
          window.calls.push({ cmd, args });
          if (cmd === 'get_device_status')
            return { connection_id: 1, connected: true, vendor_id: '05AC', product_id: '024F' };
          if (cmd === 'sync_macros') return { applied: true, readback_verified: false };
          throw Error('unexpected ' + cmd);
        },
      },
    };
  });
  await page.route('http://keystudio.test/**', async (route) => {
    const u = new URL(route.request().url()),
      f = path.resolve('src', '.' + (u.pathname === '/' ? '/index.html' : u.pathname));
    try {
      let body = fs.readFileSync(f);
      if (u.pathname === '/app.js')
        body = Buffer.concat([
          body,
          Buffer.from(
            '\nwindow.__testChangeMapping=()=>{workspace.state.profiles[0].mapping.top[13]={type:"键盘按键",value:"5"}};',
          ),
        ]);
      await route.fulfill({
        status: 200,
        contentType: {
          '.html': 'text/html',
          '.js': 'application/javascript',
          '.json': 'application/json',
          '.css': 'text/css',
        }[path.extname(f)],
        body,
      });
    } catch {
      await route.fulfill({ status: 404 });
    }
  });
  const profile = {
    id: 'p',
    name: '清空测试',
    light: {
      effect: '静态恒亮',
      brightness: 50,
      speed: 50,
      color: '#ff0000',
      perKey: {},
      randomColor: false,
      direction: 'right',
    },
    mapping: { top: { 12: { type: '键盘按键', value: '4' } }, fn: {} },
    macros: [],
  };
  async function load(p) {
    await page.goto('http://keystudio.test/', { waitUntil: 'networkidle' });
    await page.evaluate(
      (p) => localStorage.setItem('keystudio.gk600fs.v1', JSON.stringify({ profiles: [p], activeId: 'p' })),
      p,
    );
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-page=macro]').click();
  }
  await load(profile);
  assert((await page.locator('#macro-preview').innerText()).includes('写入空宏表'));
  await page.locator('#macro-preview').click();
  const review = await page.locator('#macro-preview-dialog').innerText();
  for (const text of [
    '确认写入空宏表',
    '将发送空宏表以替换设备宏表',
    '替换整个基础层',
    '无法从设备读回或备份',
    'Fn 层已有宏绑定',
    '不能自动回滚',
    '当前尚未写入',
    '基础层 F11 → A',
  ])
    assert(review.includes(text), text);
  assert((await page.locator('#macro-sync-confirm').innerText()).includes('确认写入'));
  assert(await page.locator('#macro-sync-confirm').isEnabled());
  assert.equal((await page.evaluate(() => window.calls)).filter((c) => c.cmd === 'sync_macros').length, 0);
  await page.locator('#macro-preview-close').click();
  assert.equal((await page.evaluate(() => window.calls)).filter((c) => c.cmd === 'sync_macros').length, 0);
  await page.locator('#macro-preview').click();
  await page.locator('#macro-sync-confirm').click();
  await page
    .locator('#macro-result')
    .getByText(/宏表和基础层命令已获设备确认，尚未读回/)
    .waitFor();
  const writes = (await page.evaluate(() => window.calls)).filter((c) => c.cmd === 'sync_macros');
  assert.deepStrictEqual(writes, [
    {
      cmd: 'sync_macros',
      args: {
        connectionId: 1,
        request: { clearMacroTable: true, macros: [], bindings: [], mappings: [{ keyIndex: 12, usage: 4 }] },
      },
    },
  ]);
  await load(profile);
  await page.locator('#macro-preview').click();
  await page.evaluate(() => window.__testChangeMapping());
  await page.locator('#macro-sync-confirm').click();
  assert((await page.locator('#toast').innerText()).includes('方案已变化'));
  assert.equal((await page.evaluate(() => window.calls)).filter((c) => c.cmd === 'sync_macros').length, 0);
  for (const layer of ['top', 'fn']) {
    const dangling = structuredClone(profile);
    dangling.mapping[layer][13] = { type: '宏定义', value: 'missing' };
    await load(dangling);
    await page.locator('#macro-preview').click();
    assert((await page.locator('#macro-preview-dialog').innerText()).includes('引用了不存在的宏'));
    assert(await page.locator('#macro-sync-confirm').isDisabled());
    assert.equal((await page.evaluate(() => window.calls)).filter((c) => c.cmd === 'sync_macros').length, 0);
  }
  assert.equal(errors.length, 0, errors.join('\n'));
  await browser.close();
  console.log(
    'PASS: explicit empty-table confirmation, ordinary Top preservation, cancellation, stale review and dangling bindings',
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
