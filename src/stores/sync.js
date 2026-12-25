import {
  connectionKey,
  sendWrite,
  explainFailure,
  pendingCommand,
  isWriting,
  statusRequest,
} from '../services/device.js';
import { macroPreviewDraft, macroSyncRequest } from '../domain/macros.js';
import { keymapDraft } from '../domain/keymap.js';
import { lightingIssue, lightingRequest } from '../domain/lighting.js';

const operations = {
  light: {
    command: 'apply_lighting',
    action: '使用灯效同步',
    busy: '正在发送灯效设置…',
    failed: '同步失败',
    success: '灯效命令已获设备确认，尚未读回验证。',
  },
  keys: {
    command: 'replace_top_keymap',
    action: '替换基础层',
    busy: '正在替换基础层映射…',
    failed: '替换失败',
    success: '基础层命令已获设备确认，尚未读回验证。',
  },
  macro: {
    command: 'sync_macros',
    action: '同步宏',
    busy: '正在写入宏表与基础层…',
    failed: '宏同步失败',
    success: '宏表和基础层命令已获设备确认，尚未读回或验证实体按键执行。',
  },
};
const priorMacro = '先前宏写入已获设备确认，但设备或草稿状态已变化，请检查键盘；尚未读回或验证实体按键执行。';

export class SyncSession {
  device = null;
  checking = false;
  results = { light: '', keys: '', macro: '' };
  #epoch = 0;
  #review = null;
  #macroConfirmed = false;
  #lastFailure = null;
  #workspace;

  constructor(workspace) {
    this.#workspace = workspace;
  }
  get busy() {
    return isWriting();
  }
  writing(kind) {
    return pendingCommand() === operations[kind].command;
  }
  invalidateMacro() {
    if (this.#macroConfirmed) this.results.macro = priorMacro;
    this.#macroConfirmed = false;
  }
  invalidate({ keepFailure = false } = {}) {
    this.#epoch++;
    this.#review = null;
    // A failed write can invalidate its own handle. A subsequent rescan
    // must not erase the error before the user can read it.
    if (!keepFailure) this.#lastFailure = null;
    for (const kind of ['light', 'keys']) if (kind !== this.#lastFailure) this.results[kind] = '';
    this.invalidateMacro();
    this.#workspace.dismissReview();
  }
  draft(kind) {
    const { profile, keys } = this.#workspace;
    if (kind === 'macro') return macroPreviewDraft(profile, keys);
    if (kind === 'keys') return keymapDraft(profile, keys);
    return profile.light;
  }
  reason(kind, draft) {
    const w = this.#workspace;
    if (kind === 'macro' && w.recorder.active) return '请先停止录制';
    if (this.busy) return '正在与键盘通信';
    if (this.checking) return '正在检测设备';
    if (!window.__TAURI__?.core?.invoke) return '请在桌面应用中' + operations[kind].action;
    if (!this.device?.connected) return '请先使用 USB 有线连接并检测键盘';
    if (!Number.isInteger(this.device.connection_id) || this.device.connection_id <= 0)
      return '请重新检测设备';
    if (w.store.problem) return w.store.problem;
    if (kind === 'light') return w.page === 'light' ? lightingIssue(w.profile.light) : '请在灯光工坊同步灯效';
    if (kind === 'keys' && (w.page !== 'keys' || w.layer !== 'top')) return '请切换到基础层进行替换';
    if (kind === 'macro' && w.page !== 'macro') return '请在宏管理器中同步';
    const { errors } = draft || this.draft(kind);
    if (errors.length)
      return '请先处理 ' + errors.length + (kind === 'macro' ? ' 项配置问题' : ' 项不支持的映射');
    return '';
  }

  #request(kind, draft) {
    switch (kind) {
      case 'light':
        return lightingRequest(draft);
      case 'keys':
        return { mappings: draft.items.map(({ keyIndex, usage }) => ({ keyIndex, usage })) };
      case 'macro':
        return macroSyncRequest(this.#workspace.profile, draft);
      default:
        throw Error('未知的同步类型');
    }
  }
  #signature(kind, request) {
    return JSON.stringify([
      kind,
      this.#epoch,
      this.device?.connection_id,
      this.#workspace.profile.id,
      request,
    ]);
  }
  beginReview(kind, draft) {
    this.#review = draft.errors.length ? null : this.#signature(kind, this.#request(kind, draft));
  }
  cancelReview() {
    this.#review = null;
  }
  reviewReason(kind, draft = this.draft(kind)) {
    const reason = this.reason(kind, draft);
    if (reason) return reason;
    return this.#review === this.#signature(kind, this.#request(kind, draft))
      ? ''
      : '方案已变化，请重新检查同步范围';
  }

  async submit(kind) {
    const w = this.#workspace;
    const draft = this.draft(kind);
    w.store.checkCurrent();
    const reason = kind === 'light' ? this.reason(kind, draft) : this.reviewReason(kind, draft);
    this.cancelReview();
    if (reason) {
      w.notify(reason);
      w.render();
      return;
    }
    const request = this.#request(kind, draft);
    const snapshot = this.#signature(kind, request);
    const op = operations[kind];
    if (kind === 'macro') {
      this.results.keys = '';
      this.#macroConfirmed = false;
    }
    if (kind === 'keys') this.invalidateMacro();
    this.#lastFailure = null;
    this.results[kind] = op.busy;
    try {
      const response = sendWrite(op.command, request, this.device.connection_id);
      w.render();
      await response;
      const latest = this.draft(kind);
      const same = !latest.errors?.length && this.#signature(kind, this.#request(kind, latest)) === snapshot;
      if (kind === 'macro') this.#macroConfirmed = same;
      this.results[kind] = same ? op.success : kind === 'macro' ? priorMacro : '';
      if (!document.hidden) w.notify(this.results[kind] || '设备状态或草稿已变化，请重新检测后确认同步结果');
    } catch (error) {
      this.#lastFailure = kind;
      this.results[kind] = explainFailure(op.failed, error, kind === 'macro');
      if (!document.hidden) w.notify(this.results[kind]);
    } finally {
      w.render();
      if (!document.hidden) void this.refresh();
    }
  }

  async refresh() {
    if (this.checking || this.busy) return;
    this.checking = true;
    const w = this.#workspace;
    w.updateStatus();
    try {
      const next = await statusRequest();
      if (this.device !== null && connectionKey(this.device) !== connectionKey(next))
        this.invalidate({ keepFailure: true });
      this.device = next;
    } catch (error) {
      this.invalidate({ keepFailure: true });
      this.device = { connected: false, message: String(error) };
    } finally {
      this.checking = false;
      w.updateStatus();
      if (w.page === 'settings') w.render();
    }
  }

  monitor() {
    if (window.__TAURI__?.core?.invoke) {
      setInterval(() => {
        if (!document.hidden) return this.refresh();
      }, 5000);
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          this.invalidate();
          this.#workspace.updateStatus();
        } else void this.refresh();
      });
    }
    return this.refresh();
  }
}
