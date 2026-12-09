// Plays every wave headless with scripted strategies and prints win or loss,
// so difficulty can be tuned without playing by hand.
//   npm run balance            all levels
//   npm run balance -- 01      levels whose id starts with 01

import { LEVELS } from '../src/core/data';
import { buildScenario, buy, canBuy, newLevelState, settleWave, UPGRADES, type LevelDef, type LevelState } from '../src/core/level';
import { Sim } from '../src/sim';

type Strategy = (level: LevelDef, state: LevelState, last: Sim | null) => void;

const strategies: Record<string, Strategy> = {
  // never spends anything
  idle: () => {},
  // spends on the worst station first, then line capacity, cheapest effective upgrade each time
  greedy: (level, state, last) => {
    for (let guard = 0; guard < 20; guard++) {
      const options: { id: string; target: string; score: number }[] = [];
      // read the forecast like a player would: stations named by the next wave's events
      const wave = level.waves[state.wave];
      const flagged = new Set<string>();
      for (const e of wave.events) {
        if (e.type === 'rush' && e.stations !== 'all') e.stations.forEach((s) => flagged.add(s));
        if (e.type === 'burst') flagged.add(e.station);
      }
      const stationScore = (id: string) => {
        const fromForecast = flagged.has(id) ? 300 : 0;
        if (!last) return 1 + fromForecast;
        const st = last.stationById(id)!;
        return fromForecast + st.stats.lost + st.stats.closures * 400 + (st.stats.maxPlat / st.K) * 50;
      };
      for (const s of level.stations) {
        for (const id of ['turnstiles', 'stairs', 'platform']) if (canBuy(level, state, id, s.id).ok) options.push({ id, target: s.id, score: stationScore(s.id) / UPGRADES.find((u) => u.id === id)!.cost });
      }
      for (const l of level.lines) {
        const load = last ? last.lines.find((x) => x.id === l.id)!.stats.peakLoad / last.lines.find((x) => x.id === l.id)!.cap : 1;
        for (const id of ['trains', 'cars', 'controllers']) if (canBuy(level, state, id, l.id).ok) options.push({ id, target: l.id, score: (load * 300) / UPGRADES.find((u) => u.id === id)!.cost });
      }
      if (canBuy(level, state, 'signals', 'all').ok) options.push({ id: 'signals', target: 'all', score: 0.2 });
      if (!options.length) break;
      options.sort((a, b) => b.score - a.score);
      buy(level, state, options[0].id, options[0].target);
    }
  },
  // tries each sensible purchase in a headless trial run and keeps the one that helps most
  oracle: (level, state) => {
    const trial = () => {
      const sim = new Sim(buildScenario(level, state, 777));
      sim.runToEnd();
      const m = sim.m;
      return { sim, score: (m.arrived ? m.lost / m.arrived : 0) + 0.08 * m.closures };
    };
    const wave = level.waves[state.wave];
    let cur = trial();
    for (let step = 0; step < 8 && cur.score > 0.03; step++) {
      const worst = [...cur.sim.stations].sort((a, b) => b.stats.lost + b.stats.closures * 300 - (a.stats.lost + a.stats.closures * 300)).slice(0, 4);
      const cands: [string, string][] = [];
      for (const st of worst) for (const id of ['turnstiles', 'stairs', 'platform']) cands.push([id, st.id]);
      for (const l of level.lines) for (const id of ['trains', 'cars', 'controllers', 'express']) cands.push([id, l.id]);
      cands.push(['signals', 'all']);
      if (wave.events.some((e) => e.type === 'closure')) cands.push(['bus', 'all']);
      let best: { id: string; t: string; score: number } | null = null;
      for (const [id, t] of cands) {
        if (!canBuy(level, state, id, t).ok) continue;
        const saved = JSON.stringify(state);
        buy(level, state, id, t);
        const r = trial();
        Object.assign(state, JSON.parse(saved));
        const cost = UPGRADES.find((u) => u.id === id)!.cost;
        const gain = (cur.score - r.score) / cost;
        if (gain > 0 && (!best || gain > (cur.score - best.score) / UPGRADES.find((u) => u.id === best!.id)!.cost)) best = { id, t, score: r.score };
      }
      if (!best) break;
      buy(level, state, best.id, best.t);
      cur = trial();
    }
  },
  // sizes each stage against the forecast peak using the queueing formulas
  planner: (level, state) => {
    const wave = level.waves[state.wave];
    const peakProfile = Math.max(...wave.profile.map(([, m]) => m));
    const peak = new Map<string, number>();
    for (const s of level.stations) peak.set(s.id, s.rate * peakProfile);
    for (const e of wave.events) {
      if (e.type === 'rush') for (const s of level.stations) if (e.stations === 'all' || e.stations.includes(s.id)) peak.set(s.id, peak.get(s.id)! * e.mult);
      if (e.type === 'burst') peak.set(e.station, peak.get(e.station)! + e.riders / e.dur);
    }
    const sc = () => buildScenario(level, state, 1);
    for (let guard = 0; guard < 30; guard++) {
      const scen = sc();
      let bought = false;
      for (const s of scen.stations) {
        const lam = peak.get(s.id)! * 1.1;
        if (s.turnstiles * s.turnstileRate < lam && buy(level, state, 'turnstiles', s.id)) { bought = true; break; }
        if (s.stairs * s.stairsRate < lam && buy(level, state, 'stairs', s.id)) { bought = true; break; }
      }
      if (bought) continue;
      for (const l of scen.lines) {
        const sim = new Sim(scen);
        const line = sim.lines.find((x) => x.id === l.id)!;
        const cap = (3600 / line.headway) * line.cap;
        const demand = Math.max(...l.paths[0].map((p) => peak.get(p.node) ?? 0)) * 3600 * 1.1;
        if (cap < demand && (buy(level, state, 'trains', l.id) || buy(level, state, 'cars', l.id))) { bought = true; break; }
        // the platform must hold everyone who arrives between two trains: lambda x H < K
        for (const p of l.paths[0]) {
          const st = scen.stations.find((x) => x.id === p.node)!;
          if ((peak.get(st.id) ?? 0) * line.headway > 0.8 * st.platformK && (buy(level, state, 'trains', l.id) || buy(level, state, 'platform', st.id))) { bought = true; break; }
        }
        if (bought) break;
      }
      if (!bought) break;
    }
  },
};

