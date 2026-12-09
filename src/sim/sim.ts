// Discrete event simulation of a subway line or network.
// Plain TypeScript with no rendering imports, so it runs headless in tests.
//
// Rider flow at a station (tandem queue with blocking):
//   arrive -> [balk?] -> turnstile queue -> c turnstiles -> stairs queue -> s stair servers
//          -> platform (buffer K). If the platform is full, a rider who finished the
//          stairs keeps holding the stair server (blocking after service), so the
//          backlog spreads upstream to the stairs and turnstile queues.
// Trains are batch servers: on arrival they let riders off, then board FCFS up to
// remaining capacity. Trains cannot pass on a track and must keep a minimum
// separation between entries into a segment.

import { EventHeap } from './heap';
import { makeProfile, posAt, speedAt, type Profile } from './motion';
import { Rng } from './rng';
import type { Command, LineDef, PathNode, Scenario, StationDef, TimedCommand, WaveEvent, BusDef } from './types';

// ---------- runtime types ----------

export enum RS {
  TQ = 1, // waiting for a turnstile
  TSERV, // at a turnstile
  SQ, // waiting for the stairs
  SSERV, // on the stairs
  BLOCKED, // finished stairs or passage walk, waiting for platform space
  PLAT, // on the platform
  TRAIN, // riding
  PQ, // waiting at a transfer passage bottleneck
  PSERV, // in the passage bottleneck
  WALK, // walking the passage
  BUS, // riding a shuttle bus
  BUSQ, // waiting at a shuttle bus stop
  DONE,
  LOST,
}

export interface Leg {
  from: number;
  to: number;
  ok: Set<number>; // service ids that serve from -> to
}

export interface Rider {
  id: number;
  o: number;
  d: number;
  t0: number;
  patience: number;
  legs: Leg[];
  leg: number;
  state: RS;
  where: number; // station index of the current stage
  tok: number; // queue token for lazy deletion
  tStage: number; // time the current waiting stage started
  waited: number; // accumulated waiting time
  impatient: boolean; // patience ran out while in service
  holdsStair: boolean; // blocked rider still holding a stair server
  meas: boolean; // arrived after warmup, counted in stats
  ride: number; // time boarded
  rtok: number; // renege timer token
  bus?: number; // bus stop (bus index * 2 + direction) while in BUSQ or BUS
}

class Fifo {
  private items: Rider[] = [];
  private toks: number[] = [];
  private head = 0;
  push(r: Rider, tok: number): void {
    this.items.push(r);
    this.toks.push(tok);
  }
  /** Removes and returns the first entry that is still valid. */
  pop(valid: (r: Rider, tok: number) => boolean): Rider | undefined {
    while (this.head < this.items.length) {
      const r = this.items[this.head];
      const k = this.toks[this.head];
      this.head++;
      if (valid(r, k)) {
        this.compact();
        return r;
      }
    }
    this.compact();
    return undefined;
  }
  /** Live entries in order (for scanning and rendering). */
  forEachValid(valid: (r: Rider, tok: number) => boolean, fn: (r: Rider) => void): void {
    for (let i = this.head; i < this.items.length; i++) if (valid(this.items[i], this.toks[i])) fn(this.items[i]);
  }
  /** Keep only entries for which keep() is true. */
  filter(keep: (r: Rider, tok: number) => boolean): void {
    const ni: Rider[] = [];
    const nt: number[] = [];
    for (let i = this.head; i < this.items.length; i++) {
      if (keep(this.items[i], this.toks[i])) {
        ni.push(this.items[i]);
        nt.push(this.toks[i]);
      }
    }
    this.items = ni;
    this.toks = nt;
    this.head = 0;
  }
  private compact(): void {
    if (this.head > 1024 && this.head * 2 > this.items.length) {
      this.items = this.items.slice(this.head);
      this.toks = this.toks.slice(this.head);
      this.head = 0;
    }
  }
}

export interface StationStats {
  arrivals: number;
  balked: number;
  reneged: number;
  turnedAway: number;
  exits: number;
  tWaitSum: number;
  tWaitN: number;
  tBusyArea: number;
  tEntered: number;
  sWaitSum: number;
  sWaitN: number;
  sBusyArea: number;
  platArea: number;
  platWaitSum: number;
  platWaitN: number;
  maxPlat: number;
  closures: number;
  lost: number;
  transfers: number;
}

function emptyStationStats(): StationStats {
  return {
    arrivals: 0, balked: 0, reneged: 0, turnedAway: 0, exits: 0,
    tWaitSum: 0, tWaitN: 0, tBusyArea: 0, tEntered: 0,
    sWaitSum: 0, sWaitN: 0, sBusyArea: 0,
    platArea: 0, platWaitSum: 0, platWaitN: 0, maxPlat: 0,
    closures: 0, lost: 0, transfers: 0,
  };
}

export interface StationRT {
  idx: number;
  def: StationDef;
  id: string;
  name: string;
  x: number;
  y: number;
  c: number;
  muT: number;
  s: number;
  muS: number;
  K: number;
  closeBacklog: number;
  passS: number;
  muP: number;
  walk: number;
  entry: boolean;
  tq: Fifo;
  tqN: number;
  tBusy: number;
  sq: Fifo;
  sqN: number;
  sServing: number;
  sHeld: number;
  blocked: Fifo;
  blockedN: number;
  plat: Fifo;
  platN: number;
  pq: Fifo;
  pqN: number;
  pBusy: number;
  walking: number;
  closed: boolean;
  closeUntil: number;
  rateMult: number;
  rateAdd: number;
  arrTok: number;
  sickHold: number;
  lastT: number;
  stats: StationStats;
  /** Recent platform waits for the live panel (ring of last 64). */
  recentWaits: number[];
}

export interface SegRT {
  key: string;
  track: string;
  a: number;
  b: number;
  length: number;
  vmax: number;
  limit: number;
  closed: boolean;
  trains: Train[];
  waiting: Train[];
  lastEnter: number;
  lastEnd: number;
  retryAt: number;
}

export interface BerthRT {
  key: string;
  station: number;
  occ: Train | null;
  queue: Train[];
  terms: TermRT[];
}

export interface PathRT {
  st: number;
  track: string;
  stop: boolean;
  seg: SegRT | null; // hop into this node
  berth: BerthRT;
}

export interface Service {
  id: number;
  line: LineRT;
  dir: 0 | 1;
  express: boolean;
  path: PathRT[];
  order: Map<number, number>; // station index -> path index
  stops: number[]; // station indices where it stops, in order
}

export interface TermRT {
  line: LineRT;
  dir: 0 | 1;
  ready: Train[];
  nextSlot: number;
  slotEv: boolean;
}

export interface LineStats {
  boarded: number;
  alighted: number;
  departures: number;
  loadSum: number;
  peakLoad: number;
  trips: number;
}

export interface LineRT {
  idx: number;
  def: LineDef;
  id: string;
  cap: number;
  cars: number;
  trains: Train[];
  headway: number;
  headwayMult: number;
  expressEvery: number;
  expCount: number;
  cycle: number;
  services: [Service[], Service[]]; // [dir][0 = local, 1 = express]
  terms: [TermRT, TermRT];
  stats: LineStats;
  /** Riders demanding each hop of the local path, per direction (measured window). */
  hopDemand: [Float64Array, Float64Array];
}

export enum TS {
  LAYOVER = 1,
  DWELL,
  WAIT_DEPART,
  RUN,
  WAIT_BERTH,
  PASS,
}

