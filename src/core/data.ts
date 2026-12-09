// Level registry. JSON files in data/ are the source of truth.
//
// Level 1 lists its stations in full. Levels 2 to 5 take stations, stop order and
// segment lengths from data/levels/<id>.stations.json (generated from MTA open data
// by scripts/build-data.ts) and size each station from its real weekday entries.

import type { LevelDef, LevelLine, LevelStation, WaveDef } from './level';
import l1 from '../../data/levels/01-shuttle.json';
import w1 from '../../data/waves/01-shuttle.json';
import l2 from '../../data/levels/02-l.json';
import g2 from '../../data/levels/02-l.stations.json';
import w2 from '../../data/waves/02-l.json';
import l3 from '../../data/levels/03-7.json';
import g3 from '../../data/levels/03-7.stations.json';
import w3 from '../../data/waves/03-7.json';
import l4 from '../../data/levels/04-tsq.json';
import g4 from '../../data/levels/04-tsq.stations.json';
import w4 from '../../data/waves/04-tsq.json';
import l5 from '../../data/levels/05-qbl.json';
import g5 from '../../data/levels/05-qbl.stations.json';
import w5 from '../../data/waves/05-qbl.json';
import l6 from '../../data/levels/06-system.json';
import g6 from '../../data/levels/06-system.stations.json';
import w6 from '../../data/waves/06-system.json';

export interface GeneratedStations {
  stations: { id: string; name: string; gtfs: string[]; routes: string[]; weekdayEntries: number; x: number; y: number; label?: 'n' | 's' }[];
  lines: { id: string; route: string; stations: string[]; expressStops?: string[] }[];
  segments: { a: string; b: string; length: number }[];
}

/** How a generated level turns ridership into station parameters. */
export interface DemandModel {
  /** Share of weekday entries in the busiest hour. */
  peakShare: number;
  /** Game scale: fraction of real riders simulated. */
  scale: number;
  /** Target utilization of turnstiles and stairs at base demand. */
  util: number;
  turnstileRate: number;
  stairsRate: number;
  minTurnstiles: number;
  minStairs: number;
  /** Platform K = kBase + kPerRate * (riders per second), clamped. */
  kBase: number;
  kPerRate: number;
  kMax: number;
  /** closeBacklog = closeShare * K. */
  closeShare: number;
}

type LineTuning = Omit<LevelLine, 'stations' | 'expressStops'> & { stations?: string[]; expressStops?: string[] };

export interface GeneratedLevelFile extends Omit<LevelDef, 'stations' | 'lines' | 'segments' | 'waves'> {
  demand: DemandModel;
  lines: LineTuning[];
  /** Per-station overrides by complex id, applied after sizing. */
  stationOverrides?: Record<string, Partial<LevelStation>>;
}

/** Turn real weekday entries into a station's queueing parameters. */
export function sizeStation(entries: number, d: DemandModel): Pick<LevelStation, 'rate' | 'turnstiles' | 'turnstileRate' | 'stairs' | 'stairsRate' | 'platformK' | 'closeBacklog' | 'attract'> {
  const rate = (entries * d.peakShare * d.scale) / 3600;
  const turnstiles = Math.max(d.minTurnstiles, Math.ceil(rate / (d.turnstileRate * d.util)));
  const stairs = Math.max(d.minStairs, Math.ceil(rate / (d.stairsRate * d.util)));
  const platformK = Math.round(Math.min(d.kMax, d.kBase + d.kPerRate * rate) / 10) * 10;
  return {
    rate: Math.round(rate * 1000) / 1000,
    turnstiles,
    turnstileRate: d.turnstileRate,
    stairs,
    stairsRate: d.stairsRate,
    platformK,
    closeBacklog: Math.round(platformK * d.closeShare),
    attract: Math.max(0.05, Math.round((entries / 10000) * 100) / 100),
  };
}

function generated(file: unknown, gen: unknown, waves: unknown): LevelDef {
  const f = file as GeneratedLevelFile;
  const g = gen as GeneratedStations;
  const stations: LevelStation[] = g.stations.map((s) => ({
    id: s.id,
    name: s.name,
    gtfs: s.gtfs,
    x: s.x,
    y: s.y,
    label: s.label,
    ...sizeStation(s.weekdayEntries, f.demand),
    ...(f.stationOverrides?.[s.id] ?? {}),
  }));
  const lines: LevelLine[] = f.lines.map((l) => {
    const gl = g.lines.find((x) => x.id === l.id);
    if (!gl) throw new Error(`${f.id}: line ${l.id} missing from generated data`);
    return { ...l, stations: l.stations ?? gl.stations, expressStops: l.expressStops ?? gl.expressStops } as LevelLine;
  });
  const { demand: _d, stationOverrides: _o, ...rest } = f;
  return { ...(rest as Omit<LevelDef, 'stations' | 'lines' | 'segments' | 'waves'>), stations, lines, segments: g.segments, waves: waves as WaveDef[] };
}

function level(def: unknown, waves: unknown): LevelDef {
  return { ...(def as Omit<LevelDef, 'waves'>), waves: waves as WaveDef[] };
}

export const LEVELS: LevelDef[] = [
  level(l1, w1),
  generated(l2, g2, w2),
  generated(l3, g3, w3),
  generated(l4, g4, w4),
  generated(l5, g5, w5),
  generated(l6, g6, w6),
];

export function levelById(id: string): LevelDef | undefined {
  return LEVELS.find((l) => l.id === id);
}
