import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { darkPalette, derivePalette, SLOTS } from './color.mjs';

const VAR = {
  base: 'base', panel: 'panel', panelAlt: 'panel-alt', accent: 'accent',
  accentAlt: 'accent-alt', secondary: 'secondary', highlight: 'highlight',
  ink: 'ink', muted: 'muted', line: 'line',
};

function variableBlock(palette) {
  return SLOTS.map((slot) => `  --skin-${VAR[slot]}: ${palette[slot]};`).join('\n');
}

function focusBlock(theme) {
  const [x = 0.5, y = 0.5] = theme.wallpaper?.focus ?? [];
  const percent = (value) => `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
  return `  --skin-focus-x: ${percent(x)};\n  --skin-focus-y: ${percent(y)};`;
}

/**
 * 主题值层（Sheet C）：只写 10 个变量 + 壁纸 + focus，切换时整段替换。
 * 相比旧实现整份 gallery.css 重发，这里单次只有 1KB 左右。
 */
export function themeSheet(theme, { wallpaperUrl }) {
  const light = derivePalette(theme);
  const dark = theme.darkPalette ?? darkPalette(light);
  const appearance = theme.appearance ?? 'auto';
  const wallpaper = wallpaperUrl ? `  --skin-wallpaper: url("${wallpaperUrl}");\n` : '';

  const baseBlock = (palette, extra = '', selector = 'body.theme-standalone') => `${selector} {
  --antigravity-skin-theme: ${theme.id};
${variableBlock(palette)}
${wallpaper}${focusBlock(theme)}
${extra}}`;

  if (appearance === 'light' || appearance === 'dark') {
    const palette = appearance === 'dark' ? dark : light;
    const contrast = appearance === 'dark' ? '#101013' : '#fff';
    return [
      `html:has(> body.theme-standalone) { color-scheme: ${appearance} !important; }`,
      baseBlock(palette, `  --skin-contrast: ${contrast};\n`),
    ].join('\n');
  }

  return [
    'html:has(> body.theme-standalone) { color-scheme: light !important; }',
    'html:has(> body.theme-standalone.theme-dark) { color-scheme: dark !important; }',
    baseBlock(light, '  --skin-contrast: #fff;\n'),
    baseBlock(dark, '  --skin-contrast: #101013;\n', 'body.theme-standalone.theme-dark'),
  ].join('\n');
}

export class ThemeLibrary {
  themes = new Map();
  structures = new Set();

  constructor(assetsDir) {
    this.assetsDir = assetsDir;
  }

  async load() {
    const themesDir = join(this.assetsDir, 'themes');
    const structureDir = join(this.assetsDir, 'structure');
    const entries = await readdir(themesDir, { withFileTypes: true }).catch(() => []);
    const structures = await readdir(structureDir).catch(() => []);
    this.structures = new Set(structures.filter((name) => name.endsWith('.css')).map((name) => name.slice(0, -4)));

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const themePath = join(themesDir, entry.name, 'theme.json');
      const theme = JSON.parse(await readFile(themePath, 'utf8').catch(() => 'null'));
      if (!theme) continue;
      if (theme.schemaVersion !== 2) throw new Error(`主题 ${entry.name} 未使用 v2 格式`);
      if (theme.id !== entry.name) throw new Error(`主题目录名与 id 不一致：${entry.name}`);
      const wallpaperFile = theme.wallpaper?.file;
      if (!wallpaperFile) throw new Error(`主题 ${entry.name} 缺少壁纸`);
      await stat(join(themesDir, entry.name, wallpaperFile)).catch(() => {
        throw new Error(`主题 ${entry.name} 的壁纸不存在：${wallpaperFile}`);
      });
      const palette = derivePalette(theme);
      this.themes.set(theme.id, {
        ...theme,
        palette,
        dark: theme.darkPalette ?? darkPalette(palette),
        accent: palette.accent,
      });
    }
    return this;
  }

  get(id) {
    return this.themes.get(id);
  }

  list() {
    return [...this.themes.values()].map((theme) => ({
      id: theme.id,
      name: theme.name,
      appearance: theme.appearance ?? 'auto',
      accent: theme.accent,
      previewUrl: null,
    }));
  }

  /** 按 hub 版本选结构层；未知版本回退 base 并标记 drift */
  structureFor(version) {
    // hub 报的是 2.36.0，结构层按大版本落到 v2.36，避免每个补丁版都带一份 CSS
    const candidates = version
      ? [`v${version}`, `v${version.split('.').slice(0, 2).join('.')}`]
      : [];
    for (const key of candidates) {
      if (!this.structures.has(key)) continue;
      return { name: key, path: join(this.assetsDir, 'structure', `${key}.css`), drift: false };
    }
    return { name: 'base', path: join(this.assetsDir, 'structure', 'base.css'), drift: true };
  }

  async structureCss(structure) {
    this.#cache ??= new Map();
    if (this.#cache.has(structure.name)) return this.#cache.get(structure.name);
    const css = await readFile(structure.path, 'utf8');
    this.#cache.set(structure.name, css);
    return css;
  }

  async paletteCss() {
    this.#palette ??= await readFile(join(this.assetsDir, 'palette.css'), 'utf8');
    return this.#palette;
  }

  #cache;
  #palette;
}