function play(level: LevelDef, strat: Strategy, seed: number) {
  const state = newLevelState(level);
  let last: Sim | null = null;
  const rows: string[] = [];
  for (let w = 0; w < level.waves.length; w++) {
    state.wave = w;
    strat(level, state, last);
    const sim = new Sim(buildScenario(level, state, seed * 1000 + w));
    sim.runToEnd();
    const r = settleWave(level, state, sim.m);
    rows.push(`    wave ${w + 1} ${level.waves[w].name.padEnd(16)} arrived ${String(r.arrived).padStart(6)}  lost ${(r.lostPct * 100).toFixed(1).padStart(5)}%  closures ${r.closures}  budget ${state.budget}${r.failed ? '  FAIL' : ''}`);
    last = sim;
    if (r.failed) return { win: false, rows };
  }
  return { win: true, rows };
}

const filter = process.argv[2] ?? '';
for (const level of LEVELS.filter((l) => l.id.startsWith(filter))) {
  console.log(`\n${level.num}. ${level.title}`);
  for (const [name, strat] of Object.entries(strategies)) {
    let wins = 0;
    const seeds = [1, 2, 3];
    const runs = seeds.map((s) => play(level, strat, s));
    for (const r of runs) if (r.win) wins++;
    console.log(`  ${name.padEnd(7)} ${wins}/${seeds.length} wins`);
    for (const row of runs[0].rows) console.log(row);
  }
}
