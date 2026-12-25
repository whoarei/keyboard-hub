'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { renderProtocol, checkDocument } = require('./render_protocol.cjs');
const keys = require('../src/keyboard-layout.json');
const modes = require('../tests/lighting-modes.json');
const base = path.join(__dirname, '..', 'GK600FS_USB通信协议');

async function readTables(page, html) {
  return page.evaluate((markup) => {
    const doc = new DOMParser().parseFromString(markup, 'text/html');
    const tables = [...doc.querySelectorAll('table')].map((t) =>
      [...t.rows].map((r) => [...r.cells].map((c) => c.textContent.trim())),
    );
    const broken = [...doc.querySelectorAll('nav a')].filter(
      (a) => !doc.getElementById(a.getAttribute('href').slice(1)),
    );
    return {
      keys: tables.find((t) => t[0].includes('key_index'))?.slice(1),
      modes: tables.find((t) => t[0][0] === '模式值')?.slice(1),
      broken: broken.length,
    };
  }, html);
}

function validate(tables) {
  assert.equal(tables.broken, 0, 'broken protocol anchors');
  assert.equal(tables.keys?.length, 99, 'expected 99 keyboard rows');
  assert.equal(keys.length, 99);
  const expected = new Map(keys.map((k) => [String(k.key_index), k]));
  for (const [name, code, index, light, fn, ...rest] of tables.keys) {
    const k = expected.get(index);
    assert(k, 'missing, shifted or repeated key index ' + index);
    const label = k.name.replaceAll('&apos;', "'").replaceAll('&quot;', '"').replaceAll('&amp;', '&');
    assert.deepEqual(
      [name, code.toLowerCase(), light, fn, ...rest],
      [label, '0x' + k.code.toString(16).padStart(2, '0'), String(k.light_index), String(k.fnlayer_disable)],
      'key ' + index,
    );
    expected.delete(index);
  }
  assert.equal(expected.size, 0);
  assert.deepEqual(
    tables.modes?.map(([code, name]) => [code, name]),
    modes.map(([name], i) => [String(i), name]),
  );
}

(async () => {
  const md = fs.readFileSync(base + '.md', 'utf8'),
    html = fs.readFileSync(base + '.html', 'utf8');
  checkDocument(md, html);
  assert.throws(() => checkDocument(md + ' changed', html), /differs/);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_BIN });
  try {
    const page = await browser.newPage();
    await page.route('**/*', (route) => route.abort());
    validate(await readTables(page, html));
    // The historic escaped pipe produced a shifted row even in freshly generated HTML.
    const broken = md.replace('&#92;&#124;', String.raw`\\|`);
    assert.notEqual(broken, md);
    const badTables = await readTables(page, renderProtocol(broken));
    assert.throws(() => validate(badTables), /key index/);
    console.log('PASS: protocol freshness, anchors, 99 keys, 20 light modes and the escaped pipe regression');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
