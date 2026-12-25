import { $, esc, icon, header, toast, safeNote } from '../components/common.js';
import { uid } from '../stores/profiles.js';
import { MAX_MACROS } from '../domain/macros.js';
import { MAX_MACRO_EVENTS } from '../domain/recorder.js';
function canAddMacroEvents(m, count) {
  if (m.events.length + count <= MAX_MACRO_EVENTS) return true;
  toast(`一个宏最多支持 ${MAX_MACRO_EVENTS} 个事件`);
  return false;
}
function eventRow(e, i, recording) {
  return /* HTML */ `
    <div class="event-row">
      <span class="event-num">${String(i + 1).padStart(2, '0')}</span>
      <strong>${esc(e.type === '延时' ? `${e.value} ms` : e.value)}</strong>
      <span class="event-type">${esc(e.type)}</span>
      <div class="event-buttons">
        <button data-event-up="${i}" ${recording ? 'disabled' : ''} title="上移">↑</button>
        <button data-event-down="${i}" ${recording ? 'disabled' : ''} title="下移">↓</button>
        <button data-event-delete="${i}" ${recording ? 'disabled' : ''} title="删除">×</button>
      </div>
    </div>
  `;
}
export function render(w) {
  const { recorder } = w;
  let p = w.profile;
  let m = p.macros.find((x) => x.id === w.macroId);
  if (!m && p.macros.length) {
    m = p.macros[0];
    w.macroId = m.id;
  }
  const visibleEvents = m ? recorder.eventsFor(m) : [];
  return /* HTML */ `
    ${header(w, '宏管理器', '把一连串动作，变成一次轻松按下。', 'CREATE YOUR SHORTCUT / 03')}
    <div class="macro-layout">
      <section class="panel list-panel">
        <div class="list-header">
          <h2>
            我的宏
            <span class="count">${p.macros.length}</span>
          </h2>
          <button class="small-button" id="add-macro">＋ 新建</button>
        </div>
        ${p.macros.length
          ? p.macros
              .map(
                (x) => /* HTML */ `
                  <button class="list-item ${x.id === m?.id ? 'active' : ''}" data-macro="${esc(x.id)}">
                    ${esc(x.name)}
                    <small>${recorder.eventsFor(x).length} 个事件</small>
                  </button>
                `,
              )
              .join('')
          : '<div class="empty-state">还没有宏<br>新建一个开始编辑</div>'}
      </section>
      <section class="panel editor-panel">
        ${m
          ? /* HTML */ `
              <div class="editor-head">
                <div>
                  <div class="eyebrow">MACRO EDITOR</div>
                  <h2>${esc(m.name)}</h2>
                  <p>录制窗口内按键，或手动添加事件。</p>
                </div>
                <div class="actions-row">
                  <button class="small-button" id="rename-macro">重命名</button>
                  <button class="small-button danger" id="delete-macro">删除</button>
                </div>
              </div>
              <div class="toolbar">
                <button class="primary-button ${recorder.active ? 'recording' : ''}" id="record-macro">
                  ${recorder.active ? '■ 停止录制' : '● 开始录制'}
                </button>
                <button class="subtle-button" id="add-key-event" ${recorder.active ? 'disabled' : ''}>
                  ＋ 按键事件
                </button>
                <button class="subtle-button" id="add-delay-event" ${recorder.active ? 'disabled' : ''}>
                  ＋ 延时
                </button>
              </div>
              <div class="macro-options">
                <div class="field">
                  <label for="repeat-mode">播放模式</label>
                  <select id="repeat-mode">
                    <option value="once" ${m.repeat.mode === 'once' ? 'selected' : ''}>播放一次</option>
                    <option value="count" ${m.repeat.mode === 'count' ? 'selected' : ''}>播放多次</option>
                    <option value="toggle" ${m.repeat.mode === 'toggle' ? 'selected' : ''}>
                      再次按键时停止
                    </option>
                  </select>
                </div>
                <div class="field">
                  <label for="repeat-count">循环次数（1–255）</label>
                  <input
                    id="repeat-count"
                    type="number"
                    min="1"
                    max="255"
                    step="1"
                    value="${m.repeat.count}"
                    ${m.repeat.mode === 'count' ? '' : 'disabled'}
                  />
                </div>
                <div class="field">
                  <label for="mouse-event-button">鼠标事件</label>
                  <div class="mouse-event-controls">
                    <select id="mouse-event-button" aria-label="鼠标按键">
                      ${['左键', '中键', '右键']
                        .map(
                          (value) => /* HTML */ `
                            <option ${w.mouseButton === value ? 'selected' : ''}>${value}</option>
                          `,
                        )
                        .join('')}
                    </select>
                    <button class="subtle-button" id="mouse-event-down" ${recorder.active ? 'disabled' : ''}>
                      ＋ 按下
                    </button>
                    <button class="subtle-button" id="mouse-event-up" ${recorder.active ? 'disabled' : ''}>
                      ＋ 释放
                    </button>
                  </div>
                </div>
              </div>
              <p class="light-summary">
                ${recorder.active
                  ? '正在录制当前窗口的按键，按 Esc 可停止。'
                  : '录制仅在本窗口聚焦时生效；系统级全局录制不可用。'}
              </p>
              <div class="event-list">
                ${visibleEvents.length
                  ? visibleEvents.map((e, i) => eventRow(e, i, recorder.active)).join('')
                  : '<div class="empty-state"><strong>从第一个动作开始</strong>录制按键或手动添加事件。</div>'}
              </div>
            `
          : '<div class="empty-state"><strong>准备好创建第一个宏了吗？</strong>在左侧新建宏，然后添加按键和延时。</div>'}${macroPreviewControls(
          w,
        )}${safeNote()}
      </section>
    </div>
  `;
}
function macroPreviewControls(w) {
  const { recorder } = w;
  const macroBusy = w.sync.writing('macro'),
    macroOutcome = w.sync.results.macro;
  const clear = w.profile.macros.length === 0;
  return /* HTML */ `
    <div class="divider"></div>
    <div class="soft-note warning">
      ${icon('info')}
      <span>
        <b>整表同步</b>
        · 宏同步会覆盖设备宏表与基础层，请先检查全部内容和影响。历史样机在 F12
        上观察到播放一次及三次的效果，其他按键、动作和模式尚未逐一验证。
      </span>
    </div>
    <button class="subtle-button" id="macro-preview" ${recorder.active || macroBusy ? 'disabled' : ''}>
      ${macroBusy ? '正在同步宏…' : clear ? '检查并写入空宏表' : '检查并同步宏'}
    </button>
    <p class="sync-result" id="macro-result" role="status" aria-live="polite">${esc(macroOutcome || '')}</p>
    <dialog id="macro-preview-dialog" aria-labelledby="macro-preview-title">
      <div class="keymap-review-content">
        <h2 id="macro-preview-title">${clear ? '确认写入空宏表' : '确认宏同步范围'}</h2>
        <div id="macro-preview-body"></div>
        <p class="sync-hint" id="macro-review-reason"></p>
        <div class="actions-row">
          <button type="button" class="subtle-button" id="macro-preview-close">取消</button>
          <button type="button" class="primary-button" id="macro-sync-confirm">
            ${clear ? '确认写入并替换基础层' : '确认替换并同步'}
          </button>
        </div>
      </div>
    </dialog>
  `;
}

