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
        invoke: async (cmd) => {
          window.calls.push(cmd);
          if (cmd === 'get_device_status') return { connection_id: 1, connected: true };
          throw Error('unexpected device command ' + cmd);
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
  const mk = (macros, mapping = { top: {}, fn: {} }) => ({
    profiles: [
      {
        id: 'p',
        name: '预览测试',
        light: {
          effect: '静态恒亮',
          brightness: 50,
          speed: 50,
          color: '#ff0000',
          perKey: {},
          randomColor: false,
          direction: 'right',
        },
        mapping,
        macros,
      },
    ],
    activeId: 'p',
  });
  const good = {
    id: 'm1',
    name: '测试宏',
    events: [
      { type: '按下', value: 'KeyA' },
      { type: '释放', value: 'A' },
    ],
    repeat: { mode: 'once', count: 1 },
  };
  const set = async (s) => {
    await page.evaluate((s) => localStorage.setItem('keystudio.gk600fs.v1', JSON.stringify(s)), s);
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-page="macro"]').click();
    await page.locator('#macro-preview').click();
  };
  await page.goto('http://keystudio.test/', { waitUntil: 'networkidle' });
  await set(mk([good], { top: { 13: { type: '宏定义', value: 'm1' } }, fn: {} }));
  let text = await page.locator('#macro-preview-dialog').innerText();
  assert(text.includes('槽 0 · 测试宏'));
  assert(text.includes('F12 → 测试宏（槽 0）'));
  assert(text.includes('基础层映射'));
  assert(text.includes('Fn 层已有宏绑定'));
  assert(text.includes('无法从设备读回或备份'));
  assert(text.includes('本地格式检查通过'));
  assert(text.includes('估算 3 条编码'));
  assert(text.includes('512 / 3584'));
  assert.deepEqual(
    (await page.evaluate(() => window.calls)).filter((x) => x !== 'get_device_status'),
    [],
  );
  const invalid = {
    id: 'm2',
    name: '危险<宏>',
    events: [
      { type: '释放', value: 'KeyA' },
      { type: '按下', value: 'UnknownKey' },
    ],
    repeat: { mode: 'once', count: 1 },
  };
  await set(
    mk([invalid, { id: 'empty', name: '空宏', events: [], repeat: { mode: 'once', count: 1 } }], {
      top: { 13: { type: '宏定义', value: 'missing' } },
      fn: { 1: { type: '宏定义', value: 'm2' } },
    }),
  );
  text = await page.locator('#macro-preview-dialog').innerText();
  assert(text.includes('没有对应的按下事件'));
  assert(text.includes('尚不支持编码'));
  assert(text.includes('没有事件'));
  assert(text.includes('引用了不存在的宏'));
  assert(text.includes('Fn 层 ESC 在原配置中不可编辑'));
  assert(text.includes('仅草稿，不写入'));
  assert(text.includes('没有有效的基础层宏绑定'));
  assert(!text.includes('本地格式检查通过'));
  assert.equal(await page.locator('#macro-preview-dialog script').count(), 0);
  const huge = {
    id: 'large',
    name: '大宏',
    events: Array.from({ length: 800 }, () => ({ type: '延时', value: 1 })),
    repeat: { mode: 'once', count: 1 },
  };
  await set(mk([huge]));
  text = await page.locator('#macro-preview-dialog').innerText();
  assert(text.includes('超过本地编码器的 3584 字节上限'));
  assert(text.includes('没有有效的基础层宏绑定'));
  assert(!text.includes('本地格式检查通过'));
  await page.locator('#macro-preview-close').click();
  await page.locator('#record-macro').click();
  assert(await page.locator('#macro-preview').isDisabled());
  assert.equal(errors.length, 0, errors.join('\n'));
  await browser.close();
  console.log(
    'PASS: local-only macro preview, encoded capacity, invalid events and bindings, recording guard',
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
