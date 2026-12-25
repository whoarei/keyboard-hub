import { $, esc, icon, header, toast, safeNote } from '../components/common.js';
import { previewMarkup } from '../components/keyboard.js';
import { keyDescription, canEditKey, isKeyboardTarget } from '../domain/keymap.js';
export function render(w) {
  const { keys, selected, layer } = w;
  const p = w.profile,
    k = keys.find((x) => x.key_index === selected) || keys[0],
    m = p.mapping[layer][selected] || { type: '默认功能', value: '' };
  const types = ['默认功能', '禁用按键', '键盘按键', '宏定义', '鼠标功能', '多媒体', 'Windows 快捷方式'];
  return /* HTML */ `
    ${header(w, '按键映射', '把顺手的动作，放在触手可及的地方。', 'MADE FOR YOUR FLOW / 02')}
    <div class="layout">
      <div>
        ${previewMarkup(w, '选择要编辑的按键', 'KEY MAPPING', 'KEYBOARD VIEW')}
        <div class="section-title">
          <div>
            <h2>按键层</h2>
            <p>分别为基础层和 Fn 组合层设置功能。</p>
          </div>
          <div class="tabs">
            <button data-layer="top" class="${layer === 'top' ? 'active' : ''}">基础层</button>
            <button data-layer="fn" class="${layer === 'fn' ? 'active' : ''}">Fn 层</button>
          </div>
        </div>
        <div class="soft-note">
          ${icon('info')}
          <span>带绿点的按键包含自定义映射。Fn 层灰显的键在原配置中不可编辑。</span>
        </div>
      </div>
      <aside class="panel control-panel">
        <div class="control-header">
          <div>
            <h2>按键设置</h2>
            <p>选择键盘上的按键开始</p>
          </div>
          <span class="tiny-badge">${layer === 'top' ? 'TOP' : 'FN'} LAYER</span>
        </div>
        <div class="key-readout">
          <small>当前选中</small>
          <strong>${esc(keyDescription(k))}</strong>
          <span>
            KEY ${k.key_index} &nbsp; / &nbsp; HID 0x${k.code.toString(16).toUpperCase().padStart(2, '0')}
          </span>
        </div>
        ${!canEditKey(k, layer)
          ? /* HTML */ `
              <div class="soft-note warning">
                ${k.key_index === 96 ? 'Fn 键本身不可重映射。' : '此按键在原软件中不可设置 Fn 层功能。'}
              </div>
              ${Object.hasOwn(p.mapping[layer], selected)
                ? /* HTML */ `
                    <p class="sync-hint">旧草稿中有一项${esc(m.type)}。清除后，其他按键和宏仍会保留。</p>
                    <button class="subtle-button" id="reset-mapping">清除旧绑定</button>
                  `
                : ''}
            `
          : /* HTML */ `
              <div class="field">
                <label for="mapping-type">功能类型</label>
                <select id="mapping-type">
                  ${types
                    .map(
                      (t) => /* HTML */ `
                        <option ${m.type === t ? 'selected' : ''}>${t}</option>
                      `,
                    )
                    .join('')}
                </select>
              </div>
              ${mappingValue(m, p, keys)}
              <div class="actions-row">
                <button class="subtle-button" id="reset-mapping">恢复默认</button>
              </div>
            `}
        <div class="divider"></div>
        ${keymapControls(w)}${safeNote()}
      </aside>
    </div>
  `;
}
function mappingValue(m, p, keys) {
  if (['默认功能', '禁用按键'].includes(m.type)) return '';
  if (m.type === '宏定义')
    return /* HTML */ `
      <div class="field">
        <label for="mapping-value">选择宏</label>
        <select id="mapping-value">
          <option value="">请选择宏</option>
          ${p.macros
            .map(
              (x, index) => /* HTML */ `
                <option value="${esc(x.id)}" ${m.value === x.id ? 'selected' : ''}>
                  ${esc(x.name)}（槽 ${index}）
                </option>
              `,
            )
            .join('')}
        </select>
      </div>
    `;
  const options =
    m.type === '鼠标功能'
      ? ['左键单击', '中键单击', '右键单击', '双击', '向上滚动', '向下滚动', '鼠标按钮4', '鼠标按钮5']
      : m.type === '多媒体'
        ? ['播放/暂停', '停止', '上一首', '下一首', '音量 +', '音量 -', '静音']
        : m.type === 'Windows 快捷方式'
          ? ['显示桌面', '我的电脑', '锁定计算机', '关闭窗口', '切换窗口', '注销', '睡眠', '关机', '重启']
          : null;
  if (options)
    return /* HTML */ `
      <div class="field">
        <label for="mapping-value">功能</label>
        <select id="mapping-value">
          <option value="">请选择</option>
          ${options
            .map(
              (o) => /* HTML */ `
                <option ${m.value === o ? 'selected' : ''}>${o}</option>
              `,
            )
            .join('')}
        </select>
      </div>
    `;
  return /* HTML */ `
    <div class="field">
      <label for="mapping-value">目标按键</label>
      <select id="mapping-value">
        <option value="">请选择</option>
        ${keys
          .filter(isKeyboardTarget)
          .map(
            (k) => /* HTML */ `
              <option value="${k.code}" ${String(m.value) === String(k.code) ? 'selected' : ''}>
                ${esc(keyDescription(k))} · 0x${k.code.toString(16).toUpperCase().padStart(2, '0')}
              </option>
            `,
          )
          .join('')}
      </select>
    </div>
  `;
}

