import { esc } from './common.js';
import { labelFor, keyDescription, canEditKey } from '../domain/keymap.js';
function keyboardMarkup({ profile: p, page, selected, layer, keys }) {
  const isLight = page === 'light';
  return /* HTML */ `
    <div class="keyboard-shell" aria-label="GK600FS 键盘布局">
      ${keys
        .map((k) => {
          const col =
            p.light.effect === '逐键自定义' ? p.light.perKey[k.key_index] || p.light.color : p.light.color;
          const style = [
            `left:${k.rect_left / 8}%`,
            `top:${k.rect_top / 3}%`,
            `width:${k.rect_width / 8}%`,
            `height:${k.rect_height / 3}%`,
          ];
          if (isLight && p.light.effect !== '关闭背光')
            style.push(`box-shadow:0 3px 1px #151c1b,inset 0 -2px 7px ${esc(col)}80`);
          const disabled = page === 'keys' && !canEditKey(k, layer);
          const label = labelFor(k);
          const classes = ['key'];
          if (selected === k.key_index) classes.push('selected');
          if (!isLight && p.mapping[layer][k.key_index]) classes.push('mapped');
          if (disabled) classes.push('fn-disabled');
          if (k.rect_width <= 30 && label.length >= 4) classes.push('compact-label');
          return /* HTML */ `
            <button
              class="${classes.join(' ')}"
              data-key="${k.key_index}"
              style="${style.join(';')}"
              title="${esc(keyDescription(k))} · 索引 ${k.key_index}${disabled ? ' · 不可编辑' : ''}"
              aria-label="${esc(keyDescription(k))}，按键索引 ${k.key_index}"
            >
              ${esc(label)}
            </button>
          `;
        })
        .join('')}
    </div>
  `;
}
export function previewMarkup(workspace, title, subtitle, tag) {
  return /* HTML */ `
    <section class="panel preview-panel">
      <div class="panel-top">
        <div>
          <div class="panel-kicker">${subtitle}</div>
          <div class="panel-title">${title}</div>
        </div>
        <span class="panel-tag">${tag}</span>
      </div>
      <div class="keyboard-wrap">${keyboardMarkup(workspace)}</div>
      <div class="keyboard-caption">
        <span>
          <strong>GK600FS</strong>
          &nbsp; / &nbsp; 99 KEY LAYOUT
        </span>
        <span class="caption-hint">点击按键进行编辑</span>
      </div>
    </section>
  `;
}
