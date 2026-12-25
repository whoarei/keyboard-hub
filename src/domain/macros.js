import { keyDescription, keyboardTarget, canEditKey } from './keymap.js';
import { MAX_MACRO_EVENTS } from './recorder.js';
export const MAX_MACROS = 100;
// Preview only: these are the keyboard names understood by the offline codec.
// This function never opens a device and must not be used as the sole guard for writes.
function macroKeyUsage(name) {
  if (typeof name !== 'string') return null;
  const n = name.trim();
  if (/^Key[A-Z]$/.test(n)) return 4 + n.charCodeAt(3) - 65;
  if (/^[a-z]$/i.test(n)) return 4 + n.toUpperCase().charCodeAt(0) - 65;
  const digit = /^(?:Digit)?([0-9])$/.exec(n);
  if (digit) return digit[1] === '0' ? 0x27 : 0x1e + Number(digit[1]) - 1;
  const f = /^F(\d+)$/.exec(n);
  if (f) {
    const x = Number(f[1]);
    if (x >= 1 && x <= 12) return 0x39 + x;
    if (x >= 13 && x <= 24) return 0x68 + x - 13;
  }
  const common = {
    Enter: 0x28,
    Escape: 0x29,
    Esc: 0x29,
    Backspace: 0x2a,
    Tab: 0x2b,
    Space: 0x2c,
    Spacebar: 0x2c,
    Minus: 0x2d,
    Equal: 0x2e,
    BracketLeft: 0x2f,
    BracketRight: 0x30,
    Backslash: 0x31,
    Semicolon: 0x33,
    Quote: 0x34,
    Backquote: 0x35,
    Comma: 0x36,
    Period: 0x37,
    Slash: 0x38,
    CapsLock: 0x39,
    PrintScreen: 0x46,
    ScrollLock: 0x47,
    Pause: 0x48,
    Insert: 0x49,
    Home: 0x4a,
    PageUp: 0x4b,
    Delete: 0x4c,
    End: 0x4d,
    PageDown: 0x4e,
    ArrowRight: 0x4f,
    ArrowLeft: 0x50,
    ArrowDown: 0x51,
    ArrowUp: 0x52,
    NumLock: 0x53,
    NumpadDivide: 0x54,
    NumpadMultiply: 0x55,
    NumpadSubtract: 0x56,
    NumpadAdd: 0x57,
    NumpadEnter: 0x58,
    Numpad1: 0x59,
    Numpad2: 0x5a,
    Numpad3: 0x5b,
    Numpad4: 0x5c,
    Numpad5: 0x5d,
    Numpad6: 0x5e,
    Numpad7: 0x5f,
    Numpad8: 0x60,
    Numpad9: 0x61,
    Numpad0: 0x62,
    NumpadDecimal: 0x63,
    ControlLeft: 0xe0,
    ShiftLeft: 0xe1,
    AltLeft: 0xe2,
    MetaLeft: 0xe3,
    ControlRight: 0xe4,
    ShiftRight: 0xe5,
    AltRight: 0xe6,
    MetaRight: 0xe7,
  };
  return Object.hasOwn(common, n) ? common[n] : null;
}
export function macroPreviewDraft(p, keys) {
  const errors = [],
    slots = [],
    bindings = [],
    otherTop = [],
    byId = new Map(),
    ids = new Set();
  let bytes = 400;
  if (!Array.isArray(p.macros)) return { errors: ['宏列表无效'], slots, bindings, otherTop, bytes: 0 };
  if (p.macros.length > MAX_MACROS) errors.push('宏数量超过静态分析的 100 个目录槽。');
  p.macros.forEach((m, index) => {
    const name = m?.name || `第 ${index + 1} 个宏`,
      prefix = `宏“${name}”`;
    if (typeof m?.id !== 'string' || !m.id || ids.has(m.id)) errors.push(`${prefix}的标识无效或重复。`);
    else {
      ids.add(m.id);
      byId.set(m.id, index);
    }
    const events = Array.isArray(m?.events) ? m.events : [];
    if (!events.length) errors.push(`${prefix}没有事件。`);
    if (events.length > MAX_MACRO_EVENTS) errors.push(`${prefix}超过 1000 项事件。`);
    if (
      !m?.repeat ||
      !['once', 'count', 'toggle'].includes(m.repeat.mode) ||
      !Number.isInteger(m.repeat.count) ||
      m.repeat.count < 1 ||
      m.repeat.count > 255
    )
      errors.push(`${prefix}的播放设置无效。`);
    const held = new Set();
    let wireCount = 0,
      previousAction = false;
    events.forEach((e, i) => {
      const where = `${prefix}第 ${i + 1} 项`;
      let action = false,
        key = null,
        down = false;
      if (e?.type === '延时') {
        if (!Number.isInteger(e.value) || e.value < 0 || e.value > 65535) errors.push(`${where}延时无效。`);
      } else if (e?.type === '按下' || e?.type === '释放') {
        action = true;
        const usage = macroKeyUsage(e.value);
        if (usage === null) errors.push(`${where}按键“${String(e.value)}”尚不支持编码。`);
        else key = `key:${usage}`;
        down = e.type === '按下';
      } else if (e?.type === '鼠标按下' || e?.type === '鼠标释放') {
        action = true;
        if (!['左键', '中键', '右键'].includes(e.value)) errors.push(`${where}鼠标按键无效。`);
        else key = `mouse:${e.value}`;
        down = e.type === '鼠标按下';
      } else errors.push(`${where}事件类型无效。`);
      if (key) {
        if (down) {
          if (held.has(key)) errors.push(`${where}重复按下，缺少释放。`);
          held.add(key);
        } else if (!held.delete(key)) errors.push(`${where}没有对应的按下事件。`);
      }
      if (action && previousAction) wireCount++;
      wireCount++;
      previousAction = action;
    });
    if (held.size) errors.push(`${prefix}有 ${held.size} 个按键或鼠标按钮没有释放。`);
    if (events.length) bytes += 8 + wireCount * 4;
    slots.push({
      index,
      name,
      events: events.length,
      eventList: events.slice(0, 20),
      wireCount,
      repeat: m?.repeat,
    });
  });
  const padded = (Math.floor(bytes / 64) + (bytes % 64 === 0 ? 1 : 2)) * 64;
  if (padded > 0xe00)
    errors.push(`按当前静态规则估算数据为 ${padded} 字节，超过本地编码器的 3584 字节上限。`);
  for (const layerName of ['top', 'fn'])
    for (const [id, m] of Object.entries(p.mapping?.[layerName] || {})) {
      const k = keys.find((x) => String(x.key_index) === id),
        label = k ? keyDescription(k) : `索引 ${id}`;
      // Inert Fn drafts do not enter either wire table. Macro references
      // still require validation because the device slots may be replaced.
      if (layerName === 'fn' && m?.type !== '宏定义') continue;
      if (layerName === 'top' && !canEditKey(k, layerName)) errors.push(`基础层 ${label} 不能用于此预览。`);
      if (m?.type === '宏定义') {
        const index = byId.get(m.value);
        if (index === undefined)
          errors.push(`${layerName === 'top' ? '基础层' : 'Fn 层'} ${label} 引用了不存在的宏。`);
        if (layerName === 'fn' && !canEditKey(k, layerName))
          errors.push(`Fn 层 ${label} 在原配置中不可编辑。请在按键映射页选中该键，清除旧绑定。`);
        bindings.push({
          layer: layerName,
          label,
          index,
          keyIndex: k?.key_index,
          macroId: m.value,
          name: index === undefined ? '宏不存在' : slots[index].name,
        });
      } else if (layerName === 'top' && m?.type !== '默认功能' && m?.type !== '键盘按键')
        errors.push(`基础层 ${label} 的“${m?.type || '未知功能'}”尚不能纳入写入预览。`);
      else if (layerName === 'top' && m?.type === '键盘按键') {
        const target = keyboardTarget(keys, m.value);
        if (!target) errors.push(`基础层 ${label} 的目标按键无效。`);
        else
          otherTop.push({
            label,
            target: keyDescription(target),
            keyIndex: k?.key_index,
            usage: target.code,
          });
      }
    }
  if (p.macros.length && !bindings.some((b) => b.layer === 'top' && b.index !== undefined))
    errors.push('当前没有有效的基础层宏绑定，无法通过基础层按键触发宏。');
  return { errors, slots, bindings, otherTop, bytes, padded };
}
export function macroSyncRequest(p, d) {
  return {
    clearMacroTable: p.macros.length === 0,
    macros: p.macros.map((m) => ({
      id: m.id,
      events: m.events.map((e) => ({ type: e.type, value: e.value })),
      repeat: { mode: m.repeat.mode, count: m.repeat.count },
    })),
    bindings: d.bindings
      .filter((b) => b.layer === 'top')
      .map((b) => ({ keyIndex: b.keyIndex, macroId: b.macroId }))
      .sort((a, b) => a.keyIndex - b.keyIndex),
    mappings: d.otherTop
      .map((m) => ({ keyIndex: m.keyIndex, usage: m.usage }))
      .sort((a, b) => a.keyIndex - b.keyIndex),
  };
}
