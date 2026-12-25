import { $, esc, icon, header } from '../components/common.js';
export function render(w) {
  const device = w.sync.device;
  const status = device || {};
  const desktop = !!window.__TAURI__?.core?.invoke;
  const connectionHelp = !status.connected
    ? desktop
      ? '本程序目前仅支持 USB 有线配置。请确认键盘处于有线模式，并检查数据线两端和电脑 USB 数据接口。'
      : '浏览器预览无法检测 USB 设备，请打开桌面应用。'
    : '';
  return /* HTML */ `
    ${header(w, '设备设置', '一切尽在掌握，安心专注每一次按下。', 'YOUR DEVICE / 05')}
    <div class="settings-grid">
      <section class="panel settings-card">
        <div class="eyebrow">DEVICE INFORMATION</div>
        <h2>设备信息</h2>
        <p>通过系统 HID 接口只读检测设备状态。</p>
        <div class="info-row">
          <span>连接状态</span>
          <strong>${status.connected ? '已连接' : '未连接'}</strong>
        </div>
        <div class="info-row">
          <span>检测结果</span>
          <strong id="device-status-message">${esc(status.message || '等待检测')}</strong>
        </div>
        ${connectionHelp
          ? /* HTML */ `
              <div class="soft-note warning device-connection-help">
                ${icon('info')}
                <span>${esc(connectionHelp)}</span>
              </div>
            `
          : ''}
        <div class="info-row">
          <span>设备名称</span>
          <strong>${esc(status.product || 'Gaming Keyboard')}</strong>
        </div>
        <div class="info-row">
          <span>VID / PID</span>
          <strong>${esc(status.vendor_id || '05AC')} / ${esc(status.product_id || '024F')}</strong>
        </div>
        <div class="info-row">
          <span>制造商</span>
          <strong>${esc(status.manufacturer || '—')}</strong>
        </div>
        <div class="info-row">
          <span>设备版本</span>
          <strong>${esc(status.version || '—')}</strong>
        </div>
        <div class="info-row">
          <span>Feature 报告长度</span>
          <strong>${status.feature_report_length ? `${esc(status.feature_report_length)} 字节` : '—'}</strong>
        </div>
        <button id="refresh-settings" class="subtle-button" style="margin-top:12px">重新检测设备</button>
      </section>
      <div class="settings-stack">
        <section class="panel settings-card update-card">
          <div class="eyebrow">APP UPDATES</div>
          <div class="update-row">
            <h2>应用更新</h2>
            <strong id="app-version">版本未知</strong>
          </div>
          <div class="update-row update-check">
            <div>
              <div id="update-status" role="status"></div>
              <small id="update-time"></small>
            </div>
            <button type="button" id="update-check" class="subtle-button">检查更新</button>
          </div>
          <label class="update-row update-auto">
            启动时自动检查更新
            <input type="checkbox" role="switch" id="update-auto" />
          </label>
        </section>
        <section class="panel settings-card">
          <div class="eyebrow">ABOUT THIS WORKSPACE</div>
          <h2>关于配置同步</h2>
          <p>
            设备通过 HID
            查询识别。灯效同步会写入所列灯效参数；基础层普通键盘映射可整层替换；宏可与基础层整表同步；逐键灯光仍保存在本机。
          </p>
          <div class="soft-note warning">
            ${icon('info')}
            <span>
              <b>同步会覆盖设备设置。</b>
              灯效同步写入整组灯效参数；基础层映射同步替换整层。宏同步会替换宏表和基础层；Fn
              层和逐键灯光尚不可直接同步。预览显示的是本地草稿。
            </span>
          </div>
          <div class="info-row" style="margin-top:16px">
            <span>数据位置</span>
            <strong>本机应用存储</strong>
          </div>
          <div class="info-row">
            <span>方案格式</span>
            <strong>Keyboard Hub JSON</strong>
          </div>
        </section>
      </div>
    </div>
  `;
}

export function bind(w) {
  w.updates.bindSettings();
  $('#refresh-settings').addEventListener('click', () => w.sync.refresh());
}
