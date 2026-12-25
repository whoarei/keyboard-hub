// Loaded only by the isolated copy through the tests' PLAYWRIGHT_MODULE hook.
// Snapshot each document before navigation or disposal, including short-lived
// contexts used for failure simulations. Count hits per script, not per reload.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { createCoverageMap } = require('istanbul-lib-coverage');
const map = createCoverageMap({});
const pages = new WeakSet(),
  contexts = new WeakSet();
async function capture(page) {
  if (page.isClosed() || !page.url().startsWith('http')) return;
  const values = await page.evaluate(() => globalThis.__coverage__ || null);
  if (values) map.merge(values);
}
async function wrapPage(page) {
  if (pages.has(page)) return page;
  pages.add(page);
  // Also flush when application code itself navigates, e.g. conflict recovery.
  await page.exposeFunction('__khCoverage', (data) => {
    map.merge(data);
  });
  await page.addInitScript(() =>
    window.addEventListener('pagehide', () => {
      if (globalThis.__coverage__) void window.__khCoverage(globalThis.__coverage__);
    }),
  );
  for (const method of ['goto', 'reload', 'close']) {
    const original = page[method].bind(page);
    page[method] = async (...args) => {
      await capture(page);
      return original(...args);
    };
  }
  return page;
}
function wrapContext(context) {
  if (contexts.has(context)) return context;
  contexts.add(context);
  const open = context.newPage.bind(context),
    close = context.close.bind(context);
  context.newPage = async (...args) => wrapPage(await open(...args));
  context.close = async (...args) => {
    for (const page of context.pages()) await capture(page);
    return close(...args);
  };
  return context;
}
module.exports = {
  chromium: {
    launch: async (options) => {
      const browser = await chromium.launch(options);
      const create = browser.newContext.bind(browser),
        open = browser.newPage.bind(browser),
        close = browser.close.bind(browser);
      browser.newContext = async (...args) => wrapContext(await create(...args));
      browser.newPage = async (...args) => wrapPage(await open(...args));
      browser.close = async (...args) => {
        for (const context of browser.contexts()) for (const page of context.pages()) await capture(page);
        if (globalThis.__coverage__) map.merge(globalThis.__coverage__);
        fs.writeFileSync(
          path.join(process.env.KH_COV_DATA, path.basename(process.argv[1]) + '.json'),
          JSON.stringify(map),
        );
        return close(...args);
      };
      return browser;
    },
  },
};
