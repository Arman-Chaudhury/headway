// Scenario definitions: everything the engine needs to run one wave.
// All times are seconds, distances meters, rates per second.

export type Shape = 'circle' | 'diamond' | 'square' | 'hex' | 'triangle' | 'pill';

export interface StationDef {
  id: string;
  name: string;
  x: number;
  y: number;
  /** Turnstiles: c parallel servers, each with exponential service at turnstileRate. */
  turnstiles: number;
  turnstileRate: number;
  /** Stairs: second stage of the tandem queue. */
  stairs: number;
  stairsRate: number;
  /** Platform buffer capacity K (riders). */
  platformK: number;
  /** Station closes when turnstile queue + stairs queue + blocked riders exceeds this. */
  closeBacklog: number;
  /** Transfer passage: servers, rate per server, and walk time after the bottleneck. */
  passageServers?: number;
  passageRate?: number;
  passageWalk?: number;
  /** Base riders per second entering here when the time-of-day multiplier is 1. */
  rate: number;
  /** Relative weight as a destination. */
  attract: number;
  /** If false, riders appear directly on the platform (used by tests). */
  entry?: boolean;
  /** Which side of the line the name plate sits on (rendering only). */
  label?: 'n' | 's';
}

/** One node on a service path. `track` names the track used to reach this node. */
export interface PathNode {
  node: string;
  track: string;
  stop: boolean;
}

export interface LineDef {
  id: string;
  label: string;
  color: number;
  shape: Shape;
  fleet: number;
  cars: number;
  capPerCar: number;
  /** Local pattern for direction 0 and direction 1. */
  paths: [PathNode[], PathNode[]];
  /** Optional express pattern (same endpoints, fewer stops, maybe other tracks). */
  expressPaths?: [PathNode[], PathNode[]];
  /** 0 = express off. n = every n-th train runs express. */
  expressEvery?: number;
  /** Minimum layover at a terminal before the train can leave again. */
  turnback: number;
  dwellBase: number;
  dwellPerBoard: number;
  dwellPerAlight: number;
  dwellMax: number;
  accel: number;
  decel: number;
  vmax: number;
  /** Fixed scheduled headway. If omitted the headway is cycle time / fleet. */
  headway?: number;
  /** Terminal dispatch: 'even' slots, or 'exp' random gaps (tests only). */
  dispatch?: 'even' | 'exp';
  /** Rendering only: sideways offset of the drawn line, in board units, for shared corridors. */
  drawOffset?: number;
}

export interface SegmentDef {
  a: string;
  b: string;
  length: number;
  vmax?: number;
}

export interface RiderModel {
  /** Patience is lognormal with this median (s) and log-sd. */
  patienceMedian: number;
  patienceSigma: number;
  /** Balking: join probability falls linearly from 1 at q0 to 0 at q1 riders in the turnstile line. */
  balkQ0: number;
  balkQ1: number;
}

export type WaveEvent =
  | { type: 'rush'; at: number; dur: number; stations: string[] | 'all'; mult: number }
  | { type: 'signal'; at: number; dur: number; segs: [string, string][]; vmax: number }
  | { type: 'sick'; at: number; dur: number; station: string; hold: number }
  | { type: 'burst'; at: number; dur: number; station: string; riders: number }
  | { type: 'closure'; at: number; dur: number; segs: [string, string][] }
  | { type: 'weekend'; at: number; dur: number; line: string; headwayMult: number }
  | { type: 'blizzard'; at: number; dur: number; speed: number; dwell: number; ridership: number };

export interface Scenario {
  seed: number;
  stations: StationDef[];
  lines: LineDef[];
  segments: SegmentDef[];
  /** Minimum time between two trains entering the same segment (signal system). */
  sMin: number;
  riders: RiderModel;
  /** Station cooldown after a closure (s). */
  closeCooldown: number;
  /** Time-of-day demand multiplier, piecewise constant, keyed by wave time. */
  profile: { t: number; m: number }[];
  events: WaveEvent[];
  /** Wave length (s) after warmup. */
  duration: number;
  /** Warmup (s) before the wave clock starts. Not counted in stats. */
  warmup: number;
  /** Temporary shuttle bus links around closures. */
  buses?: BusDef[];
}

export interface BusDef {
  id: string;
  a: string;
  b: string;
  /** Riders per bus, seconds between buses, and seconds of road travel. */
  capacity: number;
  headway: number;
  travel: number;
}

export type Command =
  | { type: 'hold'; train: number; seconds: number }
  | { type: 'skip'; train: number }
  | { type: 'shortTurn'; train: number }
  | { type: 'addTrain'; line: string }
  | { type: 'express'; line: string; every: number };

export interface TimedCommand {
  t: number;
  cmd: Command;
}