export interface Train {
  id: number;
  line: LineRT;
  dir: 0 | 1;
  svc: Service;
  pi: number;
  state: TS;
  riders: Rider[];
  seg: SegRT | null;
  segT0: number;
  segT1: number;
  prof: Profile | null;
  berth: BerthRT | null;
  tok: number;
  holdExtra: number;
  skipNext: boolean;
  shortTurn: boolean;
  stopped: boolean; // stopped at the last node (affects departure speed)
  dwellStart: number;
  dwellEnd: number;
  lastBoard: number;
  lastAlight: number;
}

export interface HeadwayRec {
  station: number;
  line: number;
  dir: number;
  times: number[];
  waitSum: number;
  waitN: number;
}

export type FeedEvent =
  | { k: 'board'; t: number; st: number; train: number; n: number }
  | { k: 'alight'; t: number; st: number; train: number; n: number }
  | { k: 'close'; t: number; st: number }
  | { k: 'reopen'; t: number; st: number }
  | { k: 'renege'; t: number; st: number }
  | { k: 'event'; t: number; ev: WaveEvent; on: boolean };

enum EK {
  ARRIVE = 1,
  T_DONE,
  S_DONE,
  P_DONE,
  WALK_DONE,
  RENEGE,
  SEG_END,
  DWELL_END,
  PASS_DONE,
  SEG_RETRY,
  TERM_READY,
  TERM_SLOT,
  REOPEN,
  PROFILE,
  WAVE_EVENT,
  WARMUP_END,
  BUS_RUN,
  BUS_DONE,
}

/** Shuttle bus link around a closure. Direction 0 runs a -> b. */
export interface BusRT {
  def: BusDef;
  idx: number;
  a: number;
  b: number;
  active: boolean;
  q: [Fifo, Fifo];
  qN: [number, number];
  riding: number;
  tok: number;
  carried: number;
}

/** Service ids at or above this are bus links, not trains. */
export const BUS_BASE = 1_000_000;

interface Ev {
  t: number;
  seq: number;
  k: EK;
  r?: Rider;
  st?: StationRT;
  tr?: Train;
  seg?: SegRT;
  term?: TermRT;
  tok?: number;
  n?: number;
  wev?: WaveEvent;
  on?: boolean;
}

const PASS_SPEED = 9; // m/s through a station without stopping
const PASS_LENGTH = 160; // m, about one train length
const FOLLOW_GAP = 4; // s, minimum gap between two trains reaching the end of a segment

export class Sim {
  readonly sc: Scenario;
  now = 0;
  readonly end: number;
  readonly stations: StationRT[] = [];
  readonly lines: LineRT[] = [];
  readonly services: Service[] = [];
  readonly segs = new Map<string, SegRT>();
  readonly berths = new Map<string, BerthRT>();
  readonly trains: Train[] = [];
  readonly buses: BusRT[] = [];
  readonly headways = new Map<string, HeadwayRec>();
  readonly live = new Map<number, Rider>();
  readonly log: TimedCommand[] = [];
  feed: FeedEvent[] = [];

  // conservation counters (whole run, including warmup)
  arrived = 0;
  served = 0;
  lost = 0;
  // measured window counters
  m = { arrived: 0, served: 0, lost: 0, balked: 0, reneged: 0, turnedAway: 0, stranded: 0, closures: 0, tripTimeSum: 0 };

  measuring = false;
  globalSpeed = 1;
  dwellFactor = 1;
  rideFactor = 1;
  activeEvents: WaveEvent[] = [];

  private heap = new EventHeap<Ev>();
  private seq = 0;
  private nextRiderId = 1;
  private nextTok = 1;
  private nextTrainId = 1;
  private profileM = 1;
  private stIndex = new Map<string, number>();
  private routeCache = new Map<number, Leg[] | null>();
  private destCum = new Map<number, { cum: Float64Array; ids: number[] }>();

  private rArr: Rng;
  private rSvc: Rng;
  private rPat: Rng;
  private rDest: Rng;
  private rBalk: Rng;
  private rDisp: Rng;

  constructor(sc: Scenario) {
    this.sc = sc;
    this.end = sc.warmup + sc.duration;
    this.rArr = Rng.stream(sc.seed, 'arrivals');
    this.rSvc = Rng.stream(sc.seed, 'service');
    this.rPat = Rng.stream(sc.seed, 'patience');
    this.rDest = Rng.stream(sc.seed, 'destinations');
    this.rBalk = Rng.stream(sc.seed, 'balking');
    this.rDisp = Rng.stream(sc.seed, 'dispatch');
    this.build();
  }

  // ---------- construction ----------

  private build(): void {
    const sc = this.sc;
    sc.stations.forEach((d, i) => {
      this.stIndex.set(d.id, i);
      this.stations.push({
        idx: i, def: d, id: d.id, name: d.name, x: d.x, y: d.y,
        c: d.turnstiles, muT: d.turnstileRate, s: d.stairs, muS: d.stairsRate, K: d.platformK,
        closeBacklog: d.closeBacklog, passS: d.passageServers ?? 2, muP: d.passageRate ?? 1.5,
        walk: d.passageWalk ?? 60, entry: d.entry !== false,
        tq: new Fifo(), tqN: 0, tBusy: 0, sq: new Fifo(), sqN: 0, sServing: 0, sHeld: 0,
        blocked: new Fifo(), blockedN: 0, plat: new Fifo(), platN: 0,
        pq: new Fifo(), pqN: 0, pBusy: 0, walking: 0,
        closed: false, closeUntil: 0, rateMult: 1, rateAdd: 0, arrTok: 0, sickHold: 0,
        lastT: 0, stats: emptyStationStats(), recentWaits: [],
      });
    });
    sc.lines.forEach((def, li) => this.buildLine(def, li));
    (sc.buses ?? []).forEach((def, idx) => {
      const a = this.stIndex.get(def.a);
      const b = this.stIndex.get(def.b);
      if (a === undefined || b === undefined) throw new Error(`bus ${def.id}: unknown station`);
      this.buses.push({ def, idx, a, b, active: false, q: [new Fifo(), new Fifo()], qN: [0, 0], riding: 0, tok: 0, carried: 0 });
    });
    this.profileM = sc.profile.length ? sc.profile[0].m : 1;

    // initial trains: split between the two terminals
    for (const line of this.lines) {
      for (let k = 0; k < line.def.fleet; k++) this.spawnTrain(line, (k % 2) as 0 | 1, 0);
      line.terms[0].nextSlot = 0;
      line.terms[1].nextSlot = line.headway / 2;
    }
    for (const st of this.stations) this.reschedArrival(st);
    for (const p of sc.profile) this.push({ t: sc.warmup + p.t, k: EK.PROFILE, n: p.m });
    for (const ev of sc.events) {
      this.push({ t: sc.warmup + ev.at, k: EK.WAVE_EVENT, wev: ev, on: true });
      this.push({ t: sc.warmup + ev.at + ev.dur, k: EK.WAVE_EVENT, wev: ev, on: false });
    }
    this.push({ t: sc.warmup, k: EK.WARMUP_END });
    if (sc.warmup <= 0) this.measuring = true;
  }

  private seg(track: string, a: number, b: number): SegRT {
    const key = `${track}|${a}|${b}`;
    let s = this.segs.get(key);
    if (!s) {
      const A = this.sc.stations[a];
      const B = this.sc.stations[b];
      const def = this.sc.segments.find((x) => (x.a === A.id && x.b === B.id) || (x.a === B.id && x.b === A.id));
      const length = def ? def.length : Math.hypot(A.x - B.x, A.y - B.y) * 10;
      s = {
        key, track, a, b, length, vmax: def?.vmax ?? Infinity, limit: Infinity, closed: false,
        trains: [], waiting: [], lastEnter: -Infinity, lastEnd: -Infinity, retryAt: -1,
      };
      this.segs.set(key, s);
    }
    return s;
  }

