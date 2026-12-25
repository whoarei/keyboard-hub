const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('fs'),
  path = require('path'),
  assert = require('assert');

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_BIN,
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } }),
    errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.route('http://keystudio.test/**', async (route) => {
    const u = new URL(route.request().url()),
      file = path.resolve('src', '.' + (u.pathname === '/' ? '/index.html' : u.pathname));
    const mime = {
      '.html': 'text/html',
      '.js': 'application/javascript',
      '.json': 'application/json',
      '.css': 'text/css',
    };
    try {
      await route.fulfill({
        status: 200,
        contentType: mime[path.extname(file)],
        body: fs.readFileSync(file),
      });
    } catch {
      await route.fulfill({ status: 404 });
    }
  });
  await page.goto('http://keystudio.test/', { waitUntil: 'networkidle' });
  await page.locator('[data-page=macro]').click();
  page.once('dialog', (d) => d.accept('录制安全测试'));
  await page.locator('#add-macro').click();
  const draft = () =>
    page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('keystudio.gk600fs.v1'));
      return s.profiles.find((p) => p.id === s.activeId);
    });
  const pairs = (events) =>
    events.filter((e) => e.type === '按下' || e.type === '释放').map((e) => `${e.type}:${e.value}`);

  // Stop while A is physically held; the later release must not poison a new recording.
  await page.locator('#record-macro').click();
  await page.keyboard.down('a');
  for (const selector of [
    '#add-key-event',
    '#add-delay-event',
    '#mouse-event-down',
    '#mouse-event-up',
    '[data-event-delete]',
    '[data-event-up]',
    '[data-event-down]',
  ])
    assert(await page.locator(selector).first().isDisabled(), selector);
  await page.locator('#record-macro').click();
  assert((await page.locator('#toast').innerText()).includes('已补全 1 个按键的释放事件'));
  assert.deepEqual(pairs((await draft()).macros[0].events), ['按下:KeyA', '释放:KeyA']);
  await page.keyboard.up('a');
  await page.locator('#record-macro').click();
  await page.keyboard.press('a');
  await page.locator('#record-macro').click();
  assert.deepEqual(pairs((await draft()).macros[0].events), [
    '按下:KeyA',
    '释放:KeyA',
    '按下:KeyA',
    '释放:KeyA',
  ]);

  // Escape and navigation both close any held key in the original recording.
  await page.locator('#record-macro').click();
  await page.keyboard.down('b');
  await page.keyboard.press('Escape');
  await page.keyboard.up('b');
  assert.deepEqual(pairs((await draft()).macros[0].events).slice(-2), ['按下:KeyB', '释放:KeyB']);
  await page.locator('#record-macro').click();
  await page.keyboard.down('c');
  await page.locator('[data-page=light]').click();
  await page.keyboard.up('c');
  assert.deepEqual(pairs((await draft()).macros[0].events).slice(-2), ['按下:KeyC', '释放:KeyC']);
  await page.locator('[data-page=macro]').click();
  await page.locator('#record-macro').click();
  await page.keyboard.down('d');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.keyboard.up('d');
  assert.deepEqual(pairs((await draft()).macros[0].events).slice(-2), ['按下:KeyD', '释放:KeyD']);
  await page.locator('#record-macro').click();
  await page.keyboard.down('g');
  await page.evaluate(() => window.dispatchEvent(new Event('beforeunload')));
  await page.keyboard.up('g');
  assert.deepEqual(pairs((await draft()).macros[0].events).slice(-2), ['按下:KeyG', '释放:KeyG']);
  await page.reload();
  await page.locator('[data-page=macro]').click();
  await page.locator('#record-macro').click();
  await page.keyboard.down('h');
  await page.evaluate(() => {
    window.__originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw Error('quota');
    };
  });
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert((await page.locator('#toast').innerText()).includes('未能保存'));
  await page.evaluate(() => {
    Storage.prototype.setItem = window.__originalSetItem;
  });
  await page.keyboard.up('h');
  await page.locator('#record-macro').click();
  await page.evaluate(() => {
    window.__originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw Error('quota');
    };
  });
  await page.keyboard.press('i');
  await page.locator('#record-macro').click();
  assert((await page.locator('#toast').innerText()).includes('未能保存'));
  await page.evaluate(() => {
    Storage.prototype.setItem = window.__originalSetItem;
  });

  // Bind the same macro in both layers, then delete it. Cancel must preserve it;
  // confirm must remove both dangling references while preserving other macros.
  const original = (await draft()).macros[0];
  page.once('dialog', (d) => d.accept('保留宏'));
  await page.locator('#add-macro').click();
  const other = (await draft()).macros.find((m) => m.id !== original.id);
  await page.locator(`[data-macro="${original.id}"]`).click();
  await page.locator('#record-macro').click();
  await page.keyboard.down('e');
  await page.locator(`[data-macro="${other.id}"]`).click();
  await page.keyboard.up('e');
  assert.deepEqual(pairs((await draft()).macros.find((m) => m.id === original.id).events).slice(-2), [
    '按下:KeyE',
    '释放:KeyE',
  ]);
  assert.equal((await draft()).macros.find((m) => m.id === other.id).events.length, 0);

  // A scheme switch must close events on the old macro, not attach releases to
  // the newly selected scheme.
  const firstId = await page.evaluate(
    () => JSON.parse(localStorage.getItem('keystudio.gk600fs.v1')).activeId,
  );
  await page.locator('[data-page=profiles]').click();
  page.once('dialog', (d) => d.accept('第二方案'));
  await page.locator('#new-profile').click();
  const secondId = await page.evaluate(
    () => JSON.parse(localStorage.getItem('keystudio.gk600fs.v1')).activeId,
  );
  await page.locator('#profile-select').selectOption(firstId);
  await page.locator('[data-page=macro]').click();
  await page.locator(`[data-macro="${original.id}"]`).click();
  await page.locator('#record-macro').click();
  await page.keyboard.down('f');
  await page.locator('#profile-select').selectOption(secondId);
  await page.keyboard.up('f');
  let snapshot = await page.evaluate(() => JSON.parse(localStorage.getItem('keystudio.gk600fs.v1')));
  assert.deepEqual(
    pairs(
      snapshot.profiles.find((p) => p.id === firstId).macros.find((m) => m.id === original.id).events,
    ).slice(-2),
    ['按下:KeyF', '释放:KeyF'],
  );
  assert.equal(snapshot.profiles.find((p) => p.id === secondId).macros.length, 0);
  await page.locator('#profile-select').selectOption(firstId);
  await page.locator('[data-page=keys]').click();
  await page.locator('[data-key="13"]').click();
  await page.locator('#mapping-type').selectOption({ label: '宏定义' });
  await page.locator('#mapping-value').selectOption(original.id);
  await page.locator('[data-layer=fn]').click();
  await page.locator('[data-key="12"]').click();
  await page.locator('#mapping-type').selectOption({ label: '宏定义' });
  await page.locator('#mapping-value').selectOption(original.id);
  let p = await draft();
  assert.equal(p.mapping.top['13'].value, original.id);
  assert.equal(p.mapping.fn['12'].value, original.id);
  await page.locator('[data-page=macro]').click();
  await page.locator(`[data-macro="${original.id}"]`).click();
  page.once('dialog', (d) => d.dismiss());
  await page.locator('#delete-macro').click();
  p = await draft();
  assert.equal(p.macros.length, 2);
  assert.equal(p.mapping.top['13'].value, original.id);
  page.once('dialog', (d) => d.accept());
  await page.locator('#delete-macro').click();
  p = await draft();
  assert.equal(p.macros.length, 1);
  assert.equal(p.macros[0].name, '保留宏');
  assert(!p.mapping.top['13']);
  assert(!p.mapping.fn['12']);
  assert((await page.locator('#toast').innerText()).includes('2 个关联按键'));
  assert.deepEqual(errors, []);
  console.log(
    'PASS: recording stop, Escape, navigation and blur release held keys; repeated recording works; macro deletion cleans only its Top/Fn references and cancel preserves them',
  );
  await browser.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
