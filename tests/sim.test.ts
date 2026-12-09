import { describe, expect, it } from 'vitest';
import { erlangC, headwayWait, Sim, simpleLine, makeProfile, posAt, Rng, TS } from '../src/sim';
import { baseScenario, busyNetwork, station } from './fixtures';

describe('theory', () => {
  it('Erlang C matches the M/M/1 closed form when c = 1', () => {
    const r = erlangC(0.8, 1, 1);
    // M/M/1: Wq = rho / (mu - lambda)
    expect(r.Wq).toBeCloseTo(0.8 / 0.2, 10);
    expect(r.pWait).toBeCloseTo(0.8, 10);
  });

  it('Erlang C known value (c = 2, a = 1)', () => {
    // a = 1 Erlang on 2 servers: P(wait) = 1/3
    expect(erlangC(1, 1, 2).pWait).toBeCloseTo(1 / 3, 10);
  });

  it('even headways give half the mean headway', () => {
    const h = headwayWait([300, 300, 300, 300])!;
    expect(h.wait).toBeCloseTo(150, 10);
    expect(h.bunchingWait).toBeCloseTo(0, 10);
  });
});

describe('motion', () => {
  it('covers the segment length in the profile time', () => {
    const p = makeProfile(1200, 18, 1.1, 1.2, 0, 0);
    expect(posAt(p, p.T)).toBeCloseTo(1200, 6);
    expect(posAt(p, p.T / 2)).toBeGreaterThan(400);
    const short = makeProfile(80, 18, 1.1, 1.2, 0, 0);
    expect(short.vp).toBeLessThan(18);
    expect(posAt(short, short.T)).toBeCloseTo(80, 6);
  });
});

describe('rng', () => {
  it('is reproducible and has the right exponential mean', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    let s = 0;
    for (let i = 0; i < 100000; i++) {
      const x = a.exp(2);
      expect(x).toBe(b.exp(2));
      s += x;
    }
    expect(s / 100000).toBeCloseTo(0.5, 2);
  });
});

describe('turnstiles are an M/M/c queue', () => {
  it('mean wait and utilization within 5% of Erlang C over 200,000 riders', () => {
    const lambda = 0.8; // riders per second
    const mu = 1 / 3.5; // one rider every 3.5 s per turnstile
    const c = 4;
    const duration = 200000 / lambda;
    const sim = new Sim(
      baseScenario({
        seed: 7,
        stations: [
          station('A', 0, { rate: lambda, attract: 0, turnstiles: c, turnstileRate: mu, stairs: 100, stairsRate: 50, platformK: 1e9, closeBacklog: Infinity }),
          station('B', 100, { attract: 1 }),
        ],
        lines: [simpleLine({ id: 'S', stations: ['A', 'B'], fleet: 4, cars: 1, capPerCar: 1e6, dwellPerBoard: 0, dwellPerAlight: 0 })],
        segments: [{ a: 'A', b: 'B', length: 600 }],
        duration,
      }),
    );
    sim.runToEnd();
    const s = sim.stations[0].stats;
    expect(s.tWaitN).toBeGreaterThan(195000);
    const theory = erlangC(lambda, mu, c);
    const wq = s.tWaitSum / s.tWaitN;
    const util = s.tBusyArea / (c * duration);
    expect(Math.abs(wq - theory.Wq) / theory.Wq).toBeLessThan(0.05);
    expect(Math.abs(util - theory.rho) / theory.rho).toBeLessThan(0.05);
  });
});

describe('platform wait is E[H^2] / (2 E[H]) when trains never fill', () => {
  function run(dispatch: 'even' | 'exp', seed: number) {
    const sim = new Sim(
      baseScenario({
        seed,
        sMin: 20,
        stations: [
          station('A', 0, { attract: 0 }),
          station('M', 100, { rate: 0.25, attract: 0, entry: false, platformK: 1e9 }),
          station('B', 200, { attract: 1 }),
        ],
        lines: [
          simpleLine({
            id: 'T', stations: ['A', 'M', 'B'], fleet: 40, cars: 1, capPerCar: 1e9, headway: 300,
            dispatch, dwellBase: 20, dwellPerBoard: 0, dwellPerAlight: 0, turnback: 30,
          }),
        ],
        segments: [{ a: 'A', b: 'M', length: 900 }, { a: 'M', b: 'B', length: 900 }],
        duration: 240000,
        warmup: 3600,
      }),
    );
    sim.runToEnd();
    const rec = [...sim.headways.values()].find((r) => r.station === 1 && r.dir === 0)!;
    const h: number[] = [];
    for (let i = 1; i < rec.times.length; i++) h.push(rec.times[i] - rec.times[i - 1]);
    return { measured: rec.waitSum / rec.waitN, theory: headwayWait(h)!, n: rec.waitN };
  }

  it('even headways: wait is half the headway', () => {
    const r = run('even', 3);
    expect(r.n).toBeGreaterThan(50000);
    expect(r.theory.cv).toBeLessThan(0.01);
    expect(Math.abs(r.measured - r.theory.wait) / r.theory.wait).toBeLessThan(0.05);
    expect(Math.abs(r.measured - 150) / 150).toBeLessThan(0.05);
  });

  it('random headways: wait matches E[H^2] / (2 E[H]), well above E[H] / 2', () => {
    const r = run('exp', 4);
    expect(r.theory.cv).toBeGreaterThan(0.5);
    expect(Math.abs(r.measured - r.theory.wait) / r.theory.wait).toBeLessThan(0.05);
    expect(r.measured).toBeGreaterThan(r.theory.evenWait * 1.3);
  });
});

