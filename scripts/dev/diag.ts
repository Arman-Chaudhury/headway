// Diagnostics for one wave: per-station losses and per-line service. npx tsx scripts/dev/diag.ts 02-l 2 [buy,buy...]
import { levelById } from '../../src/core/data';
import { buildScenario, buy, newLevelState } from '../../src/core/level';
import { Sim } from '../../src/sim';

const [lid, waveArg, buys] = process.argv.slice(2);
const level = levelById(lid)!;
const state = newLevelState(level);
state.wave = Number(waveArg) - 1;
state.budget = 99999;
for (const b of (buys ?? '').split(',').filter(Boolean)) {
  const [id, t] = b.split(':');
  if (!buy(level, state, id, t)) console.log('could not buy', b);
}
const sim = new Sim(buildScenario(level, state, 1000 + state.wave));
sim.runToEnd();
const m = sim.m;
console.log(`${level.title} / ${level.waves[state.wave].name}: arrived ${m.arrived} served ${m.served} lost ${m.lost} (${((m.lost / m.arrived) * 100).toFixed(1)}%) balk ${m.balked} renege ${m.reneged} away ${m.turnedAway} stranded ${m.stranded} closures ${m.closures}`);
for (const l of sim.lines) {
  console.log(`  line ${l.id}: fleet ${l.def.fleet} H ${l.headway.toFixed(0)}s cap ${l.cap} peakLoad ${l.stats.peakLoad} meanLoad ${(l.stats.loadSum / Math.max(1, l.stats.departures)).toFixed(0)} boarded ${l.stats.boarded}`);
}
const rows = sim.stations.map((st) => ({ st, lost: st.stats.lost }));
rows.sort((a, b) => b.lost - a.lost);
for (const { st } of rows.slice(0, 8)) {
  const w = st.stats.platWaitN ? st.stats.platWaitSum / st.stats.platWaitN : 0;
  console.log(`  ${st.name.padEnd(28)} rate ${st.def.rate.toFixed(2)} c ${st.c} s ${st.s} K ${st.K} arr ${st.stats.arrivals} lost ${st.stats.lost} (b${st.stats.balked} r${st.stats.reneged} a${st.stats.turnedAway}) maxPlat ${st.stats.maxPlat} wait ${w.toFixed(0)}s closures ${st.stats.closures}`);
}
