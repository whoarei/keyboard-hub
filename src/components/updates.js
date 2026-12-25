import { $, esc, icon, toast } from './common.js';
import { appVersion } from '../version.js';

const KEY = 'keyboardHub.updates.v1';
const DAY = 86400000;
const mb = (n) => (n / 1048576).toFixed(2) + ' MB';
const button = (action, text, style = 'subtle-button') =>
  `<button type="button" data-update="${action}" class="${style}">${text}</button>`;

function preferences() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {
    // A damaged preference must not prevent loading keyboard profiles.
  }
  return {};
}

const headings = {
  available: '发现新版本',
  downloading: '正在下载更新',
  ready: '更新已准备就绪',
  installing: '正在启动安装程序',
  failed: '下载未完成',
  previous: '上次更新未完成',
  history: '更新内容',
};

// The dialog lives outside #content so navigation and device polls keep the
// same native download, progress channel and pending confirmation.
export class Updates {
  prefs = preferences();
  phase = 'idle';
  message = '';
  dialog = $('#update-dialog');
  notice = $('#update-notice');
  badge = $('#window-version');
  bridge = window.__TAURI__?.core;

  constructor(workspace) {
    this.w = workspace;
    this.badge.onclick = () => this.show();
    this.dialog.oncancel = (e) => {
      if (this.phase === 'installing') e.preventDefault();
    };
    this.dialog.onclick = (e) => {
      const action = e.target.closest('[data-update]')?.dataset.update;
      if (action === 'dismiss') this.dialog.close();
      if (action === 'skip') this.skip();
      if (action === 'download') void this.download();
      if (action === 'cancel') void this.cancel();
      if (action === 'install') void this.install();
      if (action === 'check') {
        this.dialog.close();
        void this.check();
      }
      if (action === 'manual')
        this.bridge.invoke('open_update_page').catch(() => {
          $('#update-error').textContent = '请在浏览器访问 github.com/whoarei/keyboard-hub/releases/latest';
        });
    };
  }

  save(changes) {
    try {
      const next = { ...this.prefs, ...changes };
      localStorage.setItem(KEY, JSON.stringify(next));
      this.prefs = next;
      return true;
    } catch {
      return false;
    }
  }

  async start() {
    this.version = await appVersion;
    if (!this.version || !this.bridge?.Channel || !this.bridge.invoke) return;
    this.phase = 'loading';
    this.refresh();
    const pending = this.prefs.installing;
    if (pending?.version) {
      this.save({ installing: null });
      this.release = pending;
      this.phase = this.version === pending.version ? 'history' : 'previous';
      this.refresh();
      this.notify(
        this.phase === 'history'
          ? `已成功更新至 v${this.version} · 查看更新内容`
          : '上次更新未完成 · 查看详情',
      );
      return;
    }
    this.release = await this.bridge.invoke('restore_update').catch(() => null);
    this.phase = this.release ? 'ready' : 'idle';
    this.refresh();
    const elapsed = Date.now() - (this.prefs.attempt || 0);
    if (this.prefs.auto !== false && (elapsed < 0 || elapsed >= DAY)) await this.check(true);
    if (this.phase === 'ready') this.notify('更新已准备就绪 · 查看详情');
  }

  bindSettings() {
    $('#update-check').onclick = () => this.show();
    $('#update-auto').onchange = (e) => {
      if (!this.save({ auto: e.target.checked })) {
        e.target.checked = this.prefs.auto !== false;
        toast('自动检查设置保存失败，请检查本地存储');
      }
    };
    this.refresh();
  }