  private berth(track: string, st: number): BerthRT {
    const key = `${track}|${st}`;
    let b = this.berths.get(key);
    if (!b) {
      b = { key, station: st, occ: null, queue: [], terms: [] };
      this.berths.set(key, b);
    }
    return b;
  }

  private resolvePath(nodes: PathNode[]): PathRT[] {
    return nodes.map((n, i) => {
      const st = this.stIndex.get(n.node);
      if (st === undefined) throw new Error(`unknown station ${n.node}`);
      const track = i === 0 ? nodes[1].track : n.track;
      const prev = i > 0 ? this.stIndex.get(nodes[i - 1].node)! : -1;
      return {
        st, track, stop: n.stop,
        seg: i > 0 ? this.seg(n.track, prev, st) : null,
        berth: this.berth(track, st),
      };
    });
  }

  private buildLine(def: LineDef, li: number): void {
    const line: LineRT = {
      idx: li, def, id: def.id, cap: def.cars * def.capPerCar, cars: def.cars, trains: [],
      headway: 0, headwayMult: 1, expressEvery: def.expressEvery ?? 0, expCount: 0, cycle: 0,
      services: [[], []],
      terms: [null!, null!],
      stats: { boarded: 0, alighted: 0, departures: 0, loadSum: 0, peakLoad: 0, trips: 0 },
      hopDemand: [new Float64Array(def.paths[0].length), new Float64Array(def.paths[1].length)],
    };
    for (const dir of [0, 1] as const) {
      const variants: [PathNode[], boolean][] = [[def.paths[dir], false]];
      if (def.expressPaths) variants.push([def.expressPaths[dir], true]);
      for (const [nodes, express] of variants) {
        const path = this.resolvePath(nodes);
        const order = new Map<number, number>();
        path.forEach((p, i) => order.set(p.st, i));
        const svc: Service = {
          id: this.services.length, line, dir, express, path, order,
          stops: path.filter((p) => p.stop).map((p) => p.st),
        };
        this.services.push(svc);
        line.services[dir].push(svc);
      }
      line.terms[dir] = { line, dir, ready: [], nextSlot: 0, slotEv: false };
    }
    for (const dir of [0, 1] as const) {
      for (const svc of line.services[dir]) {
        const b = svc.path[0].berth;
        if (!b.terms.includes(line.terms[dir])) b.terms.push(line.terms[dir]);
      }
    }
    this.lines.push(line);
    line.cycle = this.estimateCycle(line);
    this.updateHeadway(line);
  }

  /** Round trip estimate: run times at full speed plus nominal dwells and turnbacks. */
  estimateCycle(line: LineRT): number {
    const d = line.def;
    let t = 2 * d.turnback;
    for (const dir of [0, 1] as const) {
      const p = line.services[dir][0].path;
      for (let i = 1; i < p.length; i++) {
        const seg = p[i].seg!;
        t += makeProfile(seg.length, Math.min(d.vmax, seg.vmax), d.accel, d.decel, 0, 0).T;
      }
      t += p.filter((x) => x.stop).length * (d.dwellBase + 10 * (d.dwellPerBoard + d.dwellPerAlight));
    }
    return t;
  }

  updateHeadway(line: LineRT): void {
    const fleet = Math.max(1, line.trains.length || line.def.fleet);
    const base = line.def.headway ?? line.cycle / fleet;
    line.headway = Math.max(this.sc.sMin, base) * line.headwayMult;
  }

  private spawnTrain(line: LineRT, dir: 0 | 1, readyAt: number): Train {
    const tr: Train = {
      id: this.nextTrainId++, line, dir, svc: line.services[dir][0], pi: 0, state: TS.LAYOVER,
      riders: [], seg: null, segT0: 0, segT1: 0, prof: null, berth: null, tok: 0,
      holdExtra: 0, skipNext: false, shortTurn: false, stopped: true,
      dwellStart: 0, dwellEnd: 0, lastBoard: 0, lastAlight: 0,
    };
    line.trains.push(tr);
    this.trains.push(tr);
    this.push({ t: readyAt, k: EK.TERM_READY, tr, term: line.terms[dir] });
    return tr;
  }

  // ---------- event loop ----------

  private push(e: Omit<Ev, 'seq'>): void {
    (e as Ev).seq = this.seq++;
    this.heap.push(e as Ev);
  }

  get waveTime(): number {
    return this.now - this.sc.warmup;
  }

  get finished(): boolean {
    return this.now >= this.end;
  }

  /** Advance the simulation to time T (or the end of the wave). */
  runUntil(T: number): void {
    T = Math.min(T, this.end);
    for (;;) {
      const e = this.heap.peek();
      if (!e || e.t > T) break;
      this.heap.pop();
      this.now = e.t;
      this.handle(e);
    }
    if (T > this.now) this.now = T;
    this.integrate();
  }

  runToEnd(): void {
    this.runUntil(this.end);
  }

  /** Apply a player command at the current time and record it for replay. */
  apply(cmd: Command): boolean {
    this.log.push({ t: this.now, cmd });
    return this.exec(cmd);
  }

  drainFeed(): FeedEvent[] {
    const f = this.feed;
    this.feed = [];
    return f;
  }

  private emit(e: FeedEvent): void {
    if (this.feed.length < 4000) this.feed.push(e);
  }

  private handle(e: Ev): void {
    switch (e.k) {
      case EK.ARRIVE:
        if (e.tok === e.st!.arrTok) this.onArrive(e.st!);
        break;
      case EK.T_DONE:
        this.onTurnstileDone(e.st!, e.r!);
        break;
      case EK.S_DONE:
        this.onStairsDone(e.st!, e.r!);
        break;
      case EK.P_DONE:
        this.onPassageDone(e.st!, e.r!);
        break;
      case EK.WALK_DONE:
        this.onWalkDone(e.st!, e.r!);
        break;
      case EK.RENEGE:
        this.onRenege(e.r!, e.tok!);
        break;
      case EK.SEG_END:
        this.onSegEnd(e.tr!);
        break;
      case EK.DWELL_END:
        if (e.tok === e.tr!.tok) this.onDwellEnd(e.tr!);
        break;
      case EK.PASS_DONE:
        if (e.tok === e.tr!.tok) this.tryDepart(e.tr!);
        break;
      case EK.SEG_RETRY: {
        const s = e.seg!;
        s.retryAt = -1;
        if (s.waiting.length) this.tryDepart(s.waiting[0]);
        break;
      }
      case EK.TERM_READY:
        e.term!.ready.push(e.tr!);
        this.tryDispatch(e.term!);
        break;
      case EK.TERM_SLOT:
        e.term!.slotEv = false;
        this.tryDispatch(e.term!);
        break;
      case EK.REOPEN:
        this.onReopen(e.st!);
        break;
      case EK.PROFILE:
        this.integrate();
        this.profileM = e.n!;
        for (const st of this.stations) this.reschedArrival(st);
        break;
      case EK.WAVE_EVENT:
        this.onWaveEvent(e.wev!, e.on!);
        break;
      case EK.WARMUP_END:
        this.integrate();
        this.measuring = true;
        for (const st of this.stations) st.stats = emptyStationStats();
        for (const l of this.lines) {
          l.stats = { boarded: 0, alighted: 0, departures: 0, loadSum: 0, peakLoad: 0, trips: 0 };
          l.hopDemand = [new Float64Array(l.hopDemand[0].length), new Float64Array(l.hopDemand[1].length)];
        }
        this.headways.clear();
        break;
      case EK.BUS_RUN:
        this.onBusRun(e.n!, e.tok!);
        break;
      case EK.BUS_DONE:
        this.onBusDone(e.r!, e.n!);
        break;
    }
  }

