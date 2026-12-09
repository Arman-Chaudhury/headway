// Level data and campaign rules. Plain TypeScript: used by the game, tests and balance script.

import { simpleLine } from '../sim/build';
import type { BusDef, LineDef, Scenario, Shape, StationDef, WaveEvent } from '../sim/types';

export interface LevelStation {
  id: string;
  name: string;
  gtfs?: string[];
  x: number;
  y: number;
  label?: 'n' | 's';
  turnstiles: number;
  turnstileRate: number;
  stairs: number;
  stairsRate: number;
  platformK: number;
  closeBacklog: number;
  rate: number;
  attract: number;
  passageServers?: number;
  passageRate?: number;
  passageWalk?: number;
}

export interface LevelLine {
  id: string;
  label: string;
  shape: Shape;
  color?: number;
  stations: string[];
  expressStops?: string[];
  expressTrack?: boolean;
  /** Track names shared with other lines on a common corridor, e.g. ["QX-0", "QX-1"]. */
  tracks?: [string, string];
  /** Sideways draw offset for lines that share a corridor. */
  offset?: number;
  fleet: number;
  maxFleet: number;
  cars: number;
  maxCars: number;
  capPerCar: number;
  turnback: number;
  dwellBase: number;
  dwellPerBoard: number;
  dwellPerAlight: number;
  vmax: number;
}

export interface WaveDef {
  id: string;
  name: string;
  /** Clock time at the start of the wave, "HH:MM". */
  start: string;
  /** Minutes. */
  duration: number;
  /** [minute, multiplier] pairs, piecewise constant. */
  profile: [number, number][];
  forecast: string;
  tip?: string;
  events: WaveEvent[];
}

export interface LevelDef {
  id: string;
  num: number;
  title: string;
  subtitle: string;
  blurb: string;
  scale: number;
  /** Draw each station's full tandem queue (few-station levels). */
  detail?: boolean;
  /** Many stations: small lamps and gauges, angled labels. */
  compact?: boolean;
  /** Where the station data comes from, shown in the level card. */
  source?: string;
  stations: LevelStation[];
  lines: LevelLine[];
  segments: { a: string; b: string; length: number; vmax?: number }[];
  sMin: number;
  budget: number;
  income: { perWave: number; perRider: number };
  lose: { maxClosures: number; maxLostPct: number };
  riders: { patienceMedian: number; patienceSigma: number; balkQ0: number; balkQ1: number };
  closeCooldown: number;
  warmup: number;
  upgrades: string[];
  waves: WaveDef[];
}

export type UpgradeScope = 'station' | 'line' | 'system';

export interface UpgradeDef {
  id: string;
  name: string;
  scope: UpgradeScope;
  /** 'level' = permanent for the rest of the level, 'wave' = bought for one wave. */
  lifetime: 'level' | 'wave';
  cost: number;
  max: number;
  icon: string;
  param: string;
  explain: string;
}

export const UPGRADES: UpgradeDef[] = [
  { id: 'trains', name: 'Add Train', scope: 'line', lifetime: 'level', cost: 260, max: 8, icon: 'train', param: 'headway H', explain: 'One more train in the fleet. Headway H = cycle time / fleet, so service rate rises.' },
  { id: 'cars', name: 'Longer Trains', scope: 'line', lifetime: 'level', cost: 180, max: 6, icon: 'longer', param: 'batch size b', explain: 'One more car on every train. Batch size b grows by one car of riders.' },
  { id: 'turnstiles', name: 'Extra Turnstiles', scope: 'station', lifetime: 'level', cost: 90, max: 4, icon: 'turnstile', param: 'servers c', explain: 'Two more turnstiles. The M/M/c entry queue gets c + 2 parallel servers.' },
  { id: 'stairs', name: 'Wider Stairs', scope: 'station', lifetime: 'level', cost: 140, max: 3, icon: 'stairs', param: 'stair rate mu', explain: 'Stairs and transfer passages move 35% more riders per second: a higher service rate for stage two.' },
  { id: 'platform', name: 'Platform Extension', scope: 'station', lifetime: 'level', cost: 200, max: 3, icon: 'platform', param: 'buffer K', explain: 'Room for 40% more riders. A larger buffer K before riders back up the stairs.' },
  { id: 'controllers', name: 'Platform Controllers', scope: 'line', lifetime: 'wave', cost: 70, max: 1, icon: 'controller', param: 'dwell per rider', explain: 'Staff on every platform for one wave. Dwell time per boarding rider drops 40%.' },
  { id: 'signals', name: 'Signal Upgrade', scope: 'system', lifetime: 'level', cost: 380, max: 2, icon: 'signal', param: 'separation s', explain: 'Modern signals let trains follow closer: minimum separation s falls 30%.' },
  { id: 'express', name: 'Express Service', scope: 'line', lifetime: 'wave', cost: 60, max: 1, icon: 'express', param: 'stop pattern', explain: 'Every second train skips local stops for one wave. Faster cycle, fewer stops served.' },
  { id: 'bus', name: 'Shuttle Buses', scope: 'system', lifetime: 'wave', cost: 150, max: 2, icon: 'bus', param: 'bypass link', explain: 'Buses around a closed segment for one wave. Low capacity, but riders get through. A second fleet halves the time between buses.' },
];

