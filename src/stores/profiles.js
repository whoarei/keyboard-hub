import { keyboardTarget } from '../domain/keymap.js';
import { allEffects, DIRECTION_CODES } from '../domain/lighting.js';
export const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
export const newProfile = (name = '我的配置') => ({
  id: uid(),
  name,
  light: {
    effect: '静态恒亮',
    brightness: 75,
    speed: 50,
    color: '#b5e882',
    perKey: {},
    randomColor: true,
    direction: 'right',
  },
  mapping: { top: {}, fn: {} },
  macros: [],
});

// Format v1 permits missing direction, randomColor and macro repeat settings.
// The tables are required. Defaulting a malformed table to empty would authorize
// replacing all device mappings or clearing its macro directory.
export function validateImportedProfile(data, keys) {
  const fail = (detail) => {
    throw Error(`方案内容无效：${detail}`);
  };
  const obj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const short = (v, max = 60) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
  const hex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const p = data?.profile;
  if (!obj(data) || data.format !== 'keystudio-profile' || data.version !== 1 || !obj(p))
    fail('不是受支持的方案格式');
  if (!short(p.name, 1024) || !obj(p.light) || !obj(p.mapping) || !Array.isArray(p.macros))
    fail('缺少必要字段');
  const l = p.light;
  if (
    (l.randomColor !== undefined && typeof l.randomColor !== 'boolean') ||
    (l.direction !== undefined &&
      (typeof l.direction !== 'string' || !Object.hasOwn(DIRECTION_CODES, l.direction)))
  )
    fail('颜色方式或方向不正确');
  if (
    !allEffects.includes(l.effect) ||
    !hex(l.color) ||
    !Number.isFinite(l.brightness) ||
    l.brightness < 0 ||
    l.brightness > 100 ||
    !Number.isFinite(l.speed) ||
    l.speed < 0 ||
    l.speed > 100 ||
    !obj(l.perKey)
  )
    fail('灯效参数不正确');
  const indices = new Set(keys.map((k) => String(k.key_index)));
  const perKey = {};
  for (const [id, color] of Object.entries(l.perKey)) {
    if (!indices.has(id) || !hex(color)) fail('逐键颜色不正确');
    perKey[id] = color;
  }
  const allowedTypes = [
    '默认功能',
    '禁用按键',
    '键盘按键',
    '宏定义',
    '鼠标功能',
    '多媒体',
    'Windows 快捷方式',
  ];
  const mapping = { top: {}, fn: {} };
  for (const layerName of ['top', 'fn']) {
    if (!obj(p.mapping[layerName])) fail('按键层不正确');
    for (const [id, m] of Object.entries(p.mapping[layerName])) {
      if (
        !indices.has(id) ||
        !obj(m) ||
        !allowedTypes.includes(m.type) ||
        typeof m.value !== 'string' ||
        m.value.length > 100
      )
        fail('按键映射不正确');
      let value = m.value;
      // Empty strings are unfinished local choices, blocked by the preview.
      if (m.type === '键盘按键' && value !== '') {
        const target = keyboardTarget(keys, value);
        if (!target) fail('目标按键不属于当前键盘布局');
        value = String(target.code);
      }
      mapping[layerName][id] = { type: m.type, value };
    }
  }
  const ids = new Set();
  const macros = p.macros.map((m) => {
    if (!obj(m) || !short(m.id, 100) || ids.has(m.id) || !short(m.name) || !Array.isArray(m.events))
      fail('宏内容不正确');
    ids.add(m.id);
    const events = m.events.map((e) => {
      if (!obj(e) || !['按下', '释放', '延时', '鼠标按下', '鼠标释放'].includes(e.type)) fail('宏事件不正确');
      if (e.type === '延时') {
        if (!Number.isInteger(e.value) || e.value < 0 || e.value > 65535) fail('宏延时不正确');
        return { type: e.type, value: e.value };
      }
      if (e.type === '鼠标按下' || e.type === '鼠标释放') {
        if (!['左键', '中键', '右键'].includes(e.value)) fail('鼠标事件不正确');
        return { type: e.type, value: e.value };
      }
      if (!short(e.value, 100)) fail('宏按键不正确');
      return { type: e.type, value: e.value };
    });
    const repeat = m.repeat === undefined ? { mode: 'once', count: 1 } : m.repeat;
    if (
      !obj(repeat) ||
      !['once', 'count', 'toggle'].includes(repeat.mode) ||
      !Number.isInteger(repeat.count) ||
      repeat.count < 1 ||
      repeat.count > 255
    )
      fail('宏播放设置不正确');
    return { id: m.id, name: m.name, events, repeat: { mode: repeat.mode, count: repeat.count } };
  });
  return {
    id: uid(),
    name: p.name.trim(),
    light: {
      effect: l.effect,
      brightness: l.brightness,
      speed: l.speed,
      color: l.color,
      perKey,
      randomColor: l.randomColor ?? true,
      direction: l.direction ?? 'right',
    },
    mapping,
    macros,
  };
}