  /** Accumulate time integrals (busy servers, platform occupancy). */
  private integrate(): void {
    for (const st of this.stations) this.integrateSt(st);
  }

  private integrateSt(st: StationRT): void {
    const dt = this.now - st.lastT;
    if (dt > 0 && this.measuring) {
      st.stats.tBusyArea += st.tBusy * dt;
      st.stats.sBusyArea += (st.sServing + st.sHeld) * dt;
      st.stats.platArea += st.platN * dt;
    }
    st.lastT = this.now;
  }

  // ---------- arrivals ----------

  arrivalRate(st: StationRT): number {
    return st.def.rate * this.profileM * st.rateMult * this.rideFactor + st.rateAdd;
  }

  private reschedArrival(st: StationRT): void {
    st.arrTok++;
    const rate = this.arrivalRate(st);
    if (rate > 0) this.push({ t: this.now + this.rArr.exp(rate), k: EK.ARRIVE, st, tok: st.arrTok });
  }

  private pickDest(o: number): number {
    let d = this.destCum.get(o);
    if (!d) {
      const ids: number[] = [];
      const w: number[] = [];
      this.stations.forEach((s, i) => {
        if (i !== o && s.def.attract > 0 && this.route(o, i)) {
          ids.push(i);
          w.push(s.def.attract);
        }
      });
      const cum = new Float64Array(w.length);
      let acc = 0;
      w.forEach((x, i) => (cum[i] = acc += x));
      d = { cum, ids };
      this.destCum.set(o, d);
    }
    if (d.ids.length === 0) return -1;
    return d.ids[this.rDest.pickCumulative(d.cum)];
  }

  private onArrive(st: StationRT): void {
    this.integrateSt(st);
    const rate = this.arrivalRate(st);
    if (rate > 0) this.push({ t: this.now + this.rArr.exp(rate), k: EK.ARRIVE, st, tok: st.arrTok });
    const dest = this.pickDest(st.idx);
    if (dest < 0) return;
    const legs = this.route(st.idx, dest) ?? [];
    const sm = this.sc.riders;
    const r: Rider = {
      id: this.nextRiderId++, o: st.idx, d: dest, t0: this.now,
      patience: isFinite(sm.patienceMedian) ? this.rPat.lognormal(sm.patienceMedian, sm.patienceSigma) : Infinity,
      legs, leg: 0, state: RS.TQ, where: st.idx, tok: 0, tStage: this.now, waited: 0,
      impatient: false, holdsStair: false, meas: this.measuring, ride: 0, rtok: 0,
    };
    this.arrived++;
    this.live.set(r.id, r);
    if (r.meas) {
      this.m.arrived++;
      st.stats.arrivals++;
      this.addDemand(r);
    }
    if (st.closed) {
      this.loseRider(r, 'closed');
      return;
    }
    if (legs.length === 0) {
      // a closure cut every way to the destination and no bus runs
      this.loseRider(r, 'stranded');
      return;
    }
    if (st.entry) {
      const q = st.tqN;
      const p = Math.min(1, Math.max(0, (q - sm.balkQ0) / (sm.balkQ1 - sm.balkQ0)));
      if (p > 0 && this.rBalk.next() < p) {
        this.loseRider(r, 'balk');
        return;
      }
      this.scheduleRenege(r, r.patience);
      if (r.meas) st.stats.tEntered++;
      if (st.tBusy < st.c) this.startTurnstile(st, r);
      else {
        r.state = RS.TQ;
        r.tok = this.nextTok++;
        st.tq.push(r, r.tok);
        st.tqN++;
        this.checkClose(st);
      }
    } else {
      this.scheduleRenege(r, r.patience);
      this.placeOnPlatform(st, r, false);
    }
  }

  private addDemand(r: Rider): void {
    for (const leg of r.legs) {
      // attribute to the first serving line's local path
      const svcId = leg.ok.values().next().value as number;
      if (svcId >= BUS_BASE) continue;
      const svc = this.services[svcId];
      const local = svc.line.services[svc.dir][0];
      const i = local.order.get(leg.from);
      const j = local.order.get(leg.to);
      if (i === undefined || j === undefined) continue;
      const arr = svc.line.hopDemand[svc.dir];
      for (let h = i + 1; h <= j; h++) arr[h] += 1;
    }
  }

  // ---------- entry stages ----------

  private startTurnstile(st: StationRT, r: Rider): void {
    this.integrateSt(st);
    if (r.meas) {
      st.stats.tWaitSum += this.now - r.tStage;
      st.stats.tWaitN++;
    }
    r.waited += this.now - r.tStage;
    r.state = RS.TSERV;
    st.tBusy++;
    this.push({ t: this.now + this.rSvc.exp(st.muT), k: EK.T_DONE, st, r });
  }

  private onTurnstileDone(st: StationRT, r: Rider): void {
    this.integrateSt(st);
    st.tBusy--;
    const next = st.tq.pop((x, k) => x.state === RS.TQ && x.tok === k);
    if (next) {
      st.tqN--;
      this.startTurnstile(st, next);
    }
    if (r.impatient) {
      this.loseRider(r, 'renege');
      return;
    }
    r.tStage = this.now;
    if (st.sServing + st.sHeld < st.s) this.startStairs(st, r);
    else {
      r.state = RS.SQ;
      r.tok = this.nextTok++;
      st.sq.push(r, r.tok);
      st.sqN++;
      this.checkClose(st);
    }
  }

  private startStairs(st: StationRT, r: Rider): void {
    this.integrateSt(st);
    if (r.meas) {
      st.stats.sWaitSum += this.now - r.tStage;
      st.stats.sWaitN++;
    }
    r.waited += this.now - r.tStage;
    r.state = RS.SSERV;
    st.sServing++;
    this.push({ t: this.now + this.rSvc.exp(st.muS), k: EK.S_DONE, st, r });
  }

  private onStairsDone(st: StationRT, r: Rider): void {
    this.integrateSt(st);
    st.sServing--;
    if (r.impatient) {
      this.loseRider(r, 'renege');
      this.pullStairs(st);
      return;
    }
    r.tStage = this.now;
    if (this.divert(st, r)) {
      this.pullStairs(st);
    } else if (st.platN < st.K) {
      this.enterPlatform(st, r);
      this.pullStairs(st);
    } else {
      // blocking after service: the rider keeps the stair server
      st.sHeld++;
      r.holdsStair = true;
      r.state = RS.BLOCKED;
      r.tok = this.nextTok++;
      st.blocked.push(r, r.tok);
      st.blockedN++;
      this.checkClose(st);
    }
  }

  private pullStairs(st: StationRT): void {
    while (st.sServing + st.sHeld < st.s) {
      const next = st.sq.pop((x, k) => x.state === RS.SQ && x.tok === k);
      if (!next) break;
      st.sqN--;
      this.startStairs(st, next);
    }
  }

  /** Platform entry that first checks the rider's leg still runs (closures, buses). */
  private placeOnPlatform(st: StationRT, r: Rider, holdsStair: boolean): void {
    r.tStage = this.now;
    if (this.divert(st, r)) return;
    this.enterPlatformOrBlock(st, r, holdsStair);
  }

  /**
   * Handles a rider about to reach the platform whose current leg is a bus or no
   * longer runs. Returns true if the rider went somewhere other than the platform.
   */
  private divert(st: StationRT, r: Rider): boolean {
    if (r.leg >= r.legs.length) return false;
    let leg = r.legs[r.leg];
    if (!this.legViable(leg)) {
      const nl = this.route(st.idx, r.d);
      r.where = st.idx;
      if (!nl || nl.length === 0) {
        this.loseRider(r, 'stranded');
        return true;
      }
      r.legs = nl;
      r.leg = 0;
      leg = nl[0];
    }
    const bid = this.busLeg(leg);
    if (bid < 0) return false;
    this.joinBus(st, r, bid);
    return true;
  }

