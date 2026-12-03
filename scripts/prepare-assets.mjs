import { readFile, writeFile, mkdir, copyFile, readdir, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const source = process.argv[2] || '/Users/drama/Downloads/Antigravity-Skin-main/assets';
const assets = join(root, 'assets');

const slots = ['background', 'panel', 'panelAlt', 'accent', 'accentAlt', 'secondary', 'highlight', 'text', 'muted', 'line'];

const catalog = JSON.parse(await readFile(join(source, 'catalog.json'), 'utf8'));
await mkdir(join(assets, 'themes'), { recursive: true });
await mkdir(join(assets, 'structure'), { recursive: true });

const entries = [];
let copied = 0;
let missing = 0;

for (const item of catalog) {
  const directory = join(source, item.directory ?? item.id);
  const themeText = await readFile(join(directory, 'theme.json'), 'utf8').catch(() => undefined);
  if (!themeText) {
    // 上游仓库只内置一套主题，其余 16 套在发布时从主题站下载，这里缺就跳过
    console.warn(`跳过（源目录无 theme.json）: ${item.id}`);
    missing += 1;
    continue;
  }
  const theme = JSON.parse(themeText);
  const colors = theme.colors;
  for (const slot of slots) {
    if (typeof colors[slot] !== 'string') throw new Error(`${item.id} 缺少颜色 ${slot}`);
  }
  const v2 = {
    schemaVersion: 2,
    id: item.id,
    name: item.displayName || theme.name,
    appearance: item.appearance || theme.appearance || 'auto',
    anchors: {
      base: colors.background,
      panel: colors.panel,
      accent: colors.accent,
      ink: colors.text,
    },
    // 旧主题把 10 个色值整体写进 overrides，迁移后视觉与旧版逐像素一致
    overrides: Object.fromEntries(slots.map((slot) => [slot, colors[slot]])),
    wallpaper: {
      file: theme.image || item.image || 'background.jpg',
      focus: [theme.art?.focusX ?? 0.5, theme.art?.focusY ?? 0.5],
    },
    structure: 'auto',
  };
  const target = join(assets, 'themes', item.id);
  await mkdir(target, { recursive: true });
  await writeFile(join(target, 'theme.json'), `${JSON.stringify(v2, null, 2)}\n`);
  for (const file of [v2.wallpaper.file, 'preview.jpg']) {
    await copyFile(join(directory, file), join(target, file)).catch(() => undefined);
  }
  // 上游多数主题没带预览图，这里用 sips 缩一张，避免面板里只剩色块
  const preview = join(target, 'preview.jpg');
  const hasPreview = await stat(preview).then((info) => info.isFile()).catch(() => false);
  if (!hasPreview) {
    await exec('/usr/bin/sips', ['-Z', '720', '-s', 'format', 'jpeg', join(target, v2.wallpaper.file), '--out', preview])
      .catch(() => console.warn(`预览图生成失败: ${item.id}`));
  }
  entries.push({ id: item.id, name: v2.name, appearance: v2.appearance, wallpaper: v2.wallpaper.file });
  copied += 1;
}

await writeFile(join(assets, 'catalog.json'), `${JSON.stringify(entries, null, 2)}\n`);

// 把 gallery.css 切成「调色板层」与「结构层」，结构层按 hub 版本存放
const css = await readFile(join(source, 'gallery.css'), 'utf8');
const lines = css.split('\n');
const splitIndex = lines.findIndex((line) => line.trim() === 'color: var(--foreground) !important;');
if (splitIndex < 0) throw new Error('找不到 gallery.css 的切分点');
const palette = `${lines.slice(0, splitIndex).join('\n')}\n}\n`;
const bodyRule = lines.slice(splitIndex, splitIndex + 4).join('\n');
const structure = `body.theme-standalone {\n${bodyRule}\n}\n${lines.slice(splitIndex + 5).join('\n')}`;
await writeFile(join(assets, 'palette.css'), palette);
await writeFile(join(assets, 'structure', 'v2.36.css'), structure);
await writeFile(join(assets, 'structure', 'base.css'), `body.theme-standalone {\n${bodyRule}\n}\n`);

const versions = await readdir(join(assets, 'structure'));
console.log(`themes: ${copied}（跳过 ${missing}）`);
console.log(`palette.css: ${palette.split('\n').length} 行, structure: ${structure.split('\n').length} 行`);
console.log(`structure 目录: ${versions.join(', ')}`);
