// No live Tauri bridge, hardware, user profiles or network requests.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../package.json');

const src = path.resolve(__dirname, '../src');
const origin = 'http://keyboard-review.test';
const key = 'keystudio.gk600fs.v1';
const mime = {
  '.js': 'application/javascript',
  '.html': 'text/html',
  '.json': 'application/json',
  '.css': 'text/css',
};

function mockDesktop(version) {
  window.review = { connected: true, closeCalls: 0, writes: [] };
  const nativeInterval = window.setInterval.bind(window);
  window.setInterval = (fn, ms, ...args) => {
    // Let each test drive the same status callback as the regular 5 s timer.
    if (ms !== 5000) return nativeInterval(fn, ms, ...args);
    window.review.poll = () => fn(...args);
    return 0;
  };
  window.__TAURI__ = {
    app: { getVersion: async () => version },
    window: {
      getCurrentWindow: () => ({
        isMaximized: async () => false,
        close: async () => {
          window.review.closeCalls++;
        },
      }),
    },
    core: {
      invoke: async (cmd, args) => {
        if (cmd === 'get_device_status') {
          return window.review.connected
            ? {
                connected: true,
                connection_id: window.review.id ?? 9,
                vendor_id: '05AC',
                product_id: '024F',
                manufacturer: 'SOAI',
                product: 'Gaming Keyboard',
                version: '0117',
              }
            : { connected: false };
        }
        if (!['apply_lighting', 'replace_top_keymap', 'sync_macros'].includes(cmd)) {
          throw Error('Unexpected command ' + cmd);
        }
        window.review.writes.push({ cmd, args });
        if (window.review.reject) {
          window.review.id = 10;
          throw window.review.reject;
        }
        return new Promise((resolve) => {
          window.review.finish = () => resolve({ applied: true, readback_verified: false });
        });
      },
    },
  };
}

async function scenario(browser, label, run) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 920 } });
  const errors = [];
  try {
    await context.addInitScript(mockDesktop, version);
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const file = path.resolve(src, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
      const type = mime[path.extname(file)];
      if (!file.startsWith(src + path.sep) || !type || !fs.existsSync(file)) return route.abort();
      await route.fulfill({ contentType: type + '; charset=UTF-8', body: fs.readFileSync(file) });
    });
    async function open() {
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(origin + '/');
      await page.locator('#sync:enabled').waitFor();
      return page;
    }
    await run(await open(), open);
    assert.deepEqual(errors, [], label + ' page errors');
    console.log('PASS', label);
  } finally {
    await context.close();
  }
}

async function readDraft(page) {
  return page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
}

async function review(page, action) {
  if (action === 'macro') {
    await page.click('[data-page=macro]');
    await page.click('#macro-preview');
    return '#macro-sync-confirm';
  }
  await page.click('[data-page=keys]');
  await page.click('#keymap-sync');
  return '#keymap-review-confirm';
}

module.exports = { key, scenario, readDraft, review };