  private busLeg(leg: Leg): number {
    for (const id of leg.ok) if (id >= BUS_BASE) return id - BUS_BASE;
    return -1;
  }

  /** True if some service in the leg can still carry a rider from leg.from to leg.to. */
  private legViable(leg: Leg): boolean {
    for (const id of leg.ok) {
      if (id >= BUS_BASE) {
        if (this.buses[(id - BUS_BASE) >> 1]?.active) return true;
        continue;
      }
      if (this.pathClear(this.services[id], leg.from, leg.to)) return true;
    }
    return false;
  }

  private pathClear(svc: Service, from: number, to: number): boolean {
    const i = svc.order.get(from);
    const j = svc.order.get(to);
    if (i === undefined || j === undefined || j <= i) return false;
    for (let k = i + 1; k <= j; k++) if (svc.path[k].seg?.closed) return false;
    return true;
  }

  // ---------- shuttle buses ----------

  private joinBus(st: StationRT, r: Rider, bid: number): void {
    const bus = this.buses[bid >> 1];
    const dir = bid & 1;
    r.state = RS.BUSQ;
    r.where = st.idx;
    r.bus = bid;
    r.tStage = this.now;
    r.tok = this.nextTok++;
    bus.q[dir].push(r, r.tok);
    bus.qN[dir]++;
  }

  private setBusActive(bus: BusRT, on: boolean): void {
    if (bus.active === on) return;
    bus.active = on;
    bus.tok++;
    if (on) {
      // first buses leave after a short muster, then every headway
      for (const dir of [0, 1]) this.push({ t: this.now + 120 + dir * bus.def.headway * 0.5, k: EK.BUS_RUN, n: bus.idx * 2 + dir, tok: bus.tok });
      return;
    }
    // service over: everyone still at the curb goes back to the trains
    for (const dir of [0, 1] as const) {
      const waiting: Rider[] = [];
      for (;;) {
        const r = bus.q[dir].pop((x, k) => x.state === RS.BUSQ && x.tok === k);
        if (!r) break;
        waiting.push(r);
      }
      bus.qN[dir] = 0;
      for (const r of waiting) {
        r.bus = undefined;
        this.placeOnPlatform(this.stations[r.where], r, false);
      }
    }
  }

  private onBusRun(n: number, tok: number): void {
    const bus = this.buses[n >> 1];
    if (!bus.active || tok !== bus.tok) return;
    const dir = n & 1;
    let room = bus.def.capacity;
    while (room > 0) {
      const r = bus.q[dir].pop((x, k) => x.state === RS.BUSQ && x.tok === k);
      if (!r) break;
      bus.qN[dir]--;
      room--;
      r.waited += this.now - r.tStage;
      r.state = RS.BUS;
      bus.riding++;
      this.push({ t: this.now + bus.def.travel, k: EK.BUS_DONE, r, n });
    }
    this.push({ t: this.now + bus.def.headway, k: EK.BUS_RUN, n, tok });
  }

  private onBusDone(r: Rider, n: number): void {
    const bus = this.buses[n >> 1];
    bus.riding--;
    bus.carried++;
    const st = this.stations[(n & 1) === 0 ? bus.b : bus.a];
    r.bus = undefined;
    r.leg++;
    r.where = st.idx;
    if (r.leg >= r.legs.length) {
      this.finishRider(r, st);
      return;
    }
    const left = Math.max(r.patience - r.waited, r.patience * 0.25);
    this.scheduleRenege(r, left);
    // staff walk bus riders straight down to the platform: they never queue at the
    // street entrance, so they cannot push the station into a closure
    r.tStage = this.now;
    if (!this.divert(st, r)) this.enterPlatform(st, r);
  }

  private enterPlatformOrBlock(st: StationRT, r: Rider, holdsStair: boolean): void {
    r.tStage = this.now;
    if (st.platN < st.K) this.enterPlatform(st, r);
    else {
      r.holdsStair = holdsStair;
      r.state = RS.BLOCKED;
      r.where = st.idx;
      r.tok = this.nextTok++;
      st.blocked.push(r, r.tok);
      st.blockedN++;
      this.checkClose(st);
    }
  }

  private enterPlatform(st: StationRT, r: Rider): void {
    this.integrateSt(st);
    r.waited += this.now - r.tStage;
    r.state = RS.PLAT;
    r.where = st.idx;
    r.tStage = this.now;
    r.tok = this.nextTok++;
    st.plat.push(r, r.tok);
    st.platN++;
    if (st.platN > st.stats.maxPlat) st.stats.maxPlat = st.platN;
  }

  /** Platform space freed: admit blocked riders in FIFO order. */
  private admitBlocked(st: StationRT): void {
    let freed = false;
    while (st.platN < st.K && st.blockedN > 0) {
      const r = st.blocked.pop((x, k) => x.state === RS.BLOCKED && x.tok === k);
      if (!r) break;
      st.blockedN--;
      if (r.holdsStair) {
        r.holdsStair = false;
        st.sHeld--;
        freed = true;
      }
      this.enterPlatform(st, r);
    }
    if (freed) this.pullStairs(st);
  }

  // ---------- reneging, balking, closures ----------

  private scheduleRenege(r: Rider, dt: number): void {
    r.rtok++;
    if (isFinite(dt)) this.push({ t: this.now + dt, k: EK.RENEGE, r, tok: r.rtok });
  }

  private onRenege(r: Rider, tok: number): void {
    if (tok !== r.rtok) return;
    const st = this.stations[r.where];
    switch (r.state) {
      case RS.TQ:
        st.tqN--;
        break;
      case RS.SQ:
        st.sqN--;
        break;
      case RS.BLOCKED:
        st.blockedN--;
        if (r.holdsStair) {
          r.holdsStair = false;
          this.integrateSt(st);
          st.sHeld--;
          this.pullStairs(st);
        }
        break;
      case RS.PLAT:
        this.integrateSt(st);
        st.platN--;
        this.admitBlocked(st);
        break;
      case RS.PQ:
        st.pqN--;
        break;
      case RS.BUSQ:
        this.buses[r.bus! >> 1].qN[r.bus! & 1]--;
        r.bus = undefined;
        break;
      case RS.TSERV:
      case RS.SSERV:
      case RS.PSERV:
      case RS.WALK:
        r.impatient = true;
        return;
      default:
        return; // riding, done or lost: patience no longer applies
    }
    this.loseRider(r, 'renege');
  }

  private loseRider(r: Rider, why: 'balk' | 'renege' | 'closed' | 'stranded'): void {
    const st = this.stations[r.where];
    r.state = RS.LOST;
    this.lost++;
    this.live.delete(r.id);
    if (r.meas) {
      this.m.lost++;
      st.stats.lost++;
      if (why === 'balk') {
        this.m.balked++;
        st.stats.balked++;
      } else if (why === 'renege') {
        this.m.reneged++;
        st.stats.reneged++;
        this.emit({ k: 'renege', t: this.now, st: st.idx });
      } else if (why === 'closed') {
        this.m.turnedAway++;
        st.stats.turnedAway++;
      } else this.m.stranded++;
    }
  }

  private checkClose(st: StationRT): void {
    if (st.closed || !st.entry) return;
    if (st.tqN + st.sqN + st.blockedN > st.closeBacklog) {
      st.closed = true;
      st.closeUntil = this.now + this.sc.closeCooldown;
      if (this.measuring) {
        st.stats.closures++;
        this.m.closures++;
      }
      // entry is metered: everyone still in the turnstile line is turned away
      for (;;) {
        const r = st.tq.pop((x, k) => x.state === RS.TQ && x.tok === k);
        if (!r) break;
        st.tqN--;
        this.loseRider(r, 'closed');
      }
      this.emit({ k: 'close', t: this.now, st: st.idx });
      this.push({ t: st.closeUntil, k: EK.REOPEN, st });
    }
  }