  refresh() {
    const enabled = !!(this.version && this.bridge?.Channel && this.bridge.invoke);
    const busy = ['loading', 'checking', 'installing'].includes(this.phase);
    const hasUpdate = !!this.release && this.phase !== 'history';
    this.badge.classList.toggle('has-update', hasUpdate);
    this.badge.disabled = !enabled || busy;
    this.badge.title = enabled ? (hasUpdate ? '查看应用更新' : '检查应用更新') : '应用版本';
    const check = $('#update-check');
    if (!check) return;
    const auto = $('#update-auto');
    auto.checked = this.prefs.auto !== false;
    auto.disabled = !enabled;
    check.disabled = !enabled || busy;
    check.textContent = hasUpdate ? (this.phase === 'downloading' ? '查看进度' : '查看更新') : '检查更新';
    const status = {
      loading: '正在检查本地更新包…',
      checking: '正在检查更新…',
      available: `发现新版本 v${this.release?.version}`,
      ready: '更新已准备就绪',
      downloading: '正在下载更新…',
      installing: '正在启动安装程序…',
      failed: '更新下载失败',
      previous: '上次更新未完成',
      history: '更新成功',
      current: '当前已是最新版本',
      error: '检查失败，请确认网络后重试',
    };
    $('#update-status').textContent = enabled
      ? status[this.phase] || '仅接收正式版本'
      : '请在桌面应用中检查更新';
    $('#update-time').textContent = this.prefs.checked
      ? '上次检查  ' + new Date(this.prefs.checked).toLocaleString('zh-CN', { hour12: false })
      : '';
  }

