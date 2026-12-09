import { simpleLine, type Scenario, type StationDef } from '../src/sim';

export function station(id: string, x: number, over: Partial<StationDef> = {}): StationDef {
  return {
    id, name: id, x, y: 0,
    turnstiles: 4, turnstileRate: 0.5, stairs: 3, stairsRate: 1.2,
    platformK: 600, closeBacklog: 400, rate: 0, attract: 1,
    ...over,
  };
}

export function baseScenario(over: Partial<Scenario>): Scenario {
  return {
    seed: 1,
    stations: [],
    lines: [],
    segments: [],
    sMin: 60,
    riders: { patienceMedian: Infinity, patienceSigma: 0, balkQ0: Infinity, balkQ1: Infinity },
    closeCooldown: 300,
    profile: [],
    events: [],
    duration: 3600,
    warmup: 0,
    ...over,
  };
}

/** Two crossing lines X (A-H-B) and Y (C-H-D) with a transfer at H, stressed on purpose. */
export function busyNetwork(seed: number): Scenario {
  const st = [
    station('A', 0, { rate: 0.5, platformK: 120, closeBacklog: 80, turnstiles: 2 }),
    station('H', 100, { rate: 0.6, platformK: 150, passageServers: 1, passageRate: 0.6, passageWalk: 40 }),
    station('B', 200, { rate: 0.3 }),
    station('C', 100, { rate: 0.4, platformK: 90, stairs: 1, stairsRate: 0.5 }),
    station('D', 100, { rate: 0.2 }),
  ];
  st[3].y = -100;
  st[4].y = 100;
  return baseScenario({
    seed,
    stations: st,
    lines: [
      simpleLine({ id: 'X', stations: ['A', 'H', 'B'], fleet: 4, cars: 4, capPerCar: 60 }),
      simpleLine({ id: 'Y', stations: ['C', 'H', 'D'], fleet: 3, cars: 4, capPerCar: 60 }),
    ],
    segments: [
      { a: 'A', b: 'H', length: 1500 },
      { a: 'H', b: 'B', length: 1200 },
      { a: 'C', b: 'H', length: 1000 },
      { a: 'H', b: 'D', length: 1100 },
    ],
    riders: { patienceMedian: 600, patienceSigma: 0.5, balkQ0: 20, balkQ1: 60 },
    events: [
      { type: 'rush', at: 600, dur: 1200, stations: ['A', 'C'], mult: 2.5 },
      { type: 'signal', at: 900, dur: 600, segs: [['A', 'H']], vmax: 4 },
      { type: 'sick', at: 1500, dur: 60, station: 'H', hold: 240 },
      { type: 'burst', at: 2000, dur: 300, station: 'B', riders: 400 },
    ],
    duration: 3600,
    warmup: 900,
  });
}