export const STORAGE = 'keystudio.gk600fs.v1';

export function loadProfiles(keys) {
  let saved = null,
    conflict = false,
    failure = '',
    damaged = false,
    awaitingReview = false,
    backupNeeded = false;
  const profiles = [];
  const ids = new Set();
  let activeId;
  try {
    saved = localStorage.getItem(STORAGE);
    if (saved !== null) {
      const parsed = JSON.parse(saved);
      if (!Array.isArray(parsed?.profiles) || !parsed.profiles.length) throw Error('invalid data');
      activeId = parsed.activeId;
      awaitingReview = parsed.recoveryPending === true;
      for (const item of parsed.profiles) {
        try {
          if (typeof item?.id !== 'string' || !item.id.trim() || ids.has(item.id)) throw Error('invalid id');
          const checked = validateImportedProfile(
            { profile: item, version: 1, format: 'keystudio-profile' },
            keys,
          );
          ids.add(item.id);
          profiles.push({ ...checked, id: item.id });
        } catch {
          damaged = true;
        }
      }
    }
  } catch {
    if (saved === null) conflict = true;
    else damaged = true;
  }
  backupNeeded = damaged;
  damaged ||= awaitingReview;
  if (!profiles.length) profiles.push(newProfile('默认配置'));
  const state = { profiles, activeId: ids.has(activeId) ? activeId : profiles[0].id };
  function checkCurrent() {
    try {
      if (localStorage.getItem(STORAGE) !== saved) conflict = true;
    } catch {
      conflict = true;
    }
    return !conflict;
  }
  function persist(acceptRecovery) {
    if (!checkCurrent()) return false;
    try {
      // Never replace a damaged store unless the original can be retained intact.
      if (backupNeeded) {
        localStorage.setItem(STORAGE + '.recovery.' + uid(), saved);
        backupNeeded = false;
      }
      // An auto-save must not acknowledge recovery, including across restarts.
      const next = JSON.stringify(damaged && !acceptRecovery ? { ...state, recoveryPending: true } : state);
      localStorage.setItem(STORAGE, next);
      saved = next;
      failure = '';
      return true;
    } catch {
      failure = '草稿未能保存。请导出备份并检查本地存储空间，保存成功后才能同步。';
      return false;
    }
  }
  return {
    state,
    save: () => persist(false),
    checkCurrent,
    get conflict() {
      return conflict;
    },
    get problem() {
      if (conflict) return '其他窗口已修改草稿或存储不可用。请先导出当前编辑，再重新加载。';
      if (failure) return failure;
      if (damaged) return '已隔离损坏的方案。保存时会保留原始数据，请检查恢复的内容后再同步。';
      return '';
    },
    get needsReview() {
      return damaged && !failure && !conflict;
    },
    acceptRecovery() {
      if (persist(true)) {
        damaged = false;
        return true;
      }
      return false;
    },
  };
}
