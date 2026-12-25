/* The desktop version comes from Tauri's build metadata, not a duplicated
   front-end constant. Browser preview deliberately identifies itself. */
const titleVersion = document.querySelector('#window-version');
const content = document.querySelector('#content');
let versionText = window.__TAURI__ ? '版本未知' : '浏览器预览';

function renderVersion() {
  if (titleVersion.textContent !== versionText) titleVersion.textContent = versionText;
  titleVersion.setAttribute('aria-label', `应用版本：${versionText}`);
  const settingsVersion = document.querySelector('#app-version');
  if (settingsVersion && settingsVersion.textContent !== versionText)
    settingsVersion.textContent = versionText;
}

// The app redraws its content when switching sections or refreshing device
// state; keep its version field in sync without depending on that renderer.
if (content) new MutationObserver(renderVersion).observe(content, { childList: true, subtree: true });
renderVersion();
export const appVersion = window.__TAURI__
  ? Promise.resolve()
      .then(() => {
        const getVersion = window.__TAURI__?.app?.getVersion;
        if (typeof getVersion !== 'function') throw new Error('app.getVersion unavailable');
        return getVersion();
      })
      .then((version) => {
        if (
          typeof version !== 'string' ||
          !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)
        )
          throw new Error('invalid version');
        versionText = `v${version}`;
        renderVersion();
        return version;
      })
      .catch(() => {
        versionText = '版本未知';
        renderVersion();
        return null;
      })
  : Promise.resolve(null);
