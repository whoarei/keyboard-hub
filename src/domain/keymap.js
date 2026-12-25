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
export function keymapDraft(profile, keys) {
  const items = [],
    errors = [];
  const layout = new Map(keys.map((k) => [String(k.key_index), k]));
  for (const [id, m] of Object.entries(profile.mapping.top)) {
    const k = layout.get(id),
      label = k ? labelFor(k) : `索引 ${id}`;
    if (!k || k.key_index === 96) {
      errors.push(`${label}：该物理按键尚不支持同步`);
      continue;
    }
    if (!m || m.type === '默认功能') continue;
    if (m.type !== '键盘按键') {
      errors.push(`${label}：${m.type || '未知类型'}尚不支持设备同步`);
      continue;
    }
    const usage = typeof m.value === 'string' && /^\d+$/.test(m.value) ? Number(m.value) : NaN;
    if (!Number.isInteger(usage) || usage < 4 || usage > 164) {
      errors.push(`${label}：请选择支持的普通键盘目标（修饰键和 Fn 尚不支持）`);
      continue;
    }
    const target = keys.find((v) => v.code === usage);
    if (!target) {
      errors.push(`${label}：目标按键不在当前布局中`);
      continue;
    }
    items.push({ keyIndex: k.key_index, usage, label, target: labelFor(target) });
  }
  items.sort((a, b) => a.keyIndex - b.keyIndex);
  return { items, errors };
}
