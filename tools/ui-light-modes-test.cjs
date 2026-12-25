const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('fs'),
  path = require('path'),
  assert = require('assert');
const modes = [
  ['关闭背光', 'off'],
  ['静态恒亮', 'static'],
  ['单点亮', 'single_on'],
  ['单熄灭', 'single_off'],
  ['繁星点点', 'stars'],
  ['漫天飞雪', 'snowfall'],
  ['百花争艳', 'blossoms'],
  ['动态呼吸', 'breathing'],
  ['光谱循环', 'spectrum'],
  ['彩泉涌动', 'fountain'],
  ['多彩纵横', 'rainbow_lines'],
  ['随波逐流', 'wave'],
  ['峰回路转', 'winding'],
  ['一触即发', 'trigger'],
  ['一石二鸟', 'double_effect'],
  ['涟漪扩散', 'ripple'],
  ['川流不息', 'flowing'],
  ['重峦叠嶂', 'mountains'],
  ['斜风细雨', 'drizzle'],
  ['来回穿梭', 'shuttle'],
];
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
            return { applied: true, readback_verified: false };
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
  assert((await page.locator('.sync-scope').innerText()).includes('具体表现未与原程序逐一对照'));
  for (const [name, id] of modes) {
    await page.locator('#effect-select').selectOption(name);
    const txt = await page.locator('#effect-select option:checked').innerText();
    const observed = [
      '静态恒亮',
      '随波逐流',
      '动态呼吸',
      '光谱循环',
      '关闭背光',
      '单点亮',
      '单熄灭',
      '繁星点点',
      '涟漪扩散',
    ];
    const suffix = observed.includes(name)
      ? ''
      : [
            '漫天飞雪',
            '百花争艳',
            '彩泉涌动',
            '多彩纵横',
            '峰回路转',
            '一触即发',
            '一石二鸟',
            '川流不息',
            '重峦叠嶂',
            '斜风细雨',
            '来回穿梭',
          ].includes(name)
        ? '（已观察到变化）'
        : '（待实测）';
    assert.equal(txt, name + suffix, name);
    if ((await page.locator('#direction').inputValue()) === '')
      await page.locator('#direction').selectOption(name === '多彩纵横' ? 'up' : 'right');
    assert(await page.locator('#sync').isEnabled(), name);
    const before = await page.evaluate(() => window.calls.length);
    await page.locator('#sync').click();
    await page.waitForFunction((n) => window.calls.length > n, before);
    assert.equal((await page.evaluate(() => window.calls.at(-1))).request.mode, id, name);
    await page.waitForFunction(() => !document.querySelector('#sync').disabled);
  }
  for (const name of ['万众一心', '流光溢彩', '逐键自定义']) {
    await page.locator('#effect-select').selectOption(name);
    assert((await page.locator('#effect-select option:checked').innerText()).includes('仅草稿'));
    assert(await page.locator('#sync').isDisabled(), name);
  }
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log(
    'PASS: all 20 explicitly allowed modes map correctly, 9 verified and 11 observed with effects not compared, unsupported modes remain local',
  );
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
