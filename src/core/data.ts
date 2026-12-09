// Level registry. JSON files in data/ are the source of truth for stations, lines and waves.

import type { LevelDef, WaveDef } from './level';
import l1 from '../../data/levels/01-shuttle.json';
import w1 from '../../data/waves/01-shuttle.json';

function level(def: unknown, waves: unknown): LevelDef {
  return { ...(def as Omit<LevelDef, 'waves'>), waves: waves as WaveDef[] };
}

export const LEVELS: LevelDef[] = [level(l1, w1)];

export function levelById(id: string): LevelDef | undefined {
  return LEVELS.find((l) => l.id === id);
}
