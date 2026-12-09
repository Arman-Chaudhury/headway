// The analyst report: compares what the simulation measured with what the
// closed-form queueing results predict, for the wave that just ended.
// Everything here reads a finished Sim; nothing changes it.

import { erlangC, headwayWait, lineCapacityPerHour } from '../sim/theory';
import type { Sim } from '../sim';
import { buy, UPGRADES, type LevelDef, type LevelState } from './level';
import { candidates, trialRun, type Purchase } from './solver';

export interface TurnstileCheck {
  station: string;
  c: number;
  mu: number;
  /** Mean arrival rate at the gates over the wave (riders/s), from the simulation. */
  lambda: number;
  rhoTheory: number;
  rhoMeasured: number;
  /** Erlang C mean wait at the mean arrival rate (s); Infinity when unstable. */
  wqTheory: number;
  wqMeasured: number;
}

export interface LineCheck {
  id: string;
  label: string;
  headway: number;
  trainCap: number;
  capPerHour: number;
  /** Boardings per hour over the wave, simulation only. */
  boardPerHour: number;
  /** Fullest train relative to capacity, simulation only. */
  peakShare: number;
}

export interface HeadwayCheck {
  station: string;
  line: string;
  dir: number;
  meanH: number;
  /** E[H^2] / (2 E[H]) from the measured departure gaps. */
  wait: number;
  /** E[H] / 2: the wait with the same trains evenly spaced. */
  evenWait: number;
  /** Share of the wait caused by uneven spacing: Var(H) / E[H^2]. */
  bunchShare: number;
  cv: number;
  /** Mean platform wait of riders who boarded there, simulation only. */
  measured: number;
  riders: number;
}

export interface WaveAnalysis {
  turnstile: TurnstileCheck | null;
  lines: LineCheck[];
  headway: HeadwayCheck | null;
  takeaway: string;
}

export function analyzeWave(sim: Sim): WaveAnalysis {
  const T = sim.sc.duration;
  // turnstiles: the busiest gate line, measured utilization first
  let turnstile: TurnstileCheck | null = null;
  for (const st of sim.stations) {
    if (!st.entry || st.stats.tWaitN < 30) continue;
    const lambda = (st.stats.arrivals - st.stats.balked) / T;
    const rhoMeasured = st.stats.tBusyArea / (st.c * T);
    if (turnstile && rhoMeasured <= turnstile.rhoMeasured) continue;
    const ec = erlangC(lambda, st.muT, st.c);
    turnstile = {
      station: st.name, c: st.c, mu: st.muT, lambda,
      rhoTheory: ec.rho, rhoMeasured, wqTheory: ec.Wq, wqMeasured: st.stats.tWaitSum / st.stats.tWaitN,
    };
  }
  // line capacity against what riders actually used
  const lines: LineCheck[] = sim.lines.map((l) => ({
    id: l.id, label: l.def.label, headway: l.headway, trainCap: l.cap,
    capPerHour: lineCapacityPerHour(l.headway, l.cap),
    boardPerHour: (l.stats.boarded / T) * 3600,
    peakShare: l.cap ? l.stats.peakLoad / l.cap : 0,
  }));
  // headway variability: where uneven spacing cost riders the most total time
  let headway: HeadwayCheck | null = null;
  let bestCost = -1;
  for (const rec of sim.headways.values()) {
    if (rec.times.length < 6 || rec.waitN < 20) continue;
    const gaps: number[] = [];
    for (let i = 1; i < rec.times.length; i++) gaps.push(rec.times[i] - rec.times[i - 1]);
    const hw = headwayWait(gaps);
    if (!hw) continue;
    const cost = hw.bunchingWait * rec.waitN;
    if (cost <= bestCost) continue;
    bestCost = cost;
    headway = {
      station: sim.stations[rec.station].name, line: sim.lines[rec.line].def.label, dir: rec.dir,
      meanH: hw.meanH, wait: hw.wait, evenWait: hw.evenWait, bunchShare: hw.wait > 0 ? hw.bunchingWait / hw.wait : 0,
      cv: hw.cv, measured: rec.waitSum / rec.waitN, riders: rec.waitN,
    };
  }
  return { turnstile, lines, headway, takeaway: takeaway(sim, turnstile, lines, headway) };
}

function takeaway(sim: Sim, t: TurnstileCheck | null, lines: LineCheck[], h: HeadwayCheck | null): string {
  const lostTotal = sim.stations.reduce((a, s) => a + s.stats.lost, 0);
  const full = [...lines].sort((a, b) => b.peakShare - a.peakShare)[0];
  if (t && t.rhoTheory >= 1)
    return `The gates at ${t.station} were past capacity: riders arrived at ${t.lambda.toFixed(2)}/s but ${t.c} turnstiles clear only ${(t.c * t.mu).toFixed(2)}/s. When rho reaches 1 the queue has no steady state and grows until riders give up.`;
  if (full && full.peakShare >= 0.95)
    return `Line ${full.label} ran full: its fullest train carried ${Math.round(full.peakShare * 100)}% of capacity. Riders left on the platform wait a whole extra headway, so more trains (shorter H) or longer trains (bigger b) is where the next dollar goes.`;
  if (h && h.bunchShare >= 0.25)
    return `Uneven spacing cost the most time: at ${h.station} on the ${h.line}, ${Math.round(h.bunchShare * 100)}% of the wait for a train came from bunching, not from the schedule. Holding a train that runs close behind another evens the gaps.`;
  if (lostTotal === 0) return 'Every stage kept up. Utilization stayed below 1 everywhere, so queues stayed short.';
  return 'Losses came from short peaks, not a lasting overload: the average utilization was below 1, but a rush pushed it above 1 for a few minutes, and the queue built up faster than it drained.';
}

export interface Counterfactual {
  p: Purchase;
  name: string;
  cost: number;
  saved: number;
}

/**
 * The best single purchase in hindsight: replays the wave with each affordable
 * extra purchase on the same seed and reports the one that would have saved the
 * most riders. Runs one trial per step so the caller can spread the work out.
 */
export function* counterfactuals(level: LevelDef, pre: LevelState, seed: number, played: Sim): Generator<void, Counterfactual | null> {
  const baseline = trialRun(level, pre, seed).m.lost;
  yield;
  let best: Counterfactual | null = null;
  for (const p of candidates(level, pre, played, 3)) {
    const st = JSON.parse(JSON.stringify(pre)) as LevelState;
    buy(level, st, p.id, p.target);
    const saved = baseline - trialRun(level, st, seed).m.lost;
    const u = UPGRADES.find((x) => x.id === p.id)!;
    if (!best || saved / u.cost > best.saved / best.cost) {
      const tname = level.stations.find((s) => s.id === p.target)?.name ?? (p.target === 'all' ? 'all lines' : `line ${p.target}`);
      best = { p, name: `${u.name}, ${tname}`, cost: u.cost, saved };
    }
    yield;
  }
  return best && best.saved > 0 ? best : null;
}
