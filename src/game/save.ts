// Progress and settings in localStorage. Everything degrades to defaults if storage is blocked.

import type { LevelState } from '../core/level';

export interface Settings {
  master: number;
  sfx: number;
  ambient: number;
  colorblind: boolean;
  speed: 1 | 2 | 4;
}

export interface Progress {
  unlocked: number; // highest level number playable
  stars: Record<string, number>;
  current?: LevelState; // a level in progress, resumable between waves
}

const SKEY = 'headway.settings.v1';
const PKEY = 'headway.progress.v1';

export const DEFAULT_SETTINGS: Settings = { master: 0.7, sfx: 0.8, ambient: 0.5, colorblind: false, speed: 1 };

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, v: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage unavailable: keep playing without saving */
  }
}

export function loadSettings(): Settings {
  return read(SKEY, DEFAULT_SETTINGS);
}

export function saveSettings(s: Settings): void {
  write(SKEY, s);
}

export function loadProgress(): Progress {
  return read<Progress>(PKEY, { unlocked: 1, stars: {} });
}

export function saveProgress(p: Progress): void {
  write(PKEY, p);
}
