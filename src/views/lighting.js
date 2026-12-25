import { $, esc, icon, header, toast } from '../components/common.js';
import { previewMarkup } from '../components/keyboard.js';
import { keyDescription } from '../domain/keymap.js';
import { effects, allEffects, lightModeLabel, lightLevel, allowedDirections } from '../domain/lighting.js';
function directionOptions(light) {
  const valid = allowedDirections(light.effect),
    labels = { right: '向右', left: '向左', up: '向上（效果未确认）', down: '向下（效果未确认）' };
  return `${valid.includes(light.direction) ? '' : '<option value="" selected disabled>请选择此模式的方向</option>'}${valid
    .map(
      (d) => /* HTML */ `
        <option value="${d}" ${light.direction === d ? 'selected' : ''}>${labels[d]}</option>
      `,
    )
    .join('')}`;
}

export function render(w) {
  const { keys, selected } = w;
  const lightingOutcome = w.sync.results.light;
  let p = w.profile,
    k = keys.find((x) => x.key_index === selected) || keys[0];
  return /* HTML */ `
    ${header(w, '灯光工坊', '为你的桌面，调出恰到好处的氛围。', 'MAKE IT YOURS / 01')}
    <div class="layout">
      <div>
        ${previewMarkup(w, '点亮你的桌面', 'LIGHTING PREVIEW', 'LIVE PREVIEW')}
        <div class="section-title">
          <div>
            <h2>预设灯效</h2>
            <p>选一个开始，也可以在右侧细调。</p>
          </div>
          <span class="count">${allEffects.length} 种模式可选</span>
        </div>
        <div class="effect-grid">
          ${effects
            .map(
              ([name, sub, sym]) => /* HTML */ `
                <button
                  class="effect-card ${p.light.effect === name ? 'active' : ''}"
                  data-effect="${esc(name)}"
                >
                  <span class="effect-icon">${sym}</span>
                  <strong>${name}</strong>
                  <small>${sub}${lightModeLabel(name) === '（待实测）' ? ' · 待实测' : ''}</small>
                </button>
              `,
            )
            .join('')}
        </div>
        <div class="light-summary">
          <span></span>
          此预览展示配置草稿，可能与设备实际灯效不同
        </div>
      </div>
      <aside class="panel control-panel">
        <div class="control-header">
          <div>
            <h2>灯光设置</h2>
            <p>细节由你决定</p>
          </div>
          <span class="tiny-badge">CUSTOMIZE</span>
        </div>
        <div class="field">
          <label for="effect-select">灯效模式</label>
          <select id="effect-select">
            ${allEffects
              .map(
                (e) =>
                  `<option value="${esc(e)}" ${p.light.effect === e ? 'selected' : ''}>${esc(e)}${lightModeLabel(e)}</option>`,
              )
              .join('')}
          </select>
        </div>
        <div class="field">
          <div class="range-row">
            <label for="brightness">亮度</label>
            <strong id="brightness-value">${p.light.brightness}%</strong>
          </div>
          <input id="brightness" type="range" min="0" max="100" value="${p.light.brightness}" />
        </div>
        <div class="field">
          <div class="range-row">
            <label for="speed">动画速度</label>
            <strong id="speed-value">${p.light.speed}% · ${lightLevel(p.light.speed)}/15</strong>
          </div>
          <input id="speed" type="range" min="0" max="100" value="${p.light.speed}" />
        </div>
        <div class="field">
          <label for="random-color">颜色方式</label>
          <select id="random-color">
            <option value="true" ${p.light.randomColor ? 'selected' : ''}>随机颜色</option>
            <option value="false" ${!p.light.randomColor ? 'selected' : ''}>指定颜色</option>
          </select>
        </div>
        <div class="field">
          <label for="direction">灯效方向</label>
          <select id="direction">
            ${directionOptions(p.light)}
          </select>
        </div>
        <div class="field">
          <label for="color">
            ${p.light.effect === '逐键自定义' ? `选中按键 · ${esc(keyDescription(k))}` : '灯光颜色'}
          </label>
          <div class="color-line">
            <div class="color-well">
              <input
                type="color"
                id="color"
                value="${esc(
                  p.light.effect === '逐键自定义' ? p.light.perKey[selected] || p.light.color : p.light.color,
                )}"
                aria-label="选择颜色"
              />
            </div>
            <span class="color-hex" id="color-value">
              ${esc(
                (p.light.effect === '逐键自定义'
                  ? p.light.perKey[selected] || p.light.color
                  : p.light.color
                ).toUpperCase(),
              )}
            </span>
            <div class="swatches">
              ${['#ff0000', '#00ff00', '#0000ff', '#b5e882']
                .map(
                  (c) => /* HTML */ `
                    <button
                      class="swatch"
                      data-color="${c}"
                      style="background:${c}"
                      aria-label="颜色 ${c}"
                    ></button>
                  `,
                )
                .join('')}
            </div>
          </div>
        </div>
        ${p.light.effect === '逐键自定义'
          ? '<button class="subtle-button" id="clear-key-colors">重置逐键颜色</button>'
          : ''}
        <div class="divider"></div>
        <div class="soft-note sync-scope">
          ${icon('info')}
          <span>
            <b>灯效同步范围</b>
            ·
            会写入模式、亮度、速度、颜色、颜色方式与方向。灯效名称和模式编号来自原程序分析；部分模式已观察到设备灯光变化，并收到设备确认，具体表现未与原程序逐一对照。多彩纵横的上下方向来自静态分析；两种设置均已获设备确认，本次未观察到明显变化，实际方向效果尚未确认。速度可选
            0–15 级；随波逐流约 20%、80% 及 10/15 已现场观察，其他参数组合尚未逐一验证。RGB
            通道与一例混合色已目视验证。按键同步请到按键映射页，宏同步请到宏管理器；Fn
            层和逐键灯光仍为本地草稿。
          </span>
        </div>
        <button class="subtle-button verified-setup" id="verified-setup">设置已验证速度 10/15</button>
        <p class="sync-hint" id="lighting-hint"></p>
        <p class="sync-result" id="lighting-result" role="status" aria-live="polite">
          ${esc(lightingOutcome || '')}
        </p>
      </aside>
    </div>
  `;
}

