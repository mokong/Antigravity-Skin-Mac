const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function parseHex(hex) {
  const value = String(hex).trim().replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  if (!/^[\da-f]{6}$/i.test(full)) throw new Error(`无效颜色：${hex}`);
  return [0, 2, 4].map((offset) => parseInt(full.slice(offset, offset + 2), 16) / 255);
}

function toHex(rgb) {
  return `#${rgb.map((channel) => clamp(Math.round(channel * 255), 0, 255)
    .toString(16).padStart(2, '0')).join('')}`;
}

const srgbToLinear = (channel) => (channel <= 0.04045
  ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
const linearToSrgb = (channel) => (channel <= 0.0031308
  ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055);

/** hex → OKLCH（L 0–1，C 0–0.4，H 角度） */
export function toOklch(hex) {
  const [r, g, b] = parseHex(hex).map(srgbToLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const aAxis = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const bAxis = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return {
    l: clamp(lightness, 0, 1),
    c: clamp(Math.hypot(aAxis, bAxis), 0, 0.4),
    h: (Math.atan2(bAxis, aAxis) * 180) / Math.PI,
  };
}

export function fromOklch({ l, c, h }) {
  const radians = (h * Math.PI) / 180;
  const aAxis = c * Math.cos(radians);
  const bAxis = c * Math.sin(radians);
  const lCube = (l + 0.3963377774 * aAxis + 0.2158037573 * bAxis) ** 3;
  const mCube = (l - 0.1055613458 * aAxis - 0.0638541728 * bAxis) ** 3;
  const sCube = (l - 0.0894841775 * aAxis - 1.2914855480 * bAxis) ** 3;
  const linear = [
    +4.0767416621 * lCube - 3.3077115913 * mCube + 0.2309699292 * sCube,
    -1.2684380046 * lCube + 2.6097574011 * mCube - 0.3413193965 * sCube,
    -0.0041960863 * lCube - 0.7034186147 * mCube + 1.7076147010 * sCube,
  ];
  return toHex(linear.map((channel) => linearToSrgb(clamp(channel, 0, 1))));
}

/** 在 sRGB 空间做 color-mix：weightA 为第一个颜色的占比（0–1） */
export function mix(hexA, hexB, weightA) {
  const a = parseHex(hexA);
  const b = parseHex(hexB);
  return toHex(a.map((channel, index) => channel * weightA + b[index] * (1 - weightA)));
}

function shift(hex, deltaL, deltaH = 0) {
  const { l, c, h } = toOklch(hex);
  return fromOklch({ l: clamp(l + deltaL, 0.02, 0.98), c, h: h + deltaH });
}

const SLOTS = ['base', 'panel', 'panelAlt', 'accent', 'accentAlt', 'secondary', 'highlight', 'ink', 'muted', 'line'];

/**
 * 4 个锚点 → 10 个槽位。任意槽位都可被 theme.overrides 覆盖，
 * 旧主题就是靠 overrides 写满 10 色实现 1:1 迁移。
 */
export function derivePalette(theme) {
  const anchors = theme.anchors ?? {};
  if (!anchors.base || !anchors.panel || !anchors.accent || !anchors.ink) {
    throw new Error(`主题 ${theme.id} 缺少锚点色（base/panel/accent/ink）`);
  }
  const derived = {
    base: anchors.base,
    panel: anchors.panel,
    panelAlt: shift(anchors.panel, 0.05),
    accent: anchors.accent,
    accentAlt: shift(anchors.accent, 0.08, -6),
    secondary: fromOklch({ l: 0.72, c: 0.06, h: toOklch(anchors.accent).h + 180 }),
    highlight: shift(anchors.accent, 0.12),
    ink: anchors.ink,
    muted: mix(anchors.ink, anchors.base, 0.55),
    line: mix(anchors.ink, anchors.panel, 0.22),
  };
  return { ...derived, ...(theme.overrides ?? {}) };
}

/** 深色模式：保留色相，重排明度，避免深色下颜色发飘 */
export function darkPalette(light) {
  const target = {
    base: 0.16, panel: 0.20, panelAlt: 0.24, accent: 0.74,
    accentAlt: 0.70, secondary: 0.74, highlight: 0.82, ink: 0.95, muted: 0.72, line: 0.34,
  };
  const chroma = { base: 0.03, panel: 0.03, panelAlt: 0.035, line: 0.05, ink: 0.02, muted: 0.02 };
  const result = {};
  for (const slot of SLOTS) {
    const { c, h } = toOklch(light[slot]);
    const lightness = slot === 'accent' || slot === 'accentAlt' || slot === 'highlight'
      ? clamp(Math.max(toOklch(light[slot]).l, target[slot]), 0.62, 0.9)
      : target[slot];
    const saturation = Math.min(c, chroma[slot] ?? 0.14);
    result[slot] = fromOklch({ l: lightness, c: saturation, h });
  }
  return result;
}

export { SLOTS };
