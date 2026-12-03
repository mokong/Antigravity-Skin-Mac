import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomic } from './lib/atomic.mjs';

export const defaultState = {
  version: 2,
  selectedThemeId: undefined,
  enabled: true,
  wallpapers: [],
  settings: {
    videoOnBattery: 'poster',
    structureVersion: 'auto',
  },
};

export async function loadState(dataDir) {
  const path = join(dataDir, 'state.json');
  const text = await readFile(path, 'utf8').catch(() => '');
  if (!text) return structuredClone(defaultState);
  try {
    const parsed = JSON.parse(text);
    return {
      ...structuredClone(defaultState),
      ...parsed,
      settings: { ...defaultState.settings, ...(parsed.settings ?? {}) },
    };
  } catch {
    return structuredClone(defaultState);
  }
}

export async function saveState(dataDir, state) {
  await writeAtomic(join(dataDir, 'state.json'), `${JSON.stringify(state, null, 2)}\n`);
}
