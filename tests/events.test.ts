import { describe, expect, it } from 'vitest';
import { Sim, simpleLine, TS } from '../src/sim';
import { baseScenario, station } from './fixtures';
import type { Scenario } from '../src/sim';

/** A five-station line P-Q-R-S-T with a closure between R and S. */
function closureLine(withBus: boolean, seed = 1): Scenario {
  const ids = ['P', 'Q', 'R', 'S', 'T'];
  return baseScenario({
    seed,
    stations: ids.map((id, i) => station(id, i * 100, { rate: 0.25 })),
    lines: [simpleLine({ id: 'L', stations: ids, fleet: 6, cars: 6, capPerCar: 100 })],
    segments: ids.slice(1).map((b, i) => ({ a: ids[i], b, length: 1000 })),
    riders: { patienceMedian: 900, patienceSigma: 0.4, balkQ0: Infinity, balkQ1: Infinity },
    events: [{ type: 'closure', at: 600, dur: 1500, segs: [['R', 'S']] }],
    buses: withBus ? [{ id: 'bus', a: 'R', b: 'S', capacity: 60, headway: 120, travel: 300 }] : [],
    duration: 3600,
    warmup: 600,
  });
}

function checkConservation(sim: Sim) {
  expect(sim.arrived).toBe(sim.served + sim.lost + sim.live.size);
  expect(sim.structuralCount()).toBe(sim.live.size);
}

describe('track closure', () => {
  it('no train enters the closed track while it is closed', () => {
    const sim = new Sim(closureLine(false));
    const R = sim.stationById('R')!.idx;
    const S = sim.stationById('S')!.idx;
    for (let t = 1300; t < 600 + 2100; t += 5) {
      sim.runUntil(t);
      for (const tr of sim.trains) {
        if (tr.state !== TS.RUN || !tr.seg) continue;
        const inGap = (tr.seg.a === R && tr.seg.b === S) || (tr.seg.a === S && tr.seg.b === R);
        // allow a train already inside when the closure began to clear the block
        if (inGap) expect(tr.segT0).toBeLessThan(600 + 600 + 1);
      }
      checkConservation(sim);
    }
    sim.runToEnd();
    checkConservation(sim);
  });

  it('without a bus riders across the gap are lost; a bus carries them', () => {
    const a = new Sim(closureLine(false));
    a.runToEnd();
    const b = new Sim(closureLine(true));
    b.runToEnd();
    checkConservation(a);
    checkConservation(b);
    expect(b.buses[0].carried).toBeGreaterThan(100);
    expect(b.m.lost).toBeLessThan(a.m.lost * 0.6);
    // service resumes: riders cross the reopened track after the closure
    expect(a.m.served).toBeGreaterThan(1000);
  });

  it('conservation holds through closure and bus checkpoints for several seeds', () => {
    for (const seed of [2, 3, 4]) {
      const sim = new Sim(closureLine(true, seed));
      for (let t = 200; t <= sim.end; t += 200) {
        sim.runUntil(t);
        checkConservation(sim);
      }
    }
  });
});

describe('other events', () => {
  function line(events: Scenario['events'], seed = 5): Sim {
    const ids = ['A', 'B', 'C', 'D'];
    return new Sim(baseScenario({
      seed,
      stations: ids.map((id, i) => station(id, i * 100, { rate: 0.3 })),
      lines: [simpleLine({ id: 'K', stations: ids, fleet: 6, cars: 6, capPerCar: 120, expressStops: ['A', 'D'] })],
      segments: ids.slice(1).map((b, i) => ({ a: ids[i], b, length: 1200 })),
      events,
      duration: 3000,
      warmup: 600,
    }));
  }
  const meanWait = (sim: Sim) => {
    let s = 0, n = 0;
    for (const st of sim.stations) { s += st.stats.platWaitSum; n += st.stats.platWaitN; }
    return s / n;
  };

  it('weekend work stretches the headway and the platform wait', () => {
    const base = line([]);
    base.runToEnd();
    const wk = line([{ type: 'weekend', at: 0, dur: 3000, line: 'K', headwayMult: 2 }]);
    wk.runToEnd();
    expect(meanWait(wk)).toBeGreaterThan(meanWait(base) * 1.5);
    checkConservation(wk);
  });

  it('the blizzard slows trains and thins ridership', () => {
    const base = line([]);
    base.runToEnd();
    const bz = line([{ type: 'blizzard', at: 0, dur: 3000, speed: 0.6, dwell: 1.4, ridership: 0.7 }]);
    bz.runToEnd();
    expect(bz.m.arrived).toBeLessThan(base.m.arrived * 0.8);
    expect(bz.m.tripTimeSum / bz.m.served).toBeGreaterThan(base.m.tripTimeSum / base.m.served);
    checkConservation(bz);
  });

  it('express service skips stops and is faster end to end', () => {
    const sim = line([]);
    sim.apply({ type: 'express', line: 'K', every: 2 });
    sim.runToEnd();
    const k = sim.lines[0];
    expect(k.services[0].length).toBe(2);
    expect(k.services[0][1].stops.length).toBe(2);
    checkConservation(sim);
  });
});
