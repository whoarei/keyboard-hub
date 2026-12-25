export function labelFor(k) {
  let t = (k.name || k.desc || '')
    .replaceAll('&apos;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>');
  const names = {
    space: 'SPACE',
    backspace: '⌫',
    enter: 'ENTER',
    control: 'CTRL',
    shift: 'SHIFT',
    lctrl: 'CTRL',
    rctrl: 'CTRL',
    lshift: 'SHIFT',
    rshift: 'SHIFT',
    lalt: 'ALT',
    ralt: 'ALT',
    lwin: 'WIN',
    rwin: 'WIN',
    capslock: 'CAPS',
    numlock: 'NUM',
    tab: 'TAB',
    del: 'DEL',
    ins: 'INS',
    home: 'HOME',
    end: 'END',
    'page up': 'PG↑',
    'page down': 'PG↓',
    pgup: 'PG↑',
    pgdn: 'PG↓',
    up: '↑',
    down: '↓',
    left: '←',
    right: '→',
  };
  return names[t.toLowerCase()] || t.toUpperCase();
}
// Keep short legends on the keycaps. Reviews and controls need unambiguous
// names for main/numpad keys and left/right modifiers.
export function keyDescription(key) {
  const label = labelFor(key);
  const code = key.code;
  if (code >= 0x54 && code <= 0x63) return '小键盘 ' + label;
  if ((code >= 0x1e && code <= 0x28) || code === 0x2d) return '主键区 ' + label;
  if (code >= 0xe0 && code <= 0xe7) return (code < 0xe4 ? '左 ' : '右 ') + label;
  return label;
}

export function canEditKey(key, layer) {
  return !!key && key.key_index !== 96 && (layer === 'top' || (layer === 'fn' && !key.fnlayer_disable));
}

export const isKeyboardTarget = (key) => Number.isInteger(key.code) && key.code >= 4 && key.code <= 164;
export function keyboardTarget(keys, value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const usage = Number(value);
  return keys.find((key) => isKeyboardTarget(key) && key.code === usage) ?? null;
}

export function keymapDraft(profile, keys) {
  const items = [],
    errors = [];
  const layout = new Map(keys.map((k) => [String(k.key_index), k]));
  for (const [id, m] of Object.entries(profile.mapping.top)) {
    const k = layout.get(id),
      label = k ? keyDescription(k) : `索引 ${id}`;
    if (!canEditKey(k, 'top')) {
      errors.push(`${label}：该物理按键尚不支持同步`);
      continue;
    }
    if (!m || m.type === '默认功能') continue;
    if (m.type !== '键盘按键') {
      errors.push(`${label}：${m.type || '未知类型'}尚不支持设备同步`);
      continue;
    }
    const target = keyboardTarget(keys, m.value);
    if (!target) {
      errors.push(`${label}：请选择当前布局中的普通键盘目标（修饰键和 Fn 尚不支持）`);
      continue;
    }
    items.push({ keyIndex: k.key_index, usage: target.code, label, target: keyDescription(target) });
  }
  items.sort((a, b) => a.keyIndex - b.keyIndex);
  return { items, errors };
}
