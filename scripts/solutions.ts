// Generates data/solutions.json: for every level, the purchases that win each wave
// and why, as shown in professor mode. Each wave is solved on a search seed and then
// replayed on the seed the game itself uses, so the recorded result is what a player sees.
//   npm run solutions            (all levels)
//   npm run solutions -- 06      (one level, merged into the file)

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { LEVELS } from '../src/core/data';
import { buildScenario, buy, newLevelState, settleWave, UPGRADES, type LevelDef, type LevelState } from '../src/core/level';
import { solveWave, trialRun, type Purchase } from '../src/core/solver';
import { Sim } from '../src/sim';
import { gameSeed } from '../src/core/level';

const fmtT = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

/** Why a purchase helps, from what a trial run of the wave measured before buying it. */
function explain(level: LevelDef, state: LevelState, p: Purchase, k: number, sim: Sim): string {
  const T = sim.sc.duration;
  const st = sim.stations.find((x) => x.id === p.target);
  const line = sim.lines.find((x) => x.id === p.target);
  const r2 = (x: number) => x.toFixed(2);
  switch (p.id) {
    case 'turnstiles': {
      const rho = st!.stats.tBusyArea / (st!.c * T);
      return `${st!.name}: the ${st!.c} gates ran at utilization rho = ${r2(rho)} over the wave, and riders waited ${Math.round(st!.stats.tWaitSum / Math.max(1, st!.stats.tWaitN))} s on average to get through. ${2 * k} more gates cut rho to about ${r2((rho * st!.c) / (st!.c + 2 * k))}, and the Erlang C wait falls steeply as rho drops.`;
    }
    case 'stairs': {
      const rho = st!.stats.sBusyArea / (st!.s * T);
      const wait = Math.round(st!.stats.sWaitSum / Math.max(1, st!.stats.sWaitN));
      const hub = sim.lines.filter((l) => l.services.flat().some((sv) => sv.order.has(st!.idx))).length > 1;
      return `${st!.name}: the stairs, the second queue after the gates, ran at rho = ${r2(rho)}${wait >= 2 ? ` with a ${wait} s mean wait` : ''}.${hub ? ' This is a transfer station, so the upgrade also widens the passages between platforms, where changing riders queue; that is where most of the gain comes from.' : ''} Each upgrade makes them 35% faster.`;
    }
    case 'platform':
      return `${st!.name}: the platform peaked at ${st!.stats.maxPlat} riders against room for K = ${st!.K}. A full platform stops the stairs, and the queue backs up to the street. Each upgrade adds 40% more room.`;
    case 'trains':
    {
      const full = line!.stats.peakLoad / line!.cap;
      return `Line ${line!.def.label}: trains came every ${fmtT(line!.headway)} and the fullest carried ${Math.round(full * 100)}% of capacity. ${k > 1 ? `${k} more trains shorten` : 'One more train shortens'} the headway H = cycle / fleet (fleet ${line!.trains.length} to ${line!.trains.length + k}). ${full >= 0.8 ? 'That raises capacity 3600 / H x b where trains were full.' : 'Trains were not full, so the gain is time: the mean platform wait is about H / 2, and fewer riders run out of patience.'}`;
    }
    case 'cars':
      return `Line ${line!.def.label}: the fullest train carried ${Math.round((line!.stats.peakLoad / line!.cap) * 100)}% of its ${line!.cap} places. More cars raise the batch size b, so each departure clears more of the platform.`;
    case 'controllers':
      return `Line ${line!.def.label}: dwell time grows with every rider boarding, and a long dwell holds up every train behind it. Platform controllers cut dwell 40% for this wave, which shortens the round trip and so the headway.`;
    case 'signals':
      return `All lines: the minimum separation between trains falls from ${Math.round(sim.sc.sMin)} s to ${Math.round(sim.sc.sMin * 0.7)} s, so bunched trains recover faster and a slow block holds fewer of them.`;
    case 'express':
      return `Line ${line!.def.label}: every second train runs express this wave. The faster round trip shortens the headway where the crowds are, at the cost of fewer trains at local stops.`;
    case 'bus':
      return `Shuttle buses across the closed track for this wave${k > 1 ? ', with a second fleet to halve the bus headway' : ''}. Without them, riders who need to cross the gap have no path and are lost.`;
    default:
      return UPGRADES.find((u) => u.id === p.id)?.explain ?? '';
  }
}

function apply(level: LevelDef, state: LevelState, p: Purchase, k: number): void {
  for (let i = 0; i < k; i++) buy(level, state, p.id, p.target);
}

const only = process.argv[2];
const out: Record<string, unknown> = existsSync('data/solutions.json') ? JSON.parse(readFileSync('data/solutions.json', 'utf8')) : {};
for (const level of LEVELS.filter((l) => !only || l.id.startsWith(only))) {
  const state = newLevelState(level);
  const waves: unknown[] = [];
  let won = true;
  for (let w = 0; w < level.waves.length; w++) {
    state.wave = w;
    const before = JSON.parse(JSON.stringify(state)) as LevelState;
    const bought = solveWave(level, state);
    // group repeats, keep first-purchase order, and explain each group from a trial run before it
    const groups: { p: Purchase; k: number }[] = [];
    for (const p of bought) {
      const g = groups.find((x) => x.p.id === p.id && x.p.target === p.target);
      if (g) g.k++;
      else groups.push({ p, k: 1 });
    }
    const notes: { id: string; target: string; count: number; cost: number; name: string; why: string; saved: number }[] = [];
    const walk = before;
    let sim0 = trialRun(level, walk, 777);
    for (const { p, k } of groups) {
      const u = UPGRADES.find((x) => x.id === p.id)!;
      const tname = level.stations.find((s) => s.id === p.target)?.name ?? (p.target === 'all' ? 'all lines' : `line ${p.target}`);
      const why = explain(level, walk, p, k, sim0);
      apply(level, walk, p, k);
      const sim1 = trialRun(level, walk, 777);
      const saved = sim0.m.lost - sim1.m.lost;
      notes.push({ id: p.id, target: p.target, count: k, cost: u.cost * k, name: `${u.name}${k > 1 ? ` x${k}` : ''}: ${tname}`, why, saved });
      sim0 = sim1;
    }
    const sim = new Sim(buildScenario(level, state, gameSeed(level, w)));
    sim.runToEnd();
    const r = settleWave(level, state, sim.m);
    waves.push({ wave: w + 1, name: level.waves[w].name, buys: notes, lostPct: Math.round(r.lostPct * 1000) / 10, closures: r.closures, budgetAfter: state.budget });
    console.log(`${level.title} w${w + 1}: ${bought.map((b) => `${b.id}:${b.target}`).join(' ') || '(nothing)'}  lost ${(r.lostPct * 100).toFixed(1)}%  closures ${r.closures}${r.failed ? '  FAIL' : ''}`);
    if (r.failed) {
      won = false;
      break;
    }
  }
  out[level.id] = { won, waves };
}
writeFileSync('data/solutions.json', JSON.stringify(out, null, 1) + '\n');
console.log('wrote data/solutions.json');