  private onReopen(st: StationRT): void {
    st.closed = false;
    this.emit({ k: 'reopen', t: this.now, st: st.idx });
  }

  /** Backlog as a fraction of the closing threshold (0 calm, 1 closes). */
  stress(st: StationRT): number {
    return (st.tqN + st.sqN + st.blockedN) / st.closeBacklog;
  }

  // ---------- transfers ----------

  private startTransfer(st: StationRT, r: Rider): void {
    if (r.meas) st.stats.transfers++;
    r.where = st.idx;
    r.tStage = this.now;
    if (st.pBusy < st.passS) this.startPassage(st, r);
    else {
      r.state = RS.PQ;
      r.tok = this.nextTok++;
      st.pq.push(r, r.tok);
      st.pqN++;
    }
  }

  private startPassage(st: StationRT, r: Rider): void {
    r.waited += this.now - r.tStage;
    r.state = RS.PSERV;
    st.pBusy++;
    this.push({ t: this.now + this.rSvc.exp(st.muP), k: EK.P_DONE, st, r });
  }

  private onPassageDone(st: StationRT, r: Rider): void {
    st.pBusy--;
    const next = st.pq.pop((x, k) => x.state === RS.PQ && x.tok === k);
    if (next) {
      st.pqN--;
      this.startPassage(st, next);
    }
    r.state = RS.WALK;
    st.walking++;
    this.push({ t: this.now + st.walk, k: EK.WALK_DONE, st, r });
  }

  private onWalkDone(st: StationRT, r: Rider): void {
    st.walking--;
    if (r.impatient) {
      this.loseRider(r, 'renege');
      return;
    }
    // fresh patience clock with what is left of the budget, at least a quarter
    const left = Math.max(r.patience - r.waited, r.patience * 0.25);
    this.scheduleRenege(r, left);
    this.placeOnPlatform(st, r, false);
  }

  // ---------- routing ----------

  /** Fewest boardings, then fewest hops. Cached per origin-destination pair. */
  route(o: number, d: number): Leg[] | null {
    const key = o * 100000 + d;
    if (this.routeCache.has(key)) return this.routeCache.get(key)!;
    const n = this.stations.length;
    const dist = new Int32Array(n).fill(-1);
    const hops = new Int32Array(n).fill(0);
    const par = new Int32Array(n).fill(-1);
    const parSvc = new Int32Array(n).fill(-1);
    dist[o] = 0;
    let frontier = [o];
    let layer = 0;
    while (frontier.length && dist[d] < 0) {
      const next: number[] = [];
      for (const u of frontier) {
        for (const bus of this.buses) {
          if (!bus.active || (u !== bus.a && u !== bus.b)) continue;
          const v = u === bus.a ? bus.b : bus.a;
          const h = hops[u] + 1;
          if (dist[v] < 0) {
            dist[v] = layer + 1;
            hops[v] = h;
            par[v] = u;
            parSvc[v] = BUS_BASE;
            next.push(v);
          }
        }
        for (const svc of this.services) {
          const i = svc.stops.indexOf(u);
          if (i < 0) continue;
          for (let j = i + 1; j < svc.stops.length; j++) {
            const v = svc.stops[j];
            if (!this.pathClear(svc, svc.stops[j - 1], v)) break;
            const h = hops[u] + (j - i);
            if (dist[v] < 0) {
              dist[v] = layer + 1;
              hops[v] = h;
              par[v] = u;
              parSvc[v] = svc.id;
              next.push(v);
            } else if (dist[v] === layer + 1 && h < hops[v]) {
              hops[v] = h;
              par[v] = u;
              parSvc[v] = svc.id;
            }
          }
        }
      }
      frontier = next;
      layer++;
    }
    let legs: Leg[] | null = null;
    if (dist[d] > 0) {
      legs = [];
      let v = d;
      while (v !== o) {
        const u = par[v];
        const ok = new Set<number>();
        for (const svc of this.services) {
          const i = svc.stops.indexOf(u);
          const j = svc.stops.indexOf(v);
          if (i >= 0 && j > i && this.pathClear(svc, u, v)) ok.add(svc.id);
        }
        for (const bus of this.buses) {
          if (!bus.active) continue;
          if (u === bus.a && v === bus.b) ok.add(BUS_BASE + bus.idx * 2);
          if (u === bus.b && v === bus.a) ok.add(BUS_BASE + bus.idx * 2 + 1);
        }
        legs.unshift({ from: u, to: v, ok });
        v = u;
      }
    }
    this.routeCache.set(key, legs);
    return legs;
  }

  // ---------- trains ----------

  private tryDispatch(term: TermRT): void {
    const line = term.line;
    while (term.ready.length) {
      if (this.now < term.nextSlot) {
        if (!term.slotEv) {
          term.slotEv = true;
          this.push({ t: term.nextSlot, k: EK.TERM_SLOT, term });
        }
        return;
      }
      const svcs = line.services[term.dir];
      const express = line.expressEvery > 0 && svcs.length > 1 && (line.expCount + 1) % line.expressEvery === 0;
      const svc = express ? svcs[1] : svcs[0];
      const berth = svc.path[0].berth;
      if (berth.occ || berth.queue.length) return; // released berth will call us again
      line.expCount++;
      const tr = term.ready.shift()!;
      tr.dir = term.dir;
      tr.svc = svc;
      tr.pi = 0;
      tr.seg = null;
      tr.prof = null;
      berth.occ = tr;
      tr.berth = berth;
      const gap = line.def.dispatch === 'exp' ? this.rDisp.exp(1 / line.headway) : line.headway;
      term.nextSlot = Math.max(term.nextSlot + gap, this.now + 1);
      line.stats.trips++;
      this.arriveAtNode(tr);
    }
  }

  /** Train has just entered the berth at path[pi]. */
  private arriveAtNode(tr: Train): void {
    const node = tr.svc.path[tr.pi];
    const last = tr.pi === tr.svc.path.length - 1;
    if (!last && tr.svc.path[tr.pi + 1].seg?.closed && tr.pi > 0) {
      // the track ahead is closed: stop here, put everyone off and turn back
      tr.shortTurn = true;
      tr.skipNext = false;
      this.doStop(tr);
      return;
    }
    const stop = node.stop && (!tr.skipNext || last || tr.pi === 0);
    if (node.stop && tr.skipNext && !last && tr.pi !== 0) tr.skipNext = false;
    if (stop) this.doStop(tr);
    else {
      tr.state = TS.PASS;
      tr.stopped = false;
      tr.tok++;
      this.push({ t: this.now + PASS_LENGTH / PASS_SPEED, k: EK.PASS_DONE, tr, tok: tr.tok });
    }
  }

