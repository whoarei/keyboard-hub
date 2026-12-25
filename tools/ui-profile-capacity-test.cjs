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
  const page = await browser.newPage();
  await page.route('http://keystudio.test/**', async (route) => {
    const url = new URL(route.request().url());
    const file = path.resolve('src', '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    try {
      await route.fulfill({
        status: 200,
        contentType: {
          '.html': 'text/html',
          '.js': 'application/javascript',
          '.json': 'application/json',
          '.css': 'text/css',
        }[path.extname(file)],
        body: fs.readFileSync(file),
      });
    } catch {
      await route.fulfill({ status: 404 });
    }
  });
  await page.goto('http://keystudio.test/', { waitUntil: 'networkidle' });
  await page.locator('[data-page=profiles]').click();
  page.once('dialog', (d) => d.accept('A'.repeat(60)));
  await page.locator('#new-profile').click();
  await page.locator('#duplicate-profile').click();
  await page.evaluate(() => {
    window.__exports = [];
    URL.createObjectURL = (blob) => {
      window.__exports.push(blob);
      return 'blob:test';
    };
    HTMLAnchorElement.prototype.click = function () {};
  });
  await page.locator('#export-profile').click();
  const exported = await page.evaluate(async () => JSON.parse(await window.__exports[0].text()));
  assert.equal(exported.profile.name.length, 60);
  await page.locator('#import-file').setInputFiles({
    name: 'copy.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(exported)),
  });
  assert.equal(await page.locator('[data-profile]').count(), 4);
  await page.evaluate(() => {
    window.__setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function () {
      throw Error('quota');
    };
  });
  await page.locator('#import-file').setInputFiles({
    name: 'quota.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(exported)),
  });
  assert.equal(await page.locator('[data-profile]').count(), 4);
  assert.match(await page.locator('#toast').textContent(), /未能保存/);
  await page.locator('#duplicate-profile').click();
  assert.match(await page.locator('#toast').textContent(), /未能保存/);
  await page.locator('[data-page=keys]').click();
  await page.locator('[data-key="13"]').click();
  await page.locator('#mapping-type').selectOption({ label: '键盘按键' });
  await page.locator('#mapping-value').selectOption('4');
  assert.match(await page.locator('#toast').textContent(), /未能保存/);
  await page.evaluate(() => {
    Storage.prototype.setItem = window.__setItem;
  });
  await page.reload();
  await page.locator('[data-page=profiles]').click();
  assert.equal(await page.locator('[data-profile]').count(), 4);
  // Earlier versions allowed names and macro collections past today's limits.
  const legacy = structuredClone(exported);
  legacy.profile.name = 'A'.repeat(60) + ' 副本';
  legacy.profile.macros = Array.from({ length: 101 }, (_, i) => ({
    id: String(i),
    name: '宏',
    events: [],
    repeat: { mode: 'once', count: 1 },
  }));
  legacy.profile.macros[0].events = Array.from({ length: 1001 }, () => ({ type: '延时', value: 1 }));
  await page.locator('#import-file').setInputFiles({
    name: 'legacy.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(legacy)),
  });
  await page.locator('[data-profile]').nth(4).waitFor();
  assert.equal(await page.locator('[data-profile]').count(), 5);
  await page.locator('[data-page=macro]').click();
  await page.locator('#add-macro').click();
  assert.match(await page.locator('#toast').textContent(), /最多支持 100 个宏/);
  await page.locator('#add-delay-event').click();
  assert.match(await page.locator('#toast').textContent(), /最多支持 1000 个事件/);
  assert.equal(await page.locator('.event-row').count(), 1001);
  await page.locator('#record-macro').click();
  assert.match(await page.locator('#toast').textContent(), /最多支持 1000 个事件/);
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('keystudio.gk600fs.v1'));
    const p = s.profiles.find((p) => p.id === s.activeId);
    p.macros[0].events = Array.from({ length: 996 }, () => ({ type: '延时', value: 1 }));
    localStorage.setItem('keystudio.gk600fs.v1', JSON.stringify(s));
  });
  await page.reload();
  await page.locator('[data-page=macro]').click();
  await page.locator('#record-macro').click();
  await page.keyboard.down('a');
  await page.keyboard.down('b');
  const recorded = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('keystudio.gk600fs.v1'));
    return s.profiles.find((p) => p.id === s.activeId).macros[0].events;
  });
  assert(recorded.length <= 1000);
  assert(recorded.some((e) => e.type === '按下' && e.value === 'KeyA'));
  assert(recorded.some((e) => e.type === '释放' && e.value === 'KeyA'));
  assert(!recorded.some((e) => e.type === '按下' && e.value === 'KeyB'));
  assert.match(await page.locator('#toast').textContent(), /录制已停止/);
  await browser.close();
  console.log(
    'PASS: duplicate names export and import; legacy over-limit drafts import; editing prevents exceeding macro and event limits',
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