export const DISPATCH = {
  hold: { name: 'Hold', key: 'H', cost: 10, cooldown: 120, seconds: 90, icon: 'hold', explain: 'Hold 90 s so the gap behind closes up.' },
  shortTurn: { name: 'Short Turn', key: 'T', cost: 25, cooldown: 300, icon: 'shortturn', explain: 'Unload at the next stop, then reverse to fill a gap.' },
  skip: { name: 'Skip Stop', key: 'K', cost: 15, cooldown: 180, icon: 'skip', explain: 'Run through the next stop to make up time.' },
} as const;

export type DispatchKind = keyof typeof DISPATCH;

export interface LevelState {
  levelId: string;
  wave: number;
  budget: number;
  /** Permanent upgrade counts, keyed `${upgrade}:${target}`. */
  perm: Record<string, number>;
  /** Upgrades bought for the next wave only. */
  waveBuys: Record<string, number>;
  closures: number;
  served: number;
  lost: number;
  results: WaveResult[];
}

export interface WaveResult {
  wave: number;
  served: number;
  lost: number;
  arrived: number;
  closures: number;
  income: number;
  lostPct: number;
  meanTrip: number;
  failed: boolean;
}

export function newLevelState(level: LevelDef): LevelState {
  return { levelId: level.id, wave: 0, budget: level.budget, perm: {}, waveBuys: {}, closures: 0, served: 0, lost: 0, results: [] };
}

export function upgradeKey(id: string, target: string): string {
  return `${id}:${target}`;
}

export function upgradeCount(state: LevelState, id: string, target: string): number {
  const k = upgradeKey(id, target);
  return (state.perm[k] ?? 0) + (state.waveBuys[k] ?? 0);
}

export function canBuy(level: LevelDef, state: LevelState, id: string, target: string): { ok: boolean; why?: string } {
  const u = UPGRADES.find((x) => x.id === id);
  if (!u || !level.upgrades.includes(id)) return { ok: false, why: 'Not available here' };
  if (state.budget < u.cost) return { ok: false, why: 'Not enough budget' };
  const n = upgradeCount(state, id, target);
  let max = u.max;
  if (id === 'trains') {
    const line = level.lines.find((l) => l.id === target);
    if (line) max = Math.min(max, line.maxFleet - line.fleet);
  }
  if (id === 'cars') {
    const line = level.lines.find((l) => l.id === target);
    if (line) max = Math.min(max, line.maxCars - line.cars);
  }
  if (id === 'express') {
    const line = level.lines.find((l) => l.id === target);
    if (!line?.expressStops) return { ok: false, why: 'No express track' };
  }
  if (id === 'bus' && !level.waves[state.wave]?.events.some((e) => e.type === 'closure')) return { ok: false, why: 'Only during closures' };
  if (n >= max) return { ok: false, why: 'Maxed out' };
  return { ok: true };
}

export function buy(level: LevelDef, state: LevelState, id: string, target: string): boolean {
  if (!canBuy(level, state, id, target).ok) return false;
  const u = UPGRADES.find((x) => x.id === id)!;
  const k = upgradeKey(id, target);
  state.budget -= u.cost;
  if (u.lifetime === 'level') state.perm[k] = (state.perm[k] ?? 0) + 1;
  else state.waveBuys[k] = (state.waveBuys[k] ?? 0) + 1;
  return true;
}

export function parseClock(s: string): number {
  const [h, m] = s.split(':').map(Number);
  return h * 3600 + m * 60;
}

export function clockString(sec: number): string {
  const s = ((Math.floor(sec) % 86400) + 86400) % 86400;
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
}

/** The seed the game uses for a wave, so solutions and reports replay what the player saw. */
export function gameSeed(level: LevelDef, wave: number): number {
  return 1000 * level.num + wave + 1;
}