  notify(text) {
    this.notice.textContent = text;
    this.notice.hidden = false;
    this.notice.onclick = () => this.show(true);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => (this.notice.hidden = true), 8000);
  }

  async check(automatic = false) {
    this.notice.hidden = true;
    const saved = this.phase === 'ready' && this.release;
    this.release = null;
    this.message = '';
    this.phase = 'checking';
    this.refresh();
    this.save({ attempt: Date.now() });
    try {
      const result = await this.bridge.invoke('check_for_update');
      this.save({ checked: Date.now() });
      if (result && (!automatic || this.prefs.skipped !== result.version)) {
        this.release = result;
        this.phase = result.ready ? 'ready' : 'available';
        if (!automatic) this.show();
        else if (!result.ready) this.notify(`发现新版本 v${result.version} · 查看更新`);
      } else {
        this.phase = result ? 'idle' : 'current';
        if (!automatic) toast('当前已是最新版本');
      }
    } catch {
      if (saved) {
        this.release = saved;
        this.phase = 'ready';
      } else this.phase = automatic ? 'idle' : 'error';
      if (!automatic) toast('检查更新失败，请检查网络后重试');
    }
    this.refresh();
  }

  show(fromNotice = false) {
    if (this.w.recorder.active) return toast('请先停止宏录制，再查看更新');
    this.notice.hidden = true;
    if (!this.release || (this.phase === 'history' && !fromNotice)) return this.check();
    this.renderDialog();
    this.dialog.showModal();
  }

  skip() {
    if (!this.save({ skipped: this.release.version })) {
      $('#update-error').textContent = '无法保存跳过设置，请检查本地存储';
      return;
    }
    this.dialog.close();
    this.phase = 'idle';
    this.release = null;
    this.refresh();
  }

  renderDialog() {
    const { version, notes, size } = this.release;
    const dismiss = (text) => button('dismiss', text);
    const manual = button('manual', '手动下载');
    const primary = (action, label) => button(action, label, 'primary-button');
    const actions = {
      available:
        button('skip', '跳过此版本', 'update-link') + dismiss('稍后提醒') + primary('download', '立即下载'),
      downloading: button('cancel', '取消下载') + primary('dismiss', '后台下载'),
      ready:
        (this.message ? manual : button('check', '重新检查', 'update-link')) +
        dismiss('稍后安装') +
        primary('install', '立即重启并更新'),
      installing: '',
      failed: manual + dismiss('稍后重试') + primary('download', '重新下载'),
      previous: manual + dismiss('关闭') + primary('check', '重新检查'),
      history: primary('dismiss', '知道了'),
    };
    const progress = this.phase === 'downloading';
    const ready = this.phase === 'ready';
    this.dialog.innerHTML = /* HTML */ `
      <div class="update-row">
        <div class="eyebrow">KEYBOARD HUB / UPDATE</div>
        ${this.phase === 'installing' ? '' : button('dismiss', '×', 'update-close')}
      </div>
      <h2 id="update-title">${headings[this.phase]}</h2>
      <div class="update-version">
        ${this.phase === 'history' ? '' : `v${esc(this.version)} <span>→</span>`}
        <strong>v${esc(version)}</strong>
        <small>Windows x64 · ${mb(size)}</small>
      </div>
      ${progress
        ? `<progress id="update-progress" max="100"></progress><div class="update-row" id="update-speed"></div>`
        : ''}
      ${['available', 'history'].includes(this.phase)
        ? `<div class="update-notes">${esc(notes || '此版本未提供更新说明。')}</div>`
        : ''}
      ${ready ? `<p>安装包已通过签名校验。更新将关闭并重新打开 Keyboard Hub，保留本地方案和宏。</p>` : ''}
      ${ready && this.cached === false ? '<p>本机未能缓存安装包，退出后需重新下载。</p>' : ''}
      <div id="update-error" role="alert">${esc(this.message)}</div>
      <div class="update-actions">${actions[this.phase]}</div>
    `;
    $('.update-close', this.dialog)?.setAttribute('aria-label', '关闭');
    if (progress) this.renderProgress();
  }

  renderProgress() {
    const { downloaded, total } = this.progress;
    const percent = Math.min(100, Math.floor((downloaded * 100) / total));
    $('#update-progress').value = percent;
    $('#update-speed').innerHTML =
      `<span>${mb(downloaded)} / ${mb(total)} · ${Math.round(downloaded / Math.max(0.1, (performance.now() - this.started) / 1000) / 1024)} KB/s</span><b>${percent}%</b>`;
  }

  async download() {
    this.phase = 'downloading';
    this.message = '';
    this.started = performance.now();
    this.progress = { downloaded: 0, total: this.release.size };
    this.renderDialog();
    this.refresh();
    const progress = new this.bridge.Channel();
    progress.onmessage = (value) => {
      if (this.phase !== 'downloading') return;
      this.progress = value;
      if (this.dialog.open) this.renderProgress();
    };
    try {
      this.cached = await this.bridge.invoke('download_update', { version: this.release.version, progress });
      this.phase = 'ready';
    } catch (error) {
      if (error === 'cancelled') {
        this.phase = 'available';
        this.dialog.close();
        toast('已取消下载');
      } else {
        this.phase = 'failed';
        this.message =
          error === 'signature' || error === 'size'
            ? '安装包校验失败，已阻止安装。请重新下载。'
            : '下载失败，请检查网络连接后重试。';
      }
    }
    this.refresh();
    if (this.dialog.open) this.renderDialog();
    else if (this.phase !== 'available') this.notify(headings[this.phase] + ' · 查看详情');
  }

  async cancel() {
    try {
      await this.bridge.invoke('cancel_update');
    } catch {
      $('#update-error').textContent = '取消失败，请重试。';
    }
  }

  async install() {
    const w = this.w;
    this.message = '';
    if (w.sync.busy) this.message = '正在同步键盘，请等待写入结束。';
    else if (w.recorder.active) this.message = '请先停止录制。';
    else if (w.profileExporting) this.message = '请先完成方案导出。';
    else if (!w.store.checkCurrent() || w.store.problem || !w.store.save()) {
      this.message = w.store.problem;
      w.updateStatus();
    } else if (!this.save({ installing: this.release })) {
      this.message = '无法保存更新状态，请检查本地存储。';
    }
    if (this.message) {
      $('#update-error').textContent = this.message;
      return;
    }
    this.phase = 'installing';
    this.renderDialog();
    this.refresh();
    try {
      await this.bridge.invoke('install_update', { version: this.release.version });
    } catch (error) {
      this.save({ installing: null });
      this.phase = 'ready';
      this.message =
        error === 'busy' ? '键盘写入尚未结束，请稍后重试。' : '安装程序启动失败，请重试或手动下载。';
      this.renderDialog();
      this.refresh();
    }
  }
}
