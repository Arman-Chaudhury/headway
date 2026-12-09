import { levelById } from '../../src/core/data';
import { buildScenario, buy, newLevelState } from '../../src/core/level';
import { Sim, RS } from '../../src/sim';
const level = levelById('03-7')!;
const state = newLevelState(level);
state.wave = 3; state.budget = 9999;
buy(level, state, 'bus', 'all'); buy(level, state, 'bus', 'all');
const sim = new Sim(buildScenario(level, state, 1003));
const q = sim.stationById('c461')!;
for (let t = sim.sc.warmup + 200; t <= sim.end; t += 120) {
  sim.runUntil(t);
  const dest = new Map<string, number>();
  q.plat.forEachValid((r, k) => r.state === RS.PLAT && r.tok === k && r.where === q.idx, (r) => {
    const leg = r.legs[r.leg];
    const key = `${sim.stations[leg.to].name}`;
    dest.set(key, (dest.get(key) ?? 0) + 1);
  });
  const trainsHere = sim.trains.filter((tr) => tr.berth && tr.svc.path[tr.pi].st === q.idx).map((tr) => `${tr.id}:d${tr.dir}:${tr.state}`);
  console.log(Math.round(t - sim.sc.warmup), 'plat', q.platN, 'tq', q.tqN, 'sq', q.sqN, 'blk', q.blockedN, 'busQ', sim.buses.map((b) => b.qN.join('/')).join(' '), 'trains', trainsHere.join(','), [...dest].map(([k, v]) => `${k}=${v}`).join(' '));
}