function showPreview(w) {
  const { sync, profile: p, recorder } = w;
  if (recorder.active || sync.writing('macro')) return;
  const d = sync.draft('macro');
  sync.beginReview('macro', d);
  const reason = sync.reason('macro', d);
  const rows = d.slots
    .map((s) => {
      const playback =
        s.repeat?.mode === 'count'
          ? `播放 ${s.repeat.count} 次`
          : s.repeat?.mode === 'toggle'
            ? '再次按键时停止'
            : s.repeat?.mode === 'once'
              ? '播放一次'
              : '播放模式无效';
      const events = s.eventList
        .map(
          (e) => /* HTML */ `
            <li>${esc(e?.type)} · ${esc(e?.type === '延时' ? `${e.value} ms` : e?.value)}</li>
          `,
        )
        .join('');
      return /* HTML */ `
        <li>
          <details>
            <summary>
              槽 ${s.index} · ${esc(s.name)}：${s.events} 项事件，估算 ${s.wireCount} 条编码 ·
              ${esc(playback)}
            </summary>
            <ul>
              ${events}
            </ul>
            ${s.events > 20
              ? /* HTML */ `
                  <p>仅显示前 20 项；其余 ${s.events - 20} 项请在宏编辑器查看。</p>
                `
              : ''}
          </details>
        </li>
      `;
    })
    .join('');
  const bindings = d.bindings
    .map(
      (b) => /* HTML */ `
        <li>
          ${b.layer === 'top' ? '基础层' : 'Fn 层'} ${esc(b.label)} →
          ${esc(b.name)}${b.index === undefined ? '' : `（槽 ${b.index}）`}
          <small>（来源键 ${b.keyIndex}）</small>
          ${b.layer === 'fn' ? '（仅草稿，不写入）' : ''}
        </li>
      `,
    )
    .join('');
  const otherTop = d.otherTop
    .map(
      (x) => /* HTML */ `
        <li>
          基础层 ${esc(x.label)} → ${esc(x.target)}
          <small>
            （来源键 ${x.keyIndex}，目标 HID 0x${x.usage.toString(16).toUpperCase().padStart(2, '0')}）
          </small>
        </li>
      `,
    )
    .join('');
  $('#macro-preview-body').innerHTML = /* HTML */ `
    <div class="soft-note warning">
      <span>
        <b>
          ${p.macros.length
            ? '将替换设备整个宏表和整个基础层映射。'
            : '将发送空宏表以替换设备宏表，并替换整个基础层映射。'}
        </b>
        未列出的基础层键将恢复默认；设备配置无法从设备读回或备份。Fn 层草稿不会写入，但更改宏表槽位可能改变 Fn
        层已有宏绑定。宏表和基础层分两步写入，任何一步失败都可能留下部分更新的状态，不能自动回滚，请检查键盘。
      </span>
    </div>
    ${p.macros.length
      ? ''
      : '<p>当前尚未写入。确认后将发送空宏表，设备应答也无法证明所有宏数据已物理擦除。</p>'}
    <p>
      当前方案：${esc(p.name)} · ${d.slots.length} 个宏 · 静态估算 ${d.padded ?? 0} / 3584
      字节；实际容量和其他组合尚未验证。同一宏的播放模式目前由所有引用它的按键共享。
    </p>
    <p><b>宏目录（槽位按本地列表顺序）</b></p>
    ${rows
      ? /* HTML */ `
          <ul class="keymap-review-list">
            ${rows}
          </ul>
        `
      : '<p>没有宏。</p>'}
    <p><b>本地宏绑定</b></p>
    ${bindings
      ? /* HTML */ `
          <ul class="keymap-review-list">
            ${bindings}
          </ul>
        `
      : '<p>没有宏绑定。</p>'}
    <p><b>其他基础层映射</b></p>
    ${otherTop
      ? /* HTML */ `
          <ul class="keymap-review-list">
            ${otherTop}
          </ul>
        `
      : '<p>没有其他基础层映射。</p>'}${d.errors.length
      ? /* HTML */ `
          <div class="keymap-errors" role="alert">
            <b>需要处理的项目</b>
            <ul>
              ${d.errors
                .map(
                  (x) => /* HTML */ `
                    <li>${esc(x)}</li>
                  `,
                )
                .join('')}
            </ul>
          </div>
        `
      : '<p>本地格式检查通过；设备尚未读回，其他事件及模式的执行效果仍需验证。</p>'}
  `;
  $('#macro-review-reason').textContent = reason;
  $('#macro-sync-confirm').disabled = !!reason;
  $('#macro-preview-dialog').showModal();
}

