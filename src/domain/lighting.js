export const effects = [
  ['静态恒亮', '让喜欢的颜色一直亮着', '✳'],
  ['动态呼吸', '柔和地明暗交替', '◌'],
  ['光谱循环', '在色彩之间流动', '◈'],
  ['繁星点点', '如星光般随机闪烁', '✦'],
  ['涟漪扩散', '从触点向外扩散', '◎'],
  ['随波逐流', '光线随方向流动', '≋'],
  ['单点亮', '每一次按下都有回应', '⟡'],
  ['关闭背光', '安静，专注于当下', '◒'],
];
export const allEffects = [
  '静态恒亮',
  '单点亮',
  '单熄灭',
  '繁星点点',
  '漫天飞雪',
  '百花争艳',
  '动态呼吸',
  '光谱循环',
  '彩泉涌动',
  '多彩纵横',
  '随波逐流',
  '峰回路转',
  '一触即发',
  '一石二鸟',
  '涟漪扩散',
  '川流不息',
  '重峦叠嶂',
  '斜风细雨',
  '来回穿梭',
  '关闭背光',
  '万众一心',
  '流光溢彩',
  '逐键自定义',
];
// The device's original nonzero menu branch provides these mode bytes.
// Direction changes on rainbow_lines have not been confirmed visually.
export const LIGHT_MODES = {
  关闭背光: 'off',
  静态恒亮: 'static',
  单点亮: 'single_on',
  单熄灭: 'single_off',
  繁星点点: 'stars',
  漫天飞雪: 'snowfall',
  百花争艳: 'blossoms',
  动态呼吸: 'breathing',
  光谱循环: 'spectrum',
  彩泉涌动: 'fountain',
  多彩纵横: 'rainbow_lines',
  随波逐流: 'wave',
  峰回路转: 'winding',
  一触即发: 'trigger',
  一石二鸟: 'double_effect',
  涟漪扩散: 'ripple',
  川流不息: 'flowing',
  重峦叠嶂: 'mountains',
  斜风细雨: 'drizzle',
  来回穿梭: 'shuttle',
};
export const DIRECTION_CODES = { right: 0, left: 1, up: 2, down: 3 };
export function allowedDirections(effect) {
  return effect === '多彩纵横' ? ['up', 'down'] : ['right', 'left'];
}
export const VERIFIED_LIGHT_MODES = new Set([
  '静态恒亮',
  '随波逐流',
  '动态呼吸',
  '光谱循环',
  '关闭背光',
  '单点亮',
  '单熄灭',
  '繁星点点',
  '涟漪扩散',
]);
export const OBSERVED_LIGHT_MODES = new Set([
  '漫天飞雪',
  '百花争艳',
  '彩泉涌动',
  '多彩纵横',
  '峰回路转',
  '一触即发',
  '一石二鸟',
  '川流不息',
  '重峦叠嶂',
  '斜风细雨',
  '来回穿梭',
]);
export function lightModeLabel(name) {
  return !LIGHT_MODES[name]
    ? '（仅草稿）'
    : VERIFIED_LIGHT_MODES.has(name)
      ? ''
      : OBSERVED_LIGHT_MODES.has(name)
        ? '（已观察到变化）'
        : '（待实测）';
}
export const lightLevel = (value) => Math.max(0, Math.min(15, Math.round((Number(value) * 15) / 100)));
export function lightingRequest(l) {
  const color = l.color;
  return {
    mode: LIGHT_MODES[l.effect],
    brightness: lightLevel(l.brightness),
    speed: lightLevel(l.speed),
    red: parseInt(color.slice(1, 3), 16),
    green: parseInt(color.slice(3, 5), 16),
    blue: parseInt(color.slice(5, 7), 16),
    randomColor: l.randomColor,
    direction: DIRECTION_CODES[l.direction],
  };
}

export function lightingIssue(light) {
  if (!Object.hasOwn(LIGHT_MODES, light.effect)) return '当前模式仅可保存为本地草稿，尚不可同步';
  if (!allowedDirections(light.effect).includes(light.direction))
    return light.effect === '多彩纵横'
      ? '原方向不适用于多彩纵横，请选择向上或向下'
      : '原方向不适用于此模式，请选择向右或向左';
  return '';
}
