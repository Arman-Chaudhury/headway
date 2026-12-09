// A fictional network that runs behind the title screen. No real names.

import { simpleLine, type Scenario, type StationDef } from '../../sim';
import { LINE_COLORS } from '../theme';

function st(id: string, x: number, y: number, rate: number): StationDef {
  return {
    id, name: id, x, y, turnstiles: 4, turnstileRate: 0.5, stairs: 3, stairsRate: 1,
    platformK: 260, closeBacklog: 300, rate, attract: 1,
  };
}

export function demoScenario(seed: number): Scenario {
  const stations = [
    st('a1', 80, 300, 0.25), st('a2', 420, 300, 0.4), st('a3', 760, 420, 0.35), st('hub', 1060, 540, 0.6),
    st('a5', 1360, 540, 0.3), st('a6', 1660, 660, 0.3), st('a7', 1880, 660, 0.2),
    st('b1', 1060, 60, 0.2), st('b2', 1060, 300, 0.3), st('b4', 1060, 800, 0.35), st('b5', 900, 1000, 0.2),
    st('c1', 120, 860, 0.2), st('c2', 480, 860, 0.3), st('c3', 760, 700, 0.3), st('c5', 1360, 300, 0.3), st('c6', 1700, 140, 0.2),
  ];
  return {
    seed,
    stations,
    lines: [
      simpleLine({ id: 'A', color: LINE_COLORS.L, shape: 'diamond', stations: ['a1', 'a2', 'a3', 'hub', 'a5', 'a6', 'a7'], fleet: 7, cars: 8, headway: 150 }),
      simpleLine({ id: 'B', color: LINE_COLORS['7'], shape: 'circle', stations: ['b1', 'b2', 'hub', 'b4', 'b5'], fleet: 5, cars: 8, headway: 180 }),
      simpleLine({ id: 'C', color: LINE_COLORS.A, shape: 'hex', stations: ['c1', 'c2', 'c3', 'hub', 'c5', 'c6'], fleet: 6, cars: 8, headway: 170 }),
    ],
    segments: [],
    sMin: 50,
    riders: { patienceMedian: 900, patienceSigma: 0.4, balkQ0: 80, balkQ1: 200 },
    closeCooldown: 200,
    profile: [{ t: 0, m: 1 }],
    events: [{ type: 'rush', at: 200, dur: 900, stations: ['hub'], mult: 3.2 }],
    duration: 7200,
    warmup: 900,
  };
}