export function bind(w) {
  const { recorder, sync } = w;
  const review = $('#macro-preview-dialog');
  $('#macro-preview').addEventListener('click', () => showPreview(w));
  review.addEventListener('cancel', () => sync.cancelReview());
  $('#macro-preview-close').addEventListener('click', () => {
    sync.cancelReview();
    review.close();
  });
  $('#macro-sync-confirm').addEventListener('click', () => {
    review.close();
    void sync.submit('macro');
  });
  $('#add-macro')?.addEventListener('click', () => {
    if (w.profile.macros.length >= MAX_MACROS) {
      toast(`一个方案最多支持 ${MAX_MACROS} 个宏`);
      return;
    }
    let name = prompt('为新宏命名', '新建宏');
    if (name === null) return;
    name = name.trim().slice(0, 60);
    if (!name) {
      toast('名称不能为空');
      return;
    }
    w.stopRecording('切换宏，录制已停止');
    let m = { id: uid(), name, events: [], repeat: { mode: 'once', count: 1 } };
    w.profile.macros.push(m);
    w.macroId = m.id;
    w.save();
    w.render();
  });
  document.querySelectorAll('[data-macro]').forEach((el) =>
    el.addEventListener('click', () => {
      w.stopRecording('切换宏，录制已停止');
      w.macroId = el.dataset.macro;
      w.render();
    }),
  );
  $('#rename-macro')?.addEventListener('click', () => {
    const m = w.profile.macros.find((x) => x.id === w.macroId);
    let name = prompt('重命名宏', m.name);
    if (name === null) return;
    if (!name.trim()) {
      toast('名称不能为空');
      return;
    }
    m.name = name.trim().slice(0, 60);
    w.save();
    w.render();
  });
  $('#delete-macro')?.addEventListener('click', () => {
    if (!confirm('删除这个宏？关联此宏的按键将恢复为默认草稿。')) return;
    w.stopRecording('删除宏，录制已停止');
    const p = w.profile,
      deletedId = w.macroId;
    let cleared = 0;
    for (const layerName of ['top', 'fn']) {
      for (const [id, m] of Object.entries(p.mapping[layerName])) {
        if (m.type === '宏定义' && m.value === deletedId) {
          delete p.mapping[layerName][id];
          cleared++;
        }
      }
    }
    p.macros = p.macros.filter((x) => x.id !== deletedId);
    w.macroId = null;
    const saved = w.save();
    w.render();
    if (saved) toast(cleared ? `宏已删除，已清除 ${cleared} 个关联按键的草稿映射` : '宏已删除');
  });
  $('#record-macro')?.addEventListener('click', () => {
    if (recorder.active) {
      w.stopRecording();
      w.render();
      return;
    }
    const m = w.profile.macros.find((x) => x.id === w.macroId);
    if (!m || !canAddMacroEvents(m, 2)) return;
    recorder.start(m);
    w.render();
    toast('正在录制本窗口的按键，按 Esc 停止');
  });
  $('#add-key-event')?.addEventListener('click', () => {
    let m = w.profile.macros.find((x) => x.id === w.macroId);
    if (!canAddMacroEvents(m, 2)) return;
    let val = prompt('输入按键名称，例如 A 或 Enter', 'A');
    if (val === null || !val.trim()) return;
    m.events.push(
      { type: '按下', value: val.trim().slice(0, 50) },
      { type: '释放', value: val.trim().slice(0, 50) },
    );
    w.save();
    w.render();
  });
  $('#repeat-mode')?.addEventListener('change', (e) => {
    const m = w.profile.macros.find((x) => x.id === w.macroId);
    m.repeat.mode = e.target.value;
    w.save();
    w.render();
  });
  $('#repeat-count')?.addEventListener('change', (e) => {
    const n = Number(e.target.value);
    if (!Number.isInteger(n) || n < 1 || n > 255) {
      toast('请输入 1–255 的整数');
      e.target.value = w.profile.macros.find((x) => x.id === w.macroId).repeat.count;
      return;
    }
    w.profile.macros.find((x) => x.id === w.macroId).repeat.count = n;
    w.save();
  });
  $('#mouse-event-button')?.addEventListener('change', (e) => {
    w.mouseButton = e.target.value;
  });
  for (const [id, type] of [
    ['mouse-event-down', '鼠标按下'],
    ['mouse-event-up', '鼠标释放'],
  ])
    $('#' + id)?.addEventListener('click', () => {
      const m = w.profile.macros.find((x) => x.id === w.macroId);
      if (!canAddMacroEvents(m, 1)) return;
      m.events.push({ type, value: $('#mouse-event-button').value });
      w.save();
      w.render();
    });
  $('#add-delay-event')?.addEventListener('click', () => {
    const m = w.profile.macros.find((x) => x.id === w.macroId);
    if (!canAddMacroEvents(m, 1)) return;
    let val = prompt('延时毫秒数', '100');
    if (val === null) return;
    let n = Number(val);
    if (!Number.isFinite(n) || n < 0 || n > 65535) {
      toast('请输入 0–65535 的数字');
      return;
    }
    m.events.push({ type: '延时', value: Math.round(n) });
    w.save();
    w.render();
  });
  document.querySelectorAll('[data-event-delete]').forEach((el) =>
    el.addEventListener('click', () => {
      w.profile.macros.find((x) => x.id === w.macroId).events.splice(Number(el.dataset.eventDelete), 1);
      w.save();
      w.render();
    }),
  );
  for (const dir of ['up', 'down'])
    document.querySelectorAll(`[data-event-${dir}]`).forEach((el) =>
      el.addEventListener('click', () => {
        const a = w.profile.macros.find((x) => x.id === w.macroId).events,
          i = Number(el.dataset[dir === 'up' ? 'eventUp' : 'eventDown']),
          j = i + (dir === 'up' ? -1 : 1);
        if (j < 0 || j >= a.length) return;
        [a[i], a[j]] = [a[j], a[i]];
        w.save();
        w.render();
      }),
    );
}