/** Build the engine scenario for the current wave, with every purchased upgrade applied. */
export function buildScenario(level: LevelDef, state: LevelState, seed: number): Scenario {
  const wave = level.waves[state.wave];
  const n = (id: string, t: string) => upgradeCount(state, id, t);
  const stations: StationDef[] = level.stations.map((s) => ({
    id: s.id,
    name: s.name,
    x: s.x,
    y: s.y,
    label: s.label,
    turnstiles: s.turnstiles + 2 * n('turnstiles', s.id),
    turnstileRate: s.turnstileRate,
    stairs: s.stairs,
    stairsRate: s.stairsRate * Math.pow(1.35, n('stairs', s.id)),
    platformK: Math.round(s.platformK * Math.pow(1.4, n('platform', s.id))),
    closeBacklog: s.closeBacklog,
    rate: s.rate,
    attract: s.attract,
    passageServers: s.passageServers,
    passageRate: s.passageRate !== undefined ? s.passageRate * Math.pow(1.35, n('stairs', s.id)) : undefined,
    passageWalk: s.passageWalk,
  }) as StationDef);
  const lines: LineDef[] = level.lines.map((l) => {
    const ctl = n('controllers', l.id) > 0 ? 0.6 : 1;
    const def = simpleLine({
      id: l.id,
      label: l.label,
      color: l.color,
      shape: l.shape,
      stations: l.stations,
      expressStops: l.expressStops,
      expressTrack: l.expressTrack,
      tracks: l.tracks,
      drawOffset: l.offset,
      fleet: l.fleet + n('trains', l.id),
      cars: l.cars + n('cars', l.id),
      capPerCar: l.capPerCar,
      turnback: l.turnback,
      dwellBase: l.dwellBase,
      dwellPerBoard: l.dwellPerBoard * ctl,
      dwellPerAlight: l.dwellPerAlight * ctl,
      vmax: l.vmax,
    });
    def.expressEvery = n('express', l.id) > 0 ? 2 : 0;
    return def;
  });
  return {
    seed,
    stations,
    lines,
    segments: level.segments,
    sMin: level.sMin * Math.pow(0.7, n('signals', 'all')),
    riders: level.riders,
    closeCooldown: level.closeCooldown,
    profile: wave.profile.map(([min, m]) => ({ t: min * 60, m })),
    events: wave.events,
    duration: wave.duration * 60,
    warmup: level.warmup,
    buses: n('bus', 'all') > 0 ? busesFor(wave, n('bus', 'all')) : [],
  };
}

/** One bus link across each closure: from the station before the gap to the one after. */
export function busesFor(wave: WaveDef, fleets = 1): BusDef[] {
  const out: BusDef[] = [];
  wave.events.forEach((e, i) => {
    if (e.type !== 'closure' || e.segs.length === 0) return;
    out.push({ id: `bus${i}`, a: e.segs[0][0], b: e.segs[e.segs.length - 1][1], capacity: 80, headway: 120 / fleets, travel: 240 + 150 * e.segs.length });
  });
  return out;
}

/** Close out a wave: income, totals, and whether the level is lost. */
export function settleWave(
  level: LevelDef, state: LevelState,
  m: { arrived: number; served: number; lost: number; closures: number; tripTimeSum: number },
): WaveResult {
  const lostPct = m.arrived ? m.lost / m.arrived : 0;
  const income = Math.round(level.income.perWave + level.income.perRider * m.served);
  state.closures += m.closures;
  state.served += m.served;
  state.lost += m.lost;
  state.budget += income;
  const failed = lostPct > level.lose.maxLostPct || state.closures > level.lose.maxClosures;
  const res: WaveResult = {
    wave: state.wave, served: m.served, lost: m.lost, arrived: m.arrived, closures: m.closures,
    income, lostPct, meanTrip: m.served ? m.tripTimeSum / m.served : 0, failed,
  };
  state.results.push(res);
  state.waveBuys = {};
  return res;
}

/** Stars for the level select: 3 = no closures and under a third of the loss limit. */
export function starsFor(level: LevelDef, state: LevelState): number {
  const arrived = state.results.reduce((a, r) => a + r.arrived, 0);
  const lostPct = arrived ? state.lost / arrived : 0;
  if (state.closures === 0 && lostPct < level.lose.maxLostPct / 3) return 3;
  if (state.closures <= 1 && lostPct < (level.lose.maxLostPct * 2) / 3) return 2;
  return 1;
}
