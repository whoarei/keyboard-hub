import { $, icon, toast } from './components/common.js';
import { updateStatus, dismissReview } from './components/status.js';
import { loadProfiles, STORAGE } from './stores/profiles.js';
import { SyncSession } from './stores/sync.js';
import { Updates } from './components/updates.js';
import { Recorder } from './domain/recorder.js';
import * as light from './views/lighting.js';
import * as keys from './views/keymap.js';
import * as macro from './views/macros.js';
import * as profiles from './views/profiles.js';
import * as settings from './views/settings.js';

const views = { light, keys, macro, profiles, settings };
const navs = [
  ['light', '灯光工坊', 'LIGHTING'],
  ['keys', '按键映射', 'KEY MAPPING'],
  ['macro', '宏管理器', 'MACROS'],
  ['profiles', '配置方案', 'PROFILES'],
  ['settings', '设备设置', 'SETTINGS'],
];

async function loadLayout() {
  const response = await fetch('./keyboard-layout.json');
  if (!response.ok) throw Error('无法加载键盘布局');
  const layout = await response.json();
  if (!Array.isArray(layout) || !layout.length) throw Error('键盘布局为空');
  return layout;
}

function createWorkspace(layout, store) {
  const w = {
    store,
    state: store.state,
    keys: layout,
    recorder: new Recorder(),
    page: 'light',
    selected: 1,
    layer: 'top',
    macroId: null,
    mouseButton: '左键',
    profileExporting: false,
    exportNotice: null,
    get profile() {
      return w.state.profiles.find((p) => p.id === w.state.activeId) || w.state.profiles[0];
    },
    notify: toast,
    dismissReview,
    updateStatus() {
      updateStatus(w);
    },
    save() {
      w.sync.invalidate();
      const saved = w.store.save();
      if (!saved) toast(w.store.problem);
      w.updateStatus();
      return saved;
    },
    render() {
      const page = w.page;
      $('#nav').innerHTML = navs
        .map(
          ([id, label]) => /* HTML */ `
            <button class="nav-item ${page === id ? 'active' : ''}" data-page="${id}">
              ${icon(id)}
              <span>${label}</span>
            </button>
          `,
        )
        .join('');
      $('#crumb-title').textContent = navs.find((n) => n[0] === page)?.[1] || '';
      const view = views[page];
      $('#content').innerHTML = view.render(w);
      $('#profile-select').addEventListener('change', (e) => {
        w.stopRecording('切换方案，录制已停止');
        w.state.activeId = e.target.value;
        w.macroId = null;
        w.save();
        w.render();
      });
      view.bind(w);
      w.updateStatus();
    },
  };
  w.sync = new SyncSession(w);
  w.updates = new Updates(w);
  return w;
}

function bindShell(w) {
  macro.bindRecording(w);
  profiles.bindImport(w);
  $('#nav').addEventListener('click', (e) => {
    const button = e.target.closest('[data-page]');
    if (!button) return;
    w.stopRecording('切换页面，录制已停止');
    w.page = button.dataset.page;
    w.render();
  });
  $('#content').addEventListener('click', (e) => {
    const key = e.target.closest('[data-key]');
    if (!key) return;
    w.selected = Number(key.dataset.key);
    w.render();
  });
  $('#refresh').innerHTML = icon('refresh');
  $('#refresh').addEventListener('click', async () => {
    await w.sync.refresh();
    toast(w.sync.device?.connected ? '已检测到键盘' : w.sync.device?.message || '未检测到键盘');
  });
  $('#sync').addEventListener('click', () => w.sync.submit('light'));
  $('#retry-save').addEventListener('click', () => {
    if (w.store.conflict) {
      if (confirm('重新加载会放弃本窗口尚未保存的修改。确认已导出需要的方案？')) location.reload();
      return;
    }
    if (w.store.needsReview) w.store.acceptRecovery();
    else w.save();
    w.updateStatus();
  });
  window.addEventListener('storage', (e) => {
    if ((e.key === STORAGE || e.key === null) && !w.store.checkCurrent()) {
      w.sync.invalidate();
      w.updateStatus();
    }
  });
}

let workspace;
try {
  const layout = await loadLayout();
  workspace = createWorkspace(layout, loadProfiles(layout));
  bindShell(workspace);
  workspace.render();
  void workspace.sync.monitor();
  void workspace.updates.start();
} catch (error) {
  $('#content').textContent = '启动失败。' + error.message;
}
