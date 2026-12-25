import { isWriting } from './services/device.js';
const minimize = document.querySelector('#window-minimize');
const maximize = document.querySelector('#window-maximize');
const close = document.querySelector('#window-close');
const controls = [minimize, maximize, close];
const desktop = window.__TAURI__?.window;

function reportError(action, error) {
  const toast = document.querySelector('#toast');
  if (toast) {
    toast.textContent = `${action}失败：${String(error)}`;
    toast.classList.add('show');
    clearTimeout(reportError.timer);
    reportError.timer = setTimeout(() => toast.classList.remove('show'), 3000);
  }
}

if (desktop && typeof desktop.getCurrentWindow === 'function') {
  const appWindow = desktop.getCurrentWindow();
  let query = 0;
  async function updateMaximizeState() {
    const currentQuery = ++query;
    try {
      const isMaximized = await appWindow.isMaximized();
      if (currentQuery !== query) return;
      maximize.classList.toggle('is-maximized', isMaximized);
      const label = isMaximized ? '还原' : '最大化';
      maximize.setAttribute('aria-label', label);
      maximize.setAttribute('title', label);
    } catch (error) {
      reportError('读取窗口状态', error);
    }
  }
  minimize.addEventListener('click', async () => {
    try {
      await appWindow.minimize();
    } catch (error) {
      reportError('最小化', error);
    }
  });
  maximize.addEventListener('click', async () => {
    try {
      await appWindow.toggleMaximize();
      await updateMaximizeState();
    } catch (error) {
      reportError('切换窗口大小', error);
    }
  });
  close.addEventListener('click', async () => {
    if (isWriting()) {
      const toast = document.querySelector('#toast');
      if (toast) {
        toast.textContent = '正在同步，请稍候';
        toast.classList.add('show');
        clearTimeout(reportError.timer);
        reportError.timer = setTimeout(() => toast.classList.remove('show'), 3000);
      }
      return;
    }
    try {
      await appWindow.close();
    } catch (error) {
      reportError('关闭窗口', error);
    }
  });
  // Native resize (including snapping and double-clicking the drag region) is
  // reflected through a fresh window state query rather than assumed state.
  window.addEventListener('resize', updateMaximizeState);
  updateMaximizeState();
} else {
  // Browser preview has no native host window; controls are intentionally inert.
  for (const control of controls) {
    control.disabled = true;
    control.title = '仅桌面应用可用';
  }
}
