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
  await page.evaluate(() => {
    window.exportCalls = [];
    window.__TAURI__ = {
      core: {
        invoke: (command, args) => {
          if (command !== 'export_profile') return Promise.resolve({ connected: false });
          window.exportCalls.push(args);
          return new Promise((resolve, reject) => {
            window.finishExport = resolve;
            window.failExport = reject;
          });
        },
      },
    };
  });
  await page.locator('#export-profile').click();
  assert(await page.locator('#export-profile').isDisabled());
  assert.equal(await page.evaluate(() => window.exportCalls.length), 1);
  const args = await page.evaluate(() => window.exportCalls[0]);
  assert.equal(args.name, '默认配置');
  assert.equal(JSON.parse(args.contents).profile.name, '默认配置');
  assert(!('path' in args));
  await page.evaluate(() => window.finishExport('C:\\用户\\<test>\\方案.json'));
  await page.waitForFunction(() => !document.querySelector('#export-profile').disabled);
  assert.equal(
    await page.locator('#profile-export-result').textContent(),
    '方案已保存至：C:\\用户\\<test>\\方案.json',
  );
  assert.equal(await page.locator('#profile-export-result').locator('test').count(), 0);
  await page.locator('#export-profile').click();
  await page.evaluate(() => window.finishExport(null));
  await page.waitForFunction(() => !document.querySelector('#export-profile').disabled);
  assert.equal(await page.locator('#profile-export-result').textContent(), '已取消导出。');
  await page.locator('#export-profile').click();
  await page.evaluate(() => window.failExport(new Error('写入失败')));
  await page.waitForFunction(() => !document.querySelector('#export-profile').disabled);
  assert.match(await page.locator('#profile-export-result').textContent(), /导出失败.*写入失败/);
  await page.click('#export-profile');
  await page.evaluate(() => window.finishExport('D:/backup/A.json'));
  await page.locator('#export-profile:enabled').waitFor();
  await page.click('#duplicate-profile');
  const status = () => page.textContent('#profile-export-result');
  assert.equal(await status(), '');
  await page.click('#export-profile');
  await page.locator('[data-profile]').first().click();
  await page.evaluate(() => window.finishExport('D:/backup/B.json'));
  await page.locator('#export-profile:enabled').waitFor();
  assert.equal(await status(), '');
  await page.locator('[data-profile]').nth(1).click();
  assert.match(await status(), /B\.json/);
  await page.click('#export-profile');
  page.once('dialog', (d) => d.accept('修改后的副本'));
  await page.click('#rename-profile');
  await page.evaluate(() => window.finishExport('D:/backup/old.json'));
  await page.locator('#export-profile:enabled').waitFor();
  assert.equal(await status(), '');
  await browser.close();
  console.log(
    'PASS: desktop save receives a snapshot, reports path, cancellation and errors; duplicate requests disabled',
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