export function bind(w) {
  const { selected } = w;
  document.querySelectorAll('[data-effect]').forEach((el) =>
    el.addEventListener('click', () => {
      w.profile.light.effect = el.dataset.effect;
      w.save();
      w.render();
    }),
  );
  $('#effect-select')?.addEventListener('change', (e) => {
    w.profile.light.effect = e.target.value;
    w.save();
    w.render();
  });
  for (const field of ['brightness', 'speed'])
    $('#' + field)?.addEventListener('input', (e) => {
      w.profile.light[field] = Number(e.target.value);
      $('#' + field + '-value').textContent =
        e.target.value + '%' + (field === 'speed' ? ' · ' + lightLevel(e.target.value) + '/15' : '');
      w.save();
      w.updateStatus();
    });
  $('#random-color')?.addEventListener('change', (e) => {
    w.profile.light.randomColor = e.target.value === 'true';
    w.save();
    w.render();
  });
  $('#direction')?.addEventListener('change', (e) => {
    w.profile.light.direction = e.target.value;
    w.save();
    w.render();
  });
  $('#verified-setup')?.addEventListener('click', () => {
    const l = w.profile.light;
    l.speed = 67;
    const saved = w.save();
    w.render();
    if (saved) toast('草稿速度已设为 10/15');
  });
  function setColor(c) {
    if (!/^#[0-9a-f]{6}$/i.test(c)) return;
    if (w.profile.light.effect === '逐键自定义') w.profile.light.perKey[selected] = c;
    else w.profile.light.color = c;
    w.save();
    w.render();
  }
  $('#color')?.addEventListener('change', (e) => setColor(e.target.value));
  document
    .querySelectorAll('[data-color]')
    .forEach((el) => el.addEventListener('click', () => setColor(el.dataset.color)));
  $('#clear-key-colors')?.addEventListener('click', () => {
    w.profile.light.perKey = {};
    const saved = w.save();
    w.render();
    if (saved) toast('已重置逐键颜色草稿');
  });
}