function keymapControls(w) {
  const observedMapping =
    '已实测 F12→A 可输出 a；提交空基础层映射表后，F12 不再输出 a。其他组合及设备配置读回尚未验证。';
  const draft = w.sync.draft('keys'),
    reason = w.sync.reason('keys', draft);
  const keymapBusy = w.sync.writing('keys'),
    keymapOutcome = w.sync.results.keys;
  return /* HTML */ `
    <div class="soft-note warning keymap-warning">
      ${icon('info')}
      <span>
        <b>替换基础层整张映射表</b>
        将写入当前方案中的普通键盘映射。未列出的基础层按键恢复默认，设备已有的其他基础层映射无法保留或读取。
        Fn 层和宏不会写入。 ${observedMapping}
        如需保留现有映射，请先另行记录。本应用无法读出或备份设备中的现有映射。
      </span>
    </div>
    ${draft.errors.length
      ? /* HTML */ `
          <div class="keymap-errors" role="alert">
            <b>以下项目不能同步，请修改或恢复默认：</b>
            <ul>
              ${draft.errors
                .map(
                  (e) => /* HTML */ `
                    <li>${esc(e)}</li>
                  `,
                )
                .join('')}
            </ul>
          </div>
        `
      : ''}
    <button class="subtle-button keymap-sync" id="keymap-sync" ${reason ? 'disabled' : ''}>
      ${keymapBusy ? '正在替换…' : '检查并替换基础层'}
    </button>
    <p class="sync-hint" id="keymap-hint">
      ${esc(reason || `当前有 ${draft.items.length} 项普通映射；确认前会再次展示写入范围。`)}
    </p>
    <p class="sync-result" id="keymap-result" role="status" aria-live="polite">${esc(keymapOutcome || '')}</p>
    <dialog id="keymap-review" aria-labelledby="keymap-review-title">
      <form method="dialog" class="keymap-review-content">
        <h2 id="keymap-review-title">确认替换基础层？</h2>
        <p>
          这会覆盖设备的基础层整张映射表。下列项目之外的基础层按键将恢复默认，设备原有映射不能读取或保留。Fn
          层和宏不会写入。
        </p>
        <p>
          <b>当前方案：${esc(w.profile.name)}</b>
          · ${draft.items.length} 项普通映射
        </p>
        ${draft.items.length
          ? /* HTML */ `
              <ul class="keymap-review-list">
                ${draft.items
                  .map(
                    (x) => /* HTML */ `
                      <li>
                        ${esc(x.label)} → ${esc(x.target)}
                        <small>
                          （来源键 ${x.keyIndex}，目标 HID
                          0x${x.usage.toString(16).toUpperCase().padStart(2, '0')}）
                        </small>
                      </li>
                    `,
                  )
                  .join('')}
              </ul>
            `
          : '<p>当前没有自定义映射：执行后整个基础层将恢复默认。</p>'}
        <div class="actions-row">
          <button type="button" class="subtle-button" id="keymap-review-cancel">取消</button>
          <button type="button" class="primary-button" id="keymap-review-confirm">确认替换基础层</button>
        </div>
      </form>
    </dialog>
  `;
}

export function bind(w) {
  const { layer, selected, sync } = w;
  document.querySelectorAll('[data-layer]').forEach((el) =>
    el.addEventListener('click', () => {
      w.layer = el.dataset.layer;
      sync.invalidate();
      w.render();
    }),
  );
  $('#mapping-type')?.addEventListener('change', (e) => {
    if (e.target.value === '默认功能') delete w.profile.mapping[layer][selected];
    else w.profile.mapping[layer][selected] = { type: e.target.value, value: '' };
    w.save();
    w.render();
  });
  $('#mapping-value')?.addEventListener('change', (e) => {
    const m = w.profile.mapping[layer][selected];
    if (m) {
      m.value = e.target.value;
      const saved = w.save();
      w.render();
      if (saved) toast('按键草稿已保存');
    }
  });
  $('#reset-mapping')?.addEventListener('click', () => {
    delete w.profile.mapping[layer][selected];
    const saved = w.save();
    w.render();
    if (saved) toast('已恢复此按键的默认草稿');
  });

  const review = $('#keymap-review');
  $('#keymap-sync').addEventListener('click', () => {
    const draft = sync.draft('keys');
    const reason = sync.reason('keys', draft);
    if (reason) {
      toast(reason);
      return;
    }
    sync.beginReview('keys', draft);
    review.showModal();
  });
  review.addEventListener('cancel', () => sync.cancelReview());
  $('#keymap-review-cancel').addEventListener('click', () => {
    sync.cancelReview();
    review.close();
  });
  $('#keymap-review-confirm').addEventListener('click', () => {
    review.close();
    void sync.submit('keys');
  });
}