describe('rider conservation', () => {
  it('arrived = served + lost + in system, checked against the queues themselves', () => {
    for (const seed of [1, 2, 3]) {
      const sim = new Sim(busyNetwork(seed));
      for (let t = 300; t <= sim.end; t += 300) {
        sim.runUntil(t);
        expect(sim.arrived).toBe(sim.served + sim.lost + sim.live.size);
        expect(sim.structuralCount()).toBe(sim.live.size);
        for (const st of sim.stations) {
          expect(st.platN).toBeGreaterThanOrEqual(0);
          expect(st.tqN).toBeGreaterThanOrEqual(0);
          expect(st.sServing + st.sHeld).toBeLessThanOrEqual(st.s);
        }
      }
      // the stressed network must exercise every loss path
      expect(sim.m.balked + sim.m.reneged + sim.m.turnedAway).toBeGreaterThan(0);
      expect(sim.stations[1].stats.transfers).toBeGreaterThan(0);
      expect(sim.served).toBeGreaterThan(1000);
    }
  });
});

describe('determinism', () => {
  function play(seed: number) {
    const sim = new Sim(busyNetwork(seed));
    sim.runUntil(1500);
    const tr = sim.trains.find((t) => t.state !== TS.LAYOVER)!;
    sim.apply({ type: 'hold', train: tr.id, seconds: 90 });
    sim.runUntil(2200);
    sim.apply({ type: 'addTrain', line: 'X' });
    sim.runToEnd();
    return JSON.stringify({ m: sim.m, s: sim.stations.map((s) => s.stats), served: sim.served });
  }
  it('same seed and same actions give the same result', () => {
    expect(play(11)).toBe(play(11));
    expect(play(11)).not.toBe(play(12));
  });
});

describe('trains', () => {
  it('a long hold makes the following trains bunch', () => {
    function cv(hold: boolean) {
      const sim = new Sim(
        baseScenario({
          seed: 5,
          sMin: 40,
          stations: ['P', 'Q', 'R', 'S', 'U'].map((id, i) => station(id, i * 100, { rate: 0.3, platformK: 5000, closeBacklog: 1e9 })),
          lines: [simpleLine({ id: 'L', stations: ['P', 'Q', 'R', 'S', 'U'], fleet: 10, headway: 240 })],
          segments: [],
          duration: 3600,
          warmup: 1800,
        }),
      );
      sim.runUntil(1800 + 600);
      if (hold) {
        const tr = sim.trains.find((t) => t.state !== TS.LAYOVER && t.dir === 0 && t.pi <= 1)!;
        sim.apply({ type: 'hold', train: tr.id, seconds: 420 });
      }
      sim.runToEnd();
      const rec = [...sim.headways.values()].find((r) => r.station === 3 && r.dir === 0)!;
      const h: number[] = [];
      for (let i = 1; i < rec.times.length; i++) h.push(rec.times[i] - rec.times[i - 1]);
      return headwayWait(h)!.cv;
    }
    expect(cv(true)).toBeGreaterThan(cv(false) + 0.2);
  });

  it('never carries more riders than its capacity, and trains keep their order on a segment', () => {
    const sim = new Sim(busyNetwork(9));
    for (let t = 60; t <= sim.end; t += 60) {
      sim.runUntil(t);
      for (const tr of sim.trains) expect(tr.riders.length).toBeLessThanOrEqual(tr.line.cap);
      for (const seg of sim.segs.values()) {
        for (let i = 1; i < seg.trains.length; i++) expect(seg.trains[i].segT0).toBeGreaterThanOrEqual(seg.trains[i - 1].segT0 + sim.sc.sMin - 1e-9);
      }
    }
  });
});