export function bindRecording(w) {
  const { recorder } = w;
  let renderFrame = 0;
  function appendRecordedEvents() {
    renderFrame = 0;
    const list = $('.event-list');
    if (!recorder.active || !list) return;
    const events = recorder.events;
    const count = list.querySelectorAll('.event-row').length;
    if (count === events.length) return;
    if (!count) list.replaceChildren();
    list.insertAdjacentHTML(
      'beforeend',
      events
        .slice(count)
        .map((e, i) => eventRow(e, count + i, true))
        .join(''),
    );
    const label = $('[data-macro].active small');
    if (label) label.textContent = events.length + ' 个事件';
  }

  w.stopRecording = function (reason = '录制已停止', time) {
    if (!recorder.active) return;
    cancelAnimationFrame(renderFrame);
    renderFrame = 0;
    const held = recorder.stop(time);
    if (w.save()) toast(held ? `${reason}，已补全 ${held} 个按键的释放事件` : reason);
  };

  function captureKey(event) {
    if (!recorder.active || w.page !== 'macro') return;
    const reason = recorder.capture(event);
    if (reason) {
      w.stopRecording(reason, event.timeStamp);
      w.render();
      return;
    }
    if (!renderFrame) renderFrame = requestAnimationFrame(appendRecordedEvents);
  }
  window.addEventListener('keydown', captureKey);
  window.addEventListener('keyup', captureKey);
  window.addEventListener('blur', () => {
    w.sync.invalidateMacro();
    w.updateStatus();
    if (recorder.active) {
      w.stopRecording('窗口失去焦点，录制已停止');
      w.render();
    }
  });
  window.addEventListener('beforeunload', () => {
    if (recorder.active) w.stopRecording('窗口关闭，录制已停止');
  });
}