  private doStop(tr: Train): void {
    const st = this.stations[tr.svc.path[tr.pi].st];
    const line = tr.line;
    this.integrateSt(st);
    tr.stopped = true;
    // headway record
    if (this.measuring) {
      const key = `${st.idx}|${line.idx}|${tr.dir}`;
      let rec = this.headways.get(key);
      if (!rec) {
        rec = { station: st.idx, line: line.idx, dir: tr.dir, times: [], waitSum: 0, waitN: 0 };
        this.headways.set(key, rec);
      }
      rec.times.push(this.now);
    }
    const last = tr.pi === tr.svc.path.length - 1;
    const turning = tr.shortTurn && !last;

    // 1. alight
    let na = 0;
    const stay: Rider[] = [];
    for (const r of tr.riders) {
      const leg = r.legs[r.leg];
      const targetIdx = tr.svc.order.get(leg.to);
      const overcarried = targetIdx !== undefined && targetIdx < tr.pi;
      if (leg.to === st.idx || overcarried || last || turning) {
        na++;
        if ((leg.to === st.idx || overcarried) && r.leg === r.legs.length - 1) this.finishRider(r, st);
        else if (leg.to === st.idx) {
          r.leg++;
          this.startTransfer(st, r);
        } else {
          // put off the train short of the target: wait again here for the same leg
          const nl = this.route(st.idx, r.d);
          if (!nl) {
            r.where = st.idx;
            this.loseRider(r, 'stranded');
          } else {
            r.legs = nl;
            r.leg = 0;
            r.where = st.idx;
            r.tStage = this.now;
            if (!this.divert(st, r)) this.enterPlatform(st, r);
          }
        }
      } else stay.push(r);
    }
    tr.riders = stay;
    if (this.measuring) line.stats.alighted += na;

    // 2. board, first come first served among riders this train serves
    let nb = 0;
    let room = line.cap - tr.riders.length;
    if (!last && !turning && room > 0 && st.platN > 0) {
      const sid = tr.svc.id;
      const rec = this.measuring ? this.headways.get(`${st.idx}|${line.idx}|${tr.dir}`) : undefined;
      st.plat.filter((r, k) => {
        if (r.state !== RS.PLAT || r.tok !== k || r.where !== st.idx) return false;
        if (room > 0 && r.legs[r.leg].ok.has(sid)) {
          room--;
          nb++;
          const w = this.now - r.tStage;
          r.waited += w;
          r.state = RS.TRAIN;
          r.ride = this.now;
          tr.riders.push(r);
          if (r.meas) {
            st.stats.platWaitSum += w;
            st.stats.platWaitN++;
            if (rec) {
              rec.waitSum += w;
              rec.waitN++;
            }
          }
          st.recentWaits.push(w);
          if (st.recentWaits.length > 64) st.recentWaits.shift();
          return false;
        }
        return true;
      });
      st.platN -= nb;
      this.admitBlocked(st);
    }
    if (this.measuring) {
      line.stats.boarded += nb;
      line.stats.departures++;
      line.stats.loadSum += tr.riders.length;
      if (tr.riders.length > line.stats.peakLoad) line.stats.peakLoad = tr.riders.length;
    }
    tr.lastBoard = nb;
    tr.lastAlight = na;
    if (nb) this.emit({ k: 'board', t: this.now, st: st.idx, train: tr.id, n: nb });
    if (na) this.emit({ k: 'alight', t: this.now, st: st.idx, train: tr.id, n: na });

    // 3. dwell
    const d = line.def;
    let dwell = Math.min(d.dwellMax, d.dwellBase + d.dwellPerBoard * nb + d.dwellPerAlight * na) * this.dwellFactor;
    dwell += tr.holdExtra;
    tr.holdExtra = 0;
    if (st.sickHold > 0) {
      dwell += st.sickHold;
      st.sickHold = 0;
    }
    tr.state = TS.DWELL;
    tr.dwellStart = this.now;
    tr.dwellEnd = this.now + dwell;
    tr.tok++;
    this.push({ t: tr.dwellEnd, k: EK.DWELL_END, tr, tok: tr.tok });
  }

  private finishRider(r: Rider, st: StationRT): void {
    r.state = RS.DONE;
    this.served++;
    this.live.delete(r.id);
    if (r.meas) {
      this.m.served++;
      this.m.tripTimeSum += this.now - r.t0;
      st.stats.exits++;
    }
  }

  private onDwellEnd(tr: Train): void {
    if (tr.pi === tr.svc.path.length - 1) {
      this.toLayover(tr);
      return;
    }
    if (tr.shortTurn) {
      this.doShortTurn(tr);
      return;
    }
    this.tryDepart(tr);
  }

  private toLayover(tr: Train): void {
    const b = tr.berth!;
    tr.berth = null;
    tr.state = TS.LAYOVER;
    tr.shortTurn = false;
    tr.skipNext = false;
    const other = (1 - tr.dir) as 0 | 1;
    this.releaseBerth(b);
    this.push({ t: this.now + tr.line.def.turnback, k: EK.TERM_READY, tr, term: tr.line.terms[other] });
  }

  private doShortTurn(tr: Train): void {
    tr.shortTurn = false;
    const here = tr.svc.path[tr.pi].st;
    const other = (1 - tr.dir) as 0 | 1;
    const svc = tr.line.services[other][0];
    const pi = svc.order.get(here);
    if (pi === undefined || pi >= svc.path.length - 1) {
      this.tryDepart(tr);
      return;
    }
    const old = tr.berth!;
    tr.berth = null;
    this.releaseBerth(old);
    tr.dir = other;
    tr.svc = svc;
    tr.pi = pi;
    const nb = svc.path[pi].berth;
    if (!nb.occ && nb.queue.length === 0) this.enterBerth(tr, nb);
    else {
      tr.state = TS.WAIT_BERTH;
      tr.seg = null;
      nb.queue.push(tr);
    }
  }

  private tryDepart(tr: Train): void {
    const next = tr.svc.path[tr.pi + 1];
    const seg = next.seg!;
    const headOk = seg.waiting.length === 0 || seg.waiting[0] === tr;
    const sepAt = seg.lastEnter + this.sc.sMin;
    if (!headOk || this.now < sepAt || seg.closed) {
      if (!seg.waiting.includes(tr)) seg.waiting.push(tr);
      tr.state = TS.WAIT_DEPART;
      if (headOk && !seg.closed && seg.retryAt < 0) {
        seg.retryAt = sepAt;
        this.push({ t: sepAt, k: EK.SEG_RETRY, seg });
      }
      return;
    }
    if (seg.waiting[0] === tr) seg.waiting.shift();
    this.enterSegment(tr, seg);
    if (seg.waiting.length && seg.retryAt < 0) {
      seg.retryAt = this.now + this.sc.sMin;
      this.push({ t: seg.retryAt, k: EK.SEG_RETRY, seg });
    }
  }

  private enterSegment(tr: Train, seg: SegRT): void {
    const b = tr.berth!;
    tr.berth = null;
    const d = tr.line.def;
    const nextNode = tr.svc.path[tr.pi + 1];
    const isLast = tr.pi + 1 === tr.svc.path.length - 1;
    const willStop = nextNode.stop && (!tr.skipNext || isLast);
    const vmax = Math.min(d.vmax, seg.vmax, seg.limit) * this.globalSpeed;
    const v0 = tr.stopped ? 0 : Math.min(PASS_SPEED, vmax);
    const v1 = willStop ? 0 : Math.min(PASS_SPEED, vmax);
    const prof = makeProfile(seg.length, vmax, d.accel * Math.sqrt(this.globalSpeed), d.decel * this.globalSpeed, v0, v1);
    tr.prof = prof;
    tr.seg = seg;
    tr.segT0 = this.now;
    tr.segT1 = Math.max(this.now + prof.T, seg.lastEnd + FOLLOW_GAP);
    tr.state = TS.RUN;
    seg.lastEnter = this.now;
    seg.lastEnd = tr.segT1;
    seg.trains.push(tr);
    this.push({ t: tr.segT1, k: EK.SEG_END, tr });
    this.releaseBerth(b);
  }

  private onSegEnd(tr: Train): void {
    const nextNode = tr.svc.path[tr.pi + 1];
    const b = nextNode.berth;
    if (!b.occ && b.queue.length === 0) this.enterBerth(tr, b);
    else {
      tr.state = TS.WAIT_BERTH;
      b.queue.push(tr);
    }
  }

