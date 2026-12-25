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
  const page = await browser.newPage(),
    errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    window.calls = [];
    window.__TAURI__ = {
      core: {
        invoke: async (cmd, args) => {
          if (cmd === 'get_device_status') return { connection_id: 1, connected: true };
          if (cmd === 'apply_lighting') {
            window.calls.push(args);
            return { applied: true };
          }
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
  await page.goto('http://keystudio.test/', { waitUntil: 'networkidle' });
  await page.locator('#top-status').getByText('设备已连接').waitFor();
  const dir = page.locator('#direction'),
    sync = page.locator('#sync'),
    hint = page.locator('#lighting-hint');
  const send = async (expected) => {
    const n = await page.evaluate(() => window.calls.length);
    await sync.click();
    await page.waitForFunction((n) => window.calls.length > n, n);
    assert.equal((await page.evaluate(() => window.calls.at(-1))).request.direction, expected);
    await page.waitForFunction(() => !document.querySelector('#sync').disabled);
  };
  await page.locator('#effect-select').selectOption('多彩纵横');
  assert.equal(await dir.inputValue(), '');
  assert(await sync.isDisabled());
  assert((await hint.innerText()).includes('请选择向上或向下'));
  assert.equal(await page.evaluate(() => window.calls.length), 0);
  assert.equal(await dir.locator('option[value="up"]').innerText(), '向上（效果未确认）');
  assert.equal(await dir.locator('option[value="down"]').innerText(), '向下（效果未确认）');
  const evidence = await page.locator('.sync-scope').innerText();
  assert(evidence.includes('两种设置均已获设备确认'));
  assert(evidence.includes('本次未观察到明显变化'));
  assert(evidence.includes('实际方向效果尚未确认'));
  await dir.selectOption('up');
  await send(2);
  await dir.selectOption('down');
  await send(3);
  await page.locator('#effect-select').selectOption('随波逐流');
  assert.equal(await dir.inputValue(), '');
  assert(await sync.isDisabled());
  assert((await hint.innerText()).includes('请选择向右或向左'));
  await dir.selectOption('right');
  await send(0);
  await dir.selectOption('left');
  await send(1);
  const imported = (direction, effect) => ({
    format: 'keystudio-profile',
    version: 1,
    profile: {
      name: '导入测试',
      light: {
        effect,
        brightness: 50,
        speed: 50,
        color: '#ff0000',
        perKey: {},
        randomColor: false,
        direction,
      },
      mapping: { top: {}, fn: {} },
      macros: [],
    },
  });
  for (const [direction, effect] of [
    ['right', '多彩纵横'],
    ['left', '随波逐流'],
    ['up', '多彩纵横'],
    ['down', '多彩纵横'],
  ]) {
    await page.locator('#import-file').setInputFiles({
      name: direction + '.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(imported(direction, effect))),
    });
    await page.waitForFunction((d) => {
      const s = JSON.parse(localStorage.getItem('keystudio.gk600fs.v1'));
      return s.profiles.find((p) => p.id === s.activeId)?.light.direction === d;
    }, direction);
    if (direction === 'right') {
      assert.equal(await dir.inputValue(), '');
      assert(await sync.isDisabled());
    } else {
      assert.equal(await dir.inputValue(), direction);
      assert(await sync.isEnabled());
    }
  }
  assert.equal(errors.length, 0, errors.join('\n'));
  await browser.close();
  console.log(
    'PASS: mode-specific directions, invalid drafts block writes, profile imports retain legacy and new values',
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
