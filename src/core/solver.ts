// A search player: tries each sensible purchase in a headless trial run and keeps
// the one that saves the most riders per dollar. Used by the balance script, to
// generate the professor-mode solutions, and for the analyst report's counterfactual.

import { Sim } from '../sim/sim';
import { buildScenario, buy, canBuy, UPGRADES, type LevelDef, type LevelState } from './level';

export interface Purchase {
  id: string;
  target: string;
}

/** Lost share plus a penalty per closure: lower is better. */
export function waveScore(m: { arrived: number; lost: number; closures: number }): number {
  return (m.arrived ? m.lost / m.arrived : 0) + 0.08 * m.closures;
}

export function trialRun(level: LevelDef, state: LevelState, seed: number): Sim {
  const sim = new Sim(buildScenario(level, state, seed));
  sim.runToEnd();
  return sim;
}

/** Candidate purchases worth testing: the worst stations' entry stages, every line, system tools. */
export function candidates(level: LevelDef, state: LevelState, last: Sim, stationCount = 4): Purchase[] {
  const wave = level.waves[state.wave];
  const worst = [...last.stations]
    .sort((a, b) => b.stats.lost + b.stats.closures * 300 - (a.stats.lost + a.stats.closures * 300))
    .slice(0, stationCount);
  const out: Purchase[] = [];
  for (const st of worst) for (const id of ['turnstiles', 'stairs', 'platform']) out.push({ id, target: st.id });
  for (const l of level.lines) for (const id of ['trains', 'cars', 'controllers', 'express']) out.push({ id, target: l.id });
  out.push({ id: 'signals', target: 'all' });
  if (wave.events.some((e) => e.type === 'closure')) out.push({ id: 'bus', target: 'all' });
  return out.filter((p) => canBuy(level, state, p.id, p.target).ok);
}

function clone(state: LevelState): LevelState {
  return JSON.parse(JSON.stringify(state)) as LevelState;
}

/** Score each single purchase against doing nothing more. Best first. */
export function rankSingles(level: LevelDef, state: LevelState, seed: number, base?: Sim): { p: Purchase; score: number; gainPerDollar: number }[] {
  const cur = base ?? trialRun(level, state, seed);
  const s0 = waveScore(cur.m);
  const rows: { p: Purchase; score: number; gainPerDollar: number }[] = [];
  for (const p of candidates(level, state, cur)) {
    const st = clone(state);
    buy(level, st, p.id, p.target);
    const sc = waveScore(trialRun(level, st, seed).m);
    const cost = UPGRADES.find((u) => u.id === p.id)!.cost;
    rows.push({ p, score: sc, gainPerDollar: (s0 - sc) / cost });
  }
  rows.sort((a, b) => b.gainPerDollar - a.gainPerDollar);
  return rows;
}

/** Buy greedily until the wave looks safe or nothing helps. Mutates state; returns what it bought. */
export function solveWave(level: LevelDef, state: LevelState, seed = 777, target = 0.03, maxSteps = 8): Purchase[] {
  const bought: Purchase[] = [];
  let cur = trialRun(level, state, seed);
  for (let step = 0; step < maxSteps && waveScore(cur.m) > target; step++) {
    const best = rankSingles(level, state, seed, cur)[0];
    if (!best || best.gainPerDollar <= 0) break;
    buy(level, state, best.p.id, best.p.target);
    bought.push(best.p);
    cur = trialRun(level, state, seed);
  }
  return bought;
}