  private enterBerth(tr: Train, b: BerthRT): void {
    if (tr.seg) {
      const i = tr.seg.trains.indexOf(tr);
      if (i >= 0) tr.seg.trains.splice(i, 1);
      tr.pi++;
    }
    tr.seg = null;
    tr.prof = null;
    b.occ = tr;
    tr.berth = b;
    this.arriveAtNode(tr);
  }

  private releaseBerth(b: BerthRT): void {
    b.occ = null;
    if (b.queue.length) {
      const next = b.queue.shift()!;
      this.enterBerth(next, b);
    } else {
      for (const term of b.terms) this.tryDispatch(term);
    }
  }

  // ---------- player commands ----------

  private exec(cmd: Command): boolean {
    switch (cmd.type) {
      case 'hold': {
        const tr = this.trains.find((t) => t.id === cmd.train);
        if (!tr) return false;
        if (tr.state === TS.DWELL) {
          tr.dwellEnd += cmd.seconds;
          tr.tok++;
          this.push({ t: tr.dwellEnd, k: EK.DWELL_END, tr, tok: tr.tok });
        } else tr.holdExtra += cmd.seconds;
        return true;
      }
      case 'skip': {
        const tr = this.trains.find((t) => t.id === cmd.train);
        if (!tr || tr.state === TS.LAYOVER) return false;
        tr.skipNext = true;
        return true;
      }
      case 'shortTurn': {
        const tr = this.trains.find((t) => t.id === cmd.train);
        if (!tr || tr.state === TS.LAYOVER) return false;
        tr.shortTurn = true;
        return true;
      }
      case 'addTrain': {
        const line = this.lines.find((l) => l.id === cmd.line);
        if (!line) return false;
        this.spawnTrain(line, 0, this.now);
        this.updateHeadway(line);
        return true;
      }
      case 'express': {
        const line = this.lines.find((l) => l.id === cmd.line);
        if (!line || !line.def.expressPaths) return false;
        line.expressEvery = cmd.every;
        return true;
      }
    }
  }

  // ---------- wave events ----------

  private segsBetween(a: string, b: string): SegRT[] {
    const ia = this.stIndex.get(a);
    const ib = this.stIndex.get(b);
    const out: SegRT[] = [];
    for (const s of this.segs.values()) if ((s.a === ia && s.b === ib) || (s.a === ib && s.b === ia)) out.push(s);
    return out;
  }

  private onWaveEvent(ev: WaveEvent, on: boolean): void {
    this.integrate();
    if (on) this.activeEvents.push(ev);
    else this.activeEvents = this.activeEvents.filter((e) => e !== ev);
    this.emit({ k: 'event', t: this.now, ev, on });
    switch (ev.type) {
      case 'rush': {
        const targets = ev.stations === 'all' ? this.stations : ev.stations.map((id) => this.stations[this.stIndex.get(id)!]);
        for (const st of targets) {
          st.rateMult = on ? st.rateMult * ev.mult : st.rateMult / ev.mult;
          this.reschedArrival(st);
        }
        break;
      }
      case 'burst': {
        const st = this.stations[this.stIndex.get(ev.station)!];
        st.rateAdd = Math.max(0, st.rateAdd + (on ? 1 : -1) * (ev.riders / ev.dur));
        this.reschedArrival(st);
        break;
      }
      case 'signal':
        for (const [a, b] of ev.segs) for (const s of this.segsBetween(a, b)) s.limit = on ? ev.vmax : Infinity;
        break;
      case 'sick':
        if (on) this.stations[this.stIndex.get(ev.station)!].sickHold = ev.hold;
        break;
      case 'weekend': {
        const line = this.lines.find((l) => l.id === ev.line);
        if (!line) break;
        line.headwayMult = on ? ev.headwayMult : 1;
        this.updateHeadway(line);
        break;
      }
      case 'blizzard':
        this.globalSpeed = on ? ev.speed : 1;
        this.dwellFactor = on ? ev.dwell : 1;
        this.rideFactor = on ? ev.ridership : 1;
        for (const st of this.stations) this.reschedArrival(st);
        break;
      case 'closure':
        this.onClosure(ev, on);
        break;
    }
  }

  private onClosure(ev: Extract<WaveEvent, { type: 'closure' }>, on: boolean): void {
    const segs: SegRT[] = [];
    for (const [a, b] of ev.segs) segs.push(...this.segsBetween(a, b));
    for (const s of segs) s.closed = on;
    this.routeCache.clear();
    const ids = new Set(ev.segs.flat());
    for (const bus of this.buses) if (ids.has(bus.def.a) && ids.has(bus.def.b)) this.setBusActive(bus, on);
    this.routeCache.clear();
    if (on) {
      // trains already waiting to enter the closed track turn back where they are
      for (const s of segs) {
        const waiting = s.waiting.splice(0);
        for (const tr of waiting) {
          if (tr.state !== TS.WAIT_DEPART) continue;
          this.doShortTurn(tr);
        }
      }
      // riders on platforms whose train no longer comes: reroute, take the bus, or give up
      for (const st of this.stations) {
        const moved: Rider[] = [];
        st.plat.filter((r, k) => {
          if (r.state !== RS.PLAT || r.tok !== k || r.where !== st.idx) return false;
          if (this.legViable(r.legs[r.leg])) return true;
          moved.push(r);
          return false;
        });
        if (moved.length) {
          this.integrateSt(st);
          st.platN -= moved.length;
          for (const r of moved) {
            r.state = RS.DONE; // placeholder until divert assigns the next state
            if (!this.divert(st, r)) this.enterPlatform(st, r);
          }
          this.admitBlocked(st);
        }
      }
    } else {
      for (const s of segs) if (s.waiting.length) this.tryDepart(s.waiting[0]);
    }
  }

  // ---------- queries for UI and tests ----------

  /** Position of a train for rendering: from station, to station, fraction along. */
  trainPos(tr: Train, t = this.now): { a: number; b: number; f: number; v: number } | null {
    if (tr.state === TS.LAYOVER) return null;
    if (tr.seg && tr.prof) {
      const dt = Math.min(t - tr.segT0, tr.prof.T);
      return { a: tr.seg.a, b: tr.seg.b, f: posAt(tr.prof, dt) / tr.prof.L, v: speedAt(tr.prof, dt) };
    }
    const st = tr.svc.path[tr.pi].st;
    return { a: st, b: st, f: 0, v: 0 };
  }

  stationById(id: string): StationRT | undefined {
    const i = this.stIndex.get(id);
    return i === undefined ? undefined : this.stations[i];
  }

  /** Riders still in the system counted from the queues themselves. */
  structuralCount(): number {
    let n = 0;
    for (const st of this.stations) {
      st.tq.forEachValid((r, k) => r.state === RS.TQ && r.tok === k, () => n++);
      st.sq.forEachValid((r, k) => r.state === RS.SQ && r.tok === k, () => n++);
      st.blocked.forEachValid((r, k) => r.state === RS.BLOCKED && r.tok === k, () => n++);
      st.plat.forEachValid((r, k) => r.state === RS.PLAT && r.tok === k && r.where === st.idx, () => n++);
      st.pq.forEachValid((r, k) => r.state === RS.PQ && r.tok === k, () => n++);
      n += st.tBusy + st.sServing + st.pBusy + st.walking;
    }
    for (const tr of this.trains) n += tr.riders.length;
    for (const bus of this.buses) {
      for (const q of bus.q) q.forEachValid((r, k) => r.state === RS.BUSQ && r.tok === k, () => n++);
      n += bus.riding;
    }
    return n;
  }
}
