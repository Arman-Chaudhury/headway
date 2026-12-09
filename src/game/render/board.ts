// Renders a running Sim as the control room wall board: enamel line strokes,
// station lamps, platform trays with rider dots, and trains that brake and open doors.
// Detail mode (few stations) also draws each station's tandem queue: a street line
// snaking into the turnstiles, the stair lanes, then the platform.

import Phaser from 'phaser';
import { synth } from '../audio/synth';
import { TS, type FeedEvent, type LineRT, type Sim, type StationRT, type Train } from '../../sim';
import { C, hex, mix, monoStyle, shade, signStyle } from '../theme';
import { drawLineMarker } from './marker';

export interface BoardOpts {
  scale: number;
  labels?: boolean;
  trays?: boolean;
  detail?: boolean;
  /** Many stations: small lamps, a mini gauge, angled name labels, no rider trays. */
  compact?: boolean;
  quiet?: boolean;
  palette?: { warn: number; ok: number };
  onFeed?: (e: FeedEvent) => void;
}

interface Pool {
  imgs: Phaser.GameObjects.Image[];
  pos: { x: number; y: number }[];
}

export interface StationView {
  st: StationRT;
  x: number;
  y: number;
  lamp: Phaser.GameObjects.Graphics;
  glow: Phaser.GameObjects.Image;
  gauge: Phaser.GameObjects.Graphics;
  entry?: Phaser.GameObjects.Graphics;
  plate?: Phaser.GameObjects.Container;
  label?: Phaser.GameObjects.Text;
  qText?: Phaser.GameObjects.Text;
  plat: Pool;
  tq: Pool;
  sq: Pool;
  stair: Pool;
  stress: number;
  flicker: number;
  lastLevel: number;
  trayX: number;
  trayY: number;
  trayW: number;
  trayH: number;
  ox: number; // unit vector from the line toward the info cluster
  oy: number;
}

interface TrainView {
  tr: Train;
  c: Phaser.GameObjects.Container;
  body: Phaser.GameObjects.Graphics;
  doors: Phaser.GameObjects.Graphics;
  head: Phaser.GameObjects.Image;
  len: number;
  door: number;
  wasDwell: boolean;
  x: number;
  y: number;
  ang: number;
  visible: boolean;
  cars: number;
}

const MAX_FLYERS = 160;

export class BoardView {
  readonly scene: Phaser.Scene;
  readonly sim: Sim;
  readonly opts: BoardOpts;
  readonly root: Phaser.GameObjects.Container;
  private lineLayer: Phaser.GameObjects.Container;
  private stationLayer: Phaser.GameObjects.Container;
  private trainLayer: Phaser.GameObjects.Container;
  private fxLayer: Phaser.GameObjects.Container;
  readonly stations: StationView[] = [];
  readonly trains = new Map<number, TrainView>();
  private sparks: Phaser.GameObjects.Particles.ParticleEmitter;
  private flyers: { img: Phaser.GameObjects.Image; t: number; dur: number; x0: number; y0: number; x1: number; y1: number; tint?: number }[] = [];
  selectedTrain: number | null = null;
  selectedStation: number | null = null;
  selectedLine: number | null = null;
  private selG: Phaser.GameObjects.Graphics;
  /** Closed track, slow signal blocks and shuttle bus links. */
  private incG: Phaser.GameObjects.Graphics;
  private busTexts = new Map<number, Phaser.GameObjects.Text>();
  private time = 0;
  warn: number;
  ok: number;
  private lineGeom: { line: LineRT; pts: { x: number; y: number }[] }[] = [];
  /** Per line: drawn (offset) polyline through its local stops, with cumulative lengths. */
  private geo = new Map<number, { index: Map<number, number>; pts: { x: number; y: number }[]; cum: number[] }>();

  constructor(scene: Phaser.Scene, sim: Sim, opts: BoardOpts) {
    this.scene = scene;
    this.sim = sim;
    this.opts = opts;
    this.warn = opts.palette?.warn ?? C.warn;
    this.ok = opts.palette?.ok ?? C.ok;
    this.root = scene.add.container(0, 0);
    this.lineLayer = scene.add.container(0, 0);
    this.stationLayer = scene.add.container(0, 0);
    this.trainLayer = scene.add.container(0, 0);
    this.fxLayer = scene.add.container(0, 0);
    this.selG = scene.add.graphics();
    this.incG = scene.add.graphics();
    this.root.add([this.lineLayer, this.incG, this.selG, this.stationLayer, this.trainLayer, this.fxLayer]);
    this.sparks = scene.add.particles(0, 0, 'spark', {
      lifespan: { min: 250, max: 600 },
      speed: { min: 20, max: 110 },
      scale: { start: 0.7 * opts.scale, end: 0 },
      alpha: { start: 1, end: 0 },
      blendMode: Phaser.BlendModes.ADD,
      emitting: false,
    });
    this.fxLayer.add(this.sparks);
    this.drawLines();
    for (const st of sim.stations) this.makeStation(st);
  }

  private get s(): number {
    return this.opts.scale;
  }

  private get trackOff(): number {
    return 7 * this.s;
  }

  /**
   * Screen position for a train of `lineIdx` running from station a toward station b
   * (not necessarily adjacent: express runs follow the drawn local route). `along` moves
   * it further in the travel direction; `lane` 1 is the right-hand track, 0 the centre.
   */
  private pathPoint(lineIdx: number, a: number, b: number, f: number, along: number, lane: number): { x: number; y: number; ang: number } {
    const G = this.geo.get(lineIdx);
    const ia = G?.index.get(a);
    const ib = G?.index.get(b);
    if (!G || ia === undefined || ib === undefined || ia === ib) return this.trackPoint(a, b, f, along);
    const dirn = ib > ia ? 1 : -1;
    const d = G.cum[ia] + (G.cum[ib] - G.cum[ia]) * f + dirn * along;
    const P = G.pts;
    let k = 0;
    while (k < P.length - 2 && G.cum[k + 1] < d) k++;
    const L = G.cum[k + 1] - G.cum[k] || 1;
    const u = (d - G.cum[k]) / L;
    const x = P[k].x + (P[k + 1].x - P[k].x) * u;
    const y = P[k].y + (P[k + 1].y - P[k].y) * u;
    const ux = (dirn * (P[k + 1].x - P[k].x)) / L;
    const uy = (dirn * (P[k + 1].y - P[k].y)) / L;
    const off = this.trackOff * lane;
    return { x: x - uy * off, y: y + ux * off, ang: Math.atan2(uy, ux) };
  }

  /** Screen position on the track from station a toward b at fraction f, right-hand running. */
  private trackPoint(a: number, b: number, f: number, along = 0): { x: number; y: number; ang: number } {
    const A = this.sim.stations[a];
    const B = this.sim.stations[b];
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const L = Math.hypot(dx, dy) || 1;
    const ux = dx / L;
    const uy = dy / L;
    const off = this.trackOff;
    return { x: A.x + dx * f + ux * along - uy * off, y: A.y + dy * f + uy * along + ux * off, ang: Math.atan2(dy, dx) };
  }

  // ---------- lines ----------

  private drawLines(): void {
    const s = this.s;
    const w = (this.opts.compact ? 11 : 15) * s;
    for (const line of this.sim.lines) {
      const raw = line.services[0][0].path.map((p) => ({ x: this.sim.stations[p.st].x, y: this.sim.stations[p.st].y }));
      const pts = offsetPolyline(raw, (line.def.drawOffset ?? 0) * s);
      this.lineGeom.push({ line, pts });
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
      this.geo.set(line.idx, { index: new Map(line.services[0][0].path.map((p, i) => [p.st, i])), pts, cum });
      // tail tracks past each terminal so a stopped train's overhang sits on rails
      const tail = (end: { x: number; y: number }, nb: { x: number; y: number }, d: number) => {
        const L = Math.hypot(end.x - nb.x, end.y - nb.y) || 1;
        return { x: end.x + ((end.x - nb.x) / L) * d, y: end.y + ((end.y - nb.y) / L) * d };
      };
      const tailLen = (line.cars * 17 * s) / 2 + 26 * s;
      const drawPts = [tail(pts[0], pts[1], tailLen), ...pts, tail(pts[pts.length - 1], pts[pts.length - 2], tailLen)];
      const color = line.def.color;
      const g = this.scene.add.graphics();
      const stroke = (width: number, col: number, alpha: number, dy = 0) => {
        g.lineStyle(width, col, alpha);
        g.beginPath();
        g.moveTo(drawPts[0].x, drawPts[0].y + dy);
        for (let i = 1; i < drawPts.length; i++) g.lineTo(drawPts[i].x, drawPts[i].y + dy);
        g.strokePath();
        g.fillStyle(col, alpha);
        for (const p of drawPts) g.fillCircle(p.x, p.y + dy, width / 2);
      };
      // enamel: dark bed, colored body, darker core where the rails run, a hairline of gloss
      stroke(w + 8 * s, 0x000000, 1);
      stroke(w, color, 1);
      stroke(w * 0.42, shade(color, -0.45), 0.5);
      stroke(Math.max(1, 1.6 * s), shade(color, 0.6), 0.5, -w * 0.3);
      g.lineStyle(Math.max(1, 1.2 * s), shade(color, -0.65), 0.45);
      for (let i = 1; i < drawPts.length; i++) {
        const a = drawPts[i - 1];
        const b = drawPts[i];
        const L = Math.hypot(b.x - a.x, b.y - a.y);
        const ux = (b.x - a.x) / L;
        const uy = (b.y - a.y) / L;
        const step = 9 * s;
        for (let d = step; d < L - step / 2; d += step) {
          const cx = a.x + ux * d;
          const cy = a.y + uy * d;
          g.lineBetween(cx - uy * w * 0.48, cy + ux * w * 0.48, cx - uy * w * 0.3, cy + ux * w * 0.3);
          g.lineBetween(cx + uy * w * 0.48, cy - ux * w * 0.48, cx + uy * w * 0.3, cy - ux * w * 0.3);
        }
      }
      // bumper blocks at the very ends
      for (const p of [drawPts[0], drawPts[drawPts.length - 1]]) {
        g.fillStyle(0x000000, 1);
        g.fillCircle(p.x, p.y, w * 0.75);
        g.fillStyle(shade(color, -0.3), 1);
        g.fillCircle(p.x, p.y, w * 0.45);
      }
      this.lineLayer.add(g);
      if (this.opts.labels !== false) {
        const path = line.services[0][0].path;
        const ends = [path[0].st, path[path.length - 1].st];
        const shared = (st: number) => this.sim.lines.filter((l) => l.services[0][0].order.has(st));
        // a short line between two hubs (the 42 St Shuttle) gets one marker beside its middle
        if (path.length === 2 && shared(ends[0]).length > 1 && shared(ends[1]).length > 1) {
          const a = drawPts[1];
          const b = drawPts[2];
          const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
          const off = (line.def.drawOffset ?? 0) >= 0 ? 1 : -1;
          const mx = (a.x + b.x) / 2 - ((b.y - a.y) / L) * 30 * s * off;
          const my = (a.y + b.y) / 2 + ((b.x - a.x) / L) * 30 * s * off;
          const mg = this.scene.add.graphics();
          drawLineMarker(mg, line.def.shape, mx, my, 16 * s, color);
          const t = this.scene.add.text(mx, my + 1, line.def.label, signStyle(Math.round(20 * s), 0x05070a, 800)).setOrigin(0.5);
          this.lineLayer.add([mg, t]);
          continue;
        }
        const pairs = [[drawPts[0], drawPts[1]], [drawPts[drawPts.length - 1], drawPts[drawPts.length - 2]]] as const;
        for (let e = 0; e < 2; e++) {
          const [end, nb] = pairs[e];
          // lines ending at the same station fan their markers out sideways
          const group = this.sim.lines.filter((l) => {
            const pp = l.services[0][0].path;
            return pp[0].st === ends[e] || pp[pp.length - 1].st === ends[e];
          });
          const k = group.indexOf(line);
          const spread = (k - (group.length - 1) / 2) * 42 * s;
          const m0 = tail(end, nb, 44 * s);
          const L = Math.hypot(end.x - nb.x, end.y - nb.y) || 1;
          const m = { x: m0.x - ((end.y - nb.y) / L) * spread, y: m0.y + ((end.x - nb.x) / L) * spread };
          const mg = this.scene.add.graphics();
          drawLineMarker(mg, line.def.shape, m.x, m.y, 18 * s, color);
          const t = this.scene.add.text(m.x, m.y + 1, line.def.label, signStyle(Math.round(22 * s), 0x05070a, 800)).setOrigin(0.5);
          this.lineLayer.add([mg, t]);
        }
      }
    }
  }

  // ---------- stations ----------

  private pool(): Pool {
    return { imgs: [], pos: [] };
  }

  private makeStation(st: StationRT): void {
    const s = this.s;
    let ux = 1;
    let uy = 0;
    for (const { pts } of this.lineGeom) {
      const i = pts.findIndex((p) => p.x === st.x && p.y === st.y);
      if (i < 0) continue;
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      ux = (b.x - a.x) / L;
      uy = (b.y - a.y) / L;
      break;
    }
    // normal pointing down (or right for vertical lines); the cluster goes opposite the plate
    let nx = -uy;
    let ny = ux;
    if (ny < 0 || (ny === 0 && nx < 0)) {
      nx = -nx;
      ny = -ny;
    }
    const plateSide = st.def.label === 's' ? 1 : -1;
    const ox = -plateSide * nx;
    const oy = -plateSide * ny;
    const glow = this.scene.add.image(st.x, st.y, 'glow').setBlendMode(Phaser.BlendModes.ADD).setScale(1.3 * s).setAlpha(0.5);
    const lamp = this.scene.add.graphics();
    const gauge = this.scene.add.graphics();
    this.stationLayer.add([glow, gauge, lamp]);
    const detail = !!this.opts.detail;
    const compact = !!this.opts.compact;
    const trayW = detail ? 300 * s : compact ? 34 * s : Math.min(200, 100 + st.K * 0.1) * s;
    const trayH = detail ? 46 * s : compact ? 7 * s : 30 * s;
    const ext = (Math.abs(ox) * trayW) / 2 + (Math.abs(oy) * trayH) / 2;
    const d = (compact ? 24 : 30) * s + ext;
    const cx = st.x + ox * d;
    const cy = st.y + oy * d;
    const v: StationView = {
      st, x: st.x, y: st.y, lamp, glow, gauge,
      plat: this.pool(), tq: this.pool(), sq: this.pool(), stair: this.pool(),
      stress: 0, flicker: 0, lastLevel: 0,
      trayX: cx - trayW / 2, trayY: cy - trayH / 2, trayW, trayH, ox, oy,
    };
    if (this.opts.trays === false) gauge.setVisible(false);
    if (detail) {
      v.entry = this.scene.add.graphics();
      this.stationLayer.add(v.entry);
      const lab = (y: number, t: string) => {
        const tx = this.scene.add.text(v.trayX - 12 * s, y, t, monoStyle(Math.round(11 * s), C.dim)).setOrigin(1, 0.5);
        this.stationLayer.add(tx);
      };
      const sy0 = v.trayY + trayH + 26 * s;
      lab(v.trayY + trayH / 2, 'PLATFORM');
      lab(sy0 + 35 * s, 'STAIRS');
      lab(sy0 + 110 * s, 'GATES');
      lab(sy0 + 150 * s, 'STREET');
    }
    if (this.opts.labels !== false && compact) {
      // angled name on the far side from the gauge, like a strip map
      const side = -1;
      const ax = st.x + side * ox * 22 * s;
      const ay = st.y + side * oy * 22 * s;
      const up = side * oy < 0 || (Math.abs(oy) < 0.5 && st.def.label !== 's');
      const t = this.scene.add
        .text(ax, ay, st.name.toUpperCase(), signStyle(16, C.ink, 700))
        .setLetterSpacing(1)
        .setOrigin(0, 0.5)
        .setRotation(up ? -0.6 : 0.6);
      if (Math.abs(oy) < 0.5) t.setRotation(0).setOrigin(side * ox > 0 ? 0 : 1, 0.5);
      const lc = this.sim.lines.find((l) => l.services[0][0].order.has(st.idx))?.def.color ?? C.dim;
      const tick = this.scene.add.graphics();
      tick.fillStyle(lc, 1);
      const tw = 3;
      if (Math.abs(oy) >= 0.5) {
        const r = t.rotation;
        tick.fillRect(-tw - 3, -8, tw, 16);
        tick.setPosition(ax, ay).setRotation(r);
      }
      this.stationLayer.add([tick, t]);
      v.label = t;
    } else if (this.opts.labels !== false) {
      const t = this.scene.add.text(0, 0, st.name.toUpperCase(), signStyle(Math.round(22 * s), C.ink, 700)).setOrigin(0.5).setLetterSpacing(1.5);
      const pw = t.width + 28 * s;
      const ph = 34 * s;
      const pext = (Math.abs(nx) * pw) / 2 + (Math.abs(ny) * ph) / 2;
      const pd = 30 * s + pext;
      const plate = this.scene.add.container(st.x - ox * pd, st.y - oy * pd);
      const pg = this.scene.add.graphics();
      pg.fillStyle(0x000000, 1);
      pg.fillRect(-pw / 2 - 2, -ph / 2 - 2, pw + 4, ph + 4);
      pg.fillStyle(0x10151a, 1);
      pg.fillRect(-pw / 2, -ph / 2, pw, ph);
      pg.lineStyle(1, C.plateHi, 1);
      pg.lineBetween(-pw / 2, -ph / 2 + 0.5, pw / 2, -ph / 2 + 0.5);
      const lc = this.sim.lines.find((l) => l.services[0][0].order.has(st.idx))?.def.color ?? C.dim;
      pg.fillStyle(lc, 1);
      pg.fillRect(-pw / 2, ph / 2 - 3 * s, pw, 3 * s);
      plate.add([pg, t]);
      v.plate = plate;
      this.stationLayer.add(plate);
      if (this.opts.trays !== false) {
        // count label on the far side of the tray from the line
        const above = oy < -0.5;
        v.qText = this.scene.add
          .text(v.trayX + v.trayW, above ? v.trayY - 6 * s : v.trayY + trayH + 12 * s, '', monoStyle(Math.round(12 * s), C.dim))
          .setOrigin(1, above ? 1 : 0);
        this.stationLayer.add(v.qText);
      }
    }
    this.stations.push(v);
  }

  private levelOf(stress: number): number {
    return stress < 0.5 ? 0 : stress < 0.85 ? 1 : 2;
  }

  private drawStation(v: StationView, dt: number): void {
    const s = this.s;
    const st = v.st;
    const fill = st.platN / st.K;
    const target = Math.max(fill, this.sim.stress(st));
    v.stress += (target - v.stress) * Math.min(1, dt * 4);
    const lvl = this.levelOf(v.stress);
    if (lvl === 2 && v.lastLevel < 2 && !this.opts.quiet && !st.closed) synth.alarm();
    v.lastLevel = lvl;
    const col = st.closed ? this.warn : lvl === 0 ? this.ok : this.warn;
    const pulse = lvl === 2 ? 0.5 + 0.5 * Math.sin(this.time * 9) : lvl === 1 ? 0.5 + 0.5 * Math.sin(this.time * 3) : 0;
    if (v.stress > 0.6 && Math.random() < dt * 10 * v.stress) v.flicker = 0.35 + Math.random() * 0.5;
    v.flicker = Math.max(0, v.flicker - dt * 5);
    const lampA = st.closed ? 0.35 + 0.65 * (Math.sin(this.time * 6) > 0 ? 1 : 0) : 1 - v.flicker;
    v.glow.setTint(col);
    v.glow.setAlpha((0.28 + 0.35 * v.stress + 0.25 * pulse) * lampA);
    v.glow.setScale((1.0 + 0.5 * v.stress + 0.25 * pulse) * s);

    const r = (this.opts.compact ? 10 : 13) * s;
    const g = v.lamp;
    g.clear();
    g.fillStyle(0x000000, 1);
    g.fillCircle(v.x, v.y, r + 5 * s);
    g.fillStyle(0x2a3139, 1);
    g.fillCircle(v.x, v.y, r + 3.5 * s);
    g.lineStyle(1, 0x4a535d, 1);
    g.beginPath();
    g.arc(v.x, v.y, r + 3 * s, Math.PI * 1.05, Math.PI * 1.75);
    g.strokePath();
    g.fillStyle(0x07090b, 1);
    g.fillCircle(v.x, v.y, r);
    g.fillStyle(mix(col, 0x000000, 0.55), lampA);
    g.fillCircle(v.x, v.y, r);
    g.fillStyle(col, lampA);
    g.fillCircle(v.x, v.y, r * (0.62 + 0.12 * pulse));
    g.fillStyle(0xffffff, 0.55 * lampA);
    g.fillCircle(v.x - r * 0.32, v.y - r * 0.32, r * 0.18);
    if (st.closed) {
      const left = Math.max(0, st.closeUntil - this.sim.now) / this.sim.sc.closeCooldown;
      g.lineStyle(3 * s, this.warn, 1);
      g.beginPath();
      g.arc(v.x, v.y, r + 9 * s, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * left);
      g.strokePath();
      g.lineStyle(3 * s, 0x000000, 1);
      g.lineBetween(v.x - r * 0.55, v.y - r * 0.55, v.x + r * 0.55, v.y + r * 0.55);
      g.lineBetween(v.x + r * 0.55, v.y - r * 0.55, v.x - r * 0.55, v.y + r * 0.55);
    }
    if (this.opts.trays === false) return;
    if (this.opts.compact) {
      this.drawMiniGauge(v, fill, lvl, pulse);
      return;
    }

    const gg = v.gauge;
    gg.clear();
    gg.fillStyle(0x000000, 1);
    gg.fillRect(v.trayX - 3, v.trayY - 3, v.trayW + 6, v.trayH + 6);
    gg.fillStyle(0x0b0f13, 1);
    gg.fillRect(v.trayX, v.trayY, v.trayW, v.trayH);
    // platform edge strip on the track side
    gg.fillStyle(lvl === 2 ? this.warn : 0x3a434d, lvl === 2 ? 0.5 + 0.5 * pulse : 1);
    if (v.oy > 0.5) gg.fillRect(v.trayX, v.trayY, v.trayW, 2 * s);
    else if (v.oy < -0.5) gg.fillRect(v.trayX, v.trayY + v.trayH - 2 * s, v.trayW, 2 * s);
    else if (v.ox > 0) gg.fillRect(v.trayX, v.trayY, 2 * s, v.trayH);
    else gg.fillRect(v.trayX + v.trayW - 2 * s, v.trayY, 2 * s, v.trayH);
    const segs = 12;
    const sw = (v.trayW - (segs - 1) * 2) / segs;
    const my = v.trayY + v.trayH + 5 * s;
    for (let i = 0; i < segs; i++) {
      const on = fill * segs > i + 0.15;
      const c = i >= segs * 0.85 ? this.warn : i >= segs * 0.5 ? mix(this.ok, this.warn, 0.7) : this.ok;
      gg.fillStyle(on ? c : 0x161b21, on ? (lvl === 2 ? 0.6 + 0.4 * pulse : 0.95) : 1);
      gg.fillRect(v.trayX + i * (sw + 2), my, sw, 5 * s);
    }
    if (lvl === 2) {
      gg.lineStyle(2 * s, this.warn, 0.18 + 0.22 * pulse);
      for (let x = v.trayX - v.trayH; x < v.trayX + v.trayW; x += 12 * s) {
        const x0 = Math.max(v.trayX, x);
        const x1 = Math.min(v.trayX + v.trayW, x + v.trayH);
        gg.lineBetween(x0, v.trayY + v.trayH - (x0 - x), x1, v.trayY + v.trayH - (x1 - x));
      }
    }
    if (v.qText) {
      const label = st.closed
        ? `CLOSED ${Math.ceil(Math.max(0, st.closeUntil - this.sim.now) / 60)} MIN`
        : this.opts.detail
          ? `${st.platN} / ${st.K}`
          : `${st.platN}/${st.K}  G${st.tqN} S${st.sqN + st.blockedN}`;
      v.qText.setText(label);
      v.qText.setColor(hex(st.closed || lvl === 2 ? this.warn : C.dim));
    }
    this.layoutGrid(v.plat, st.platN, v.trayX + 4, v.trayY + 4 * s, v.trayW - 8, v.trayH - 8 * s, 7 * s, dt, v.trayX + v.trayW / 2, v.trayY + v.trayH + 40 * s);
    if (this.opts.detail && v.entry) this.drawEntry(v, dt);
  }

  /** Compact boards: one bar per station, platform fill in segments plus an entry-backlog notch. */
  private drawMiniGauge(v: StationView, fill: number, lvl: number, pulse: number): void {
    const s = this.s;
    const st = v.st;
    const gg = v.gauge;
    gg.clear();
    const segs = 6;
    const horiz = Math.abs(v.oy) >= 0.5;
    const W = horiz ? v.trayW : v.trayH;
    const H = horiz ? v.trayH : v.trayW;
    const x0 = horiz ? v.trayX : v.x + v.ox * 24 * s - W / 2;
    const y0 = horiz ? v.trayY : v.y - H / 2;
    gg.fillStyle(0x000000, 1);
    gg.fillRect(x0 - 2, y0 - 2, (horiz ? W : W) + 4, (horiz ? H : H) + 4);
    const back = Math.min(1, this.sim.stress(st));
    for (let i = 0; i < segs; i++) {
      const on = fill * segs > i + 0.15;
      const c = i >= segs - 1 ? this.warn : i >= segs / 2 ? mix(this.ok, this.warn, 0.7) : this.ok;
      gg.fillStyle(on ? c : 0x161b21, on ? (lvl === 2 ? 0.6 + 0.4 * pulse : 0.95) : 1);
      if (horiz) {
        const sw = (W - (segs - 1) * 1.5) / segs;
        gg.fillRect(x0 + i * (sw + 1.5), y0, sw, H);
      } else {
        const sh = (H - (segs - 1) * 1.5) / segs;
        gg.fillRect(x0, y0 + H - (i + 1) * sh - i * 1.5, W, sh);
      }
    }
    // entry backlog: a thin bar under the gauge that turns warning as the station nears closing
    if (back > 0.05) {
      gg.fillStyle(back > 0.6 ? this.warn : C.dim, back > 0.6 ? 0.6 + 0.4 * pulse : 0.8);
      if (horiz) gg.fillRect(x0, y0 + H + 3 * s, W * back, 2.5 * s);
      else gg.fillRect(x0 + W + 3 * s, y0 + H * (1 - back), 2.5 * s, H * back);
    }
    if (st.closed) {
      gg.lineStyle(2 * s, this.warn, 1);
      gg.strokeRect(x0 - 3, y0 - 3, W + 6, H + 6);
    }
  }

  /** The tandem queue below the platform: stair lanes, turnstile gates, street line. */
  private drawEntry(v: StationView, dt: number): void {
    const s = this.s;
    const st = v.st;
    const g = v.entry!;
    g.clear();
    const x0 = v.trayX;
    const w = v.trayW;
    const sy0 = v.trayY + v.trayH + 26 * s;
    const sh = 70 * s;
    const lanes = Math.min(st.s, 8);
    const lw = Math.min(46 * s, (w - (lanes - 1) * 8 * s) / lanes);
    const totalW = lanes * lw + (lanes - 1) * 8 * s;
    const lx0 = x0 + (w - totalW) / 2;
    for (let i = 0; i < lanes; i++) {
      const lx = lx0 + i * (lw + 8 * s);
      g.fillStyle(0x000000, 1);
      g.fillRect(lx - 2, sy0 - 2, lw + 4, sh + 4);
      g.fillStyle(0x10151a, 1);
      g.fillRect(lx, sy0, lw, sh);
      g.lineStyle(1, 0x262d35, 1);
      for (let k = 1; k < 9; k++) g.lineBetween(lx, sy0 + (sh * k) / 9, lx + lw, sy0 + (sh * k) / 9);
    }
    // riders climbing the stairs; blocked riders wait at the top in the warning color
    const climbing = st.sServing;
    const blocked = st.sHeld;
    const n = Math.min(climbing + blocked, lanes * 6);
    while (v.stair.imgs.length < n) {
      const img = this.scene.add.image(lx0, sy0 + sh, 'dot').setScale(0.34 * s);
      this.stationLayer.add(img);
      v.stair.imgs.push(img);
      v.stair.pos.push({ x: lx0 + lw / 2, y: sy0 + sh });
    }
    while (v.stair.imgs.length > n) {
      v.stair.imgs.pop()!.destroy();
      v.stair.pos.pop();
    }
    for (let i = 0; i < n; i++) {
      const lane = i % lanes;
      const isBlocked = i < blocked;
      const row = (i / lanes) | 0;
      const lx = lx0 + lane * (lw + 8 * s) + lw / 2 + (row % 2 ? 6 : -6) * s;
      const phase = (this.time * 0.35 + i * 0.37) % 1;
      const ty = isBlocked ? sy0 + 6 * s + row * 7 * s : sy0 + sh - 6 * s - phase * (sh - 12 * s);
      const p = v.stair.pos[i];
      const k = Math.min(1, dt * 8);
      p.x += (lx - p.x) * k;
      p.y += (ty - p.y) * k;
      v.stair.imgs[i].setPosition(p.x, p.y).setTint(isBlocked ? this.warn : C.ink);
    }
    const qy = sy0 + sh + 6 * s;
    this.layoutGrid(v.sq, st.sqN, x0 + 4, qy, w - 8, 12 * s, 6 * s, dt, x0 + w / 2, qy + 40 * s);
    const gy = sy0 + sh + 30 * s;
    const gates = Math.min(st.c, 16);
    const gw = Math.min(18 * s, (w - (gates - 1) * 5 * s) / gates);
    const gTot = gates * gw + (gates - 1) * 5 * s;
    const gx0 = x0 + (w - gTot) / 2;
    for (let i = 0; i < gates; i++) {
      const gx = gx0 + i * (gw + 5 * s);
      const busy = i < st.tBusy;
      g.fillStyle(0x000000, 1);
      g.fillRect(gx - 1.5, gy - 1.5, gw + 3, 20 * s + 3);
      g.fillStyle(0x1d232a, 1);
      g.fillRect(gx, gy, gw, 20 * s);
      g.fillStyle(st.closed ? this.warn : busy ? this.ok : 0x0b0e11, st.closed ? 0.5 + 0.5 * Math.sin(this.time * 6) : 1);
      g.fillRect(gx + gw * 0.25, gy + 3 * s, gw * 0.5, 4 * s);
      if (busy) {
        const a = this.time * 7 + i;
        g.lineStyle(1.5 * s, C.ink, 0.8);
        g.lineBetween(gx + gw / 2, gy + 13 * s, gx + gw / 2 + Math.cos(a) * gw * 0.42, gy + 13 * s + Math.sin(a) * 4 * s);
      }
    }
    const ty = gy + 30 * s;
    g.lineStyle(1, C.faint, 0.7);
    g.strokeRect(x0, ty - 3 * s, w, 50 * s);
    this.layoutGrid(v.tq, st.tqN, x0 + 4, ty, w - 8, 42 * s, 6 * s, dt, x0 + w / 2, ty + 70 * s, true);
  }

  /** Lay out dots in an area; beyond its capacity each dot stands for several riders. */
  private layoutGrid(
    pool: Pool, count: number, x: number, y: number, w: number, h: number, gap: number, dt: number,
    spawnX: number, spawnY: number, snake = false,
  ): void {
    const s = this.s;
    const cols = Math.max(1, Math.floor(w / gap));
    const rows = Math.max(1, Math.floor(h / gap));
    const cap = cols * rows;
    const per = Math.max(1, Math.ceil(count / cap));
    const want = Math.min(cap, Math.ceil(count / per));
    while (pool.imgs.length < want) {
      const img = this.scene.add.image(spawnX, spawnY, 'dot').setScale(0.34 * s);
      this.stationLayer.add(img);
      pool.imgs.push(img);
      pool.pos.push({ x: spawnX, y: spawnY });
    }
    while (pool.imgs.length > want) {
      pool.imgs.shift()!.destroy();
      pool.pos.shift();
    }
    const tint = per > 1 ? mix(C.ink, this.warn, Math.min(1, (per - 1) / 4)) : C.ink;
    for (let i = 0; i < pool.imgs.length; i++) {
      let c: number;
      let r: number;
      if (snake) {
        r = Math.floor(i / cols);
        c = r % 2 === 0 ? i % cols : cols - 1 - (i % cols);
      } else {
        c = Math.floor(i / rows);
        r = i % rows;
      }
      const tx = x + c * gap + gap / 2;
      const ty = y + r * gap + gap / 2;
      const p = pool.pos[i];
      const k = Math.min(1, dt * (5 + (i % 5)));
      p.x += (tx - p.x) * k;
      p.y += (ty - p.y) * k;
      const jig = Math.sin(this.time * 3 + i * 1.7) * 0.35 * s;
      pool.imgs[i].setPosition(p.x, p.y + jig).setTint(tint);
    }
  }

  // ---------- trains ----------

  private carLen(): number {
    return (this.opts.compact ? 8 : 17) * this.s;
  }

  private makeTrain(tr: Train): TrainView {
    const s = this.s;
    const c = this.scene.add.container(0, 0);
    const head = this.scene.add.image(0, 0, 'glow').setBlendMode(Phaser.BlendModes.ADD).setScale(0.6 * s, 0.36 * s).setTint(0xfff4dc).setAlpha(0.7);
    const body = this.scene.add.graphics();
    const doors = this.scene.add.graphics();
    c.add([head, body, doors]);
    this.trainLayer.add(c);
    c.setAlpha(0);
    return { tr, c, body, doors, head, len: 0, door: 0, wasDwell: false, x: 0, y: 0, ang: 0, visible: false, cars: -1 };
  }

  private drawTrainBody(v: TrainView): void {
    const s = this.s;
    const cars = v.tr.line.cars;
    v.cars = cars;
    const cl = this.carLen();
    const h = (this.opts.compact ? 9 : 12) * s;
    v.len = cars * cl;
    const g = v.body;
    g.clear();
    const color = v.tr.line.def.color;
    g.fillStyle(0x000000, 1);
    g.fillRect(-v.len - 1, -h / 2 - 1.5, v.len + 2, h + 3);
    for (let i = 0; i < cars; i++) {
      const x0 = -(i + 1) * cl + 1;
      const cw = cl - 2;
      g.fillStyle(0x8d99a6, 1);
      g.fillRect(x0, -h / 2, cw, h);
      g.fillStyle(0xc9d2db, 1);
      g.fillRect(x0, -h / 2, cw, 1.6 * s);
      g.fillStyle(0x5d6772, 1);
      g.fillRect(x0, h / 2 - 1.4 * s, cw, 1.4 * s);
      g.fillStyle(0x161b21, 1);
      g.fillRect(x0 + 1.5 * s, -h / 2 + 2.6 * s, cw - 3 * s, 3.2 * s);
      g.fillStyle(color, 1);
      g.fillRect(x0, 1.2 * s, cw, 2.6 * s);
    }
    g.fillStyle(0x000000, 1);
    g.fillTriangle(1, -h / 2 - 1.5, 1, h / 2 + 1.5, 6.5 * s, 0);
    g.fillStyle(color, 1);
    g.fillTriangle(1, -h / 2 + 1, 1, h / 2 - 1, 5 * s, 0);
  }

  private drawDoors(v: TrainView): void {
    const s = this.s;
    const cl = this.carLen();
    const h = (this.opts.compact ? 9 : 12) * s;
    const g = v.doors;
    g.clear();
    if (v.door < 0.02) return;
    const w = 3.4 * s * v.door;
    for (let i = 0; i < v.cars; i++) {
      for (const f of [0.28, 0.72]) {
        const cx = -(i + 1) * cl + 1 + (cl - 2) * f;
        g.fillStyle(0xfff1d6, 0.9 * v.door);
        g.fillRect(cx - w / 2, -h / 2 + 2.2 * s, w, h - 3 * s);
      }
    }
  }

  private placeTrain(v: TrainView, dt: number): void {
    const tr = v.tr;
    const pos = this.sim.trainPos(tr);
    const want = pos !== null;
    if (want !== v.visible) {
      v.visible = want;
      this.scene.tweens.add({ targets: v.c, alpha: want ? 1 : 0, duration: 350 });
    }
    if (!pos) return;
    if (v.cars !== tr.line.cars) this.drawTrainBody(v);
    const half = v.len / 2;
    let p: { x: number; y: number; ang: number };
    const li = tr.line.idx;
    // express trains on their own track run down the middle
    const lane = tr.svc.express && tr.line.def.expressPaths && tr.svc.path[0].track !== tr.line.services[tr.dir][0].path[0].track ? 0 : 1;
    if (pos.a === pos.b) {
      const svc = tr.svc;
      if (tr.pi > 0) p = this.pathPoint(li, svc.path[tr.pi - 1].st, pos.a, 1, half, lane);
      else p = this.pathPoint(li, pos.a, svc.path[1].st, 0, half, lane);
    } else {
      const A = this.sim.stations[pos.a];
      const B = this.sim.stations[pos.b];
      const L = Math.hypot(B.x - A.x, B.y - A.y);
      let f = pos.f;
      if (tr.state === TS.WAIT_BERTH) f = Math.min(f, 1 - (half * 2 + 10) / L);
      p = this.pathPoint(li, pos.a, pos.b, f, half, lane);
    }
    if (v.c.alpha < 0.05 || Math.hypot(p.x - v.x, p.y - v.y) > 300) {
      v.x = p.x;
      v.y = p.y;
      v.ang = p.ang;
    } else {
      const k = Math.min(1, dt * 18);
      v.x += (p.x - v.x) * k;
      v.y += (p.y - v.y) * k;
      let da = p.ang - v.ang;
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      // a reversal or a jump: snap instead of visibly pivoting
      if (Math.abs(da) > 1) v.ang = p.ang;
      else v.ang += da * Math.min(1, dt * 10);
    }
    v.c.setPosition(v.x, v.y).setRotation(v.ang);
    v.head.setPosition(12 * this.s, 0).setAlpha(0.3 + 0.45 * Math.min(1, pos.v / 12));
    const dwell = tr.state === TS.DWELL && this.sim.now < tr.dwellEnd - 3;
    if (dwell && !v.wasDwell && !this.opts.quiet && this.sim.trains.length < 30) synth.chime();
    if (!dwell && v.wasDwell && !this.opts.quiet && this.sim.trains.length < 30) synth.doorsClose();
    v.wasDwell = dwell;
    v.door += ((dwell ? 1 : 0) - v.door) * Math.min(1, dt * 8);
    this.drawDoors(v);
  }

  // ---------- feed effects ----------

  private handleFeed(e: FeedEvent): void {
    const s = this.s;
    if (e.k === 'board' || e.k === 'alight') {
      const sv = this.stations[e.st];
      const tr = this.sim.trains.find((t) => t.id === e.train);
      if (!sv || !tr || this.flyers.length > MAX_FLYERS || this.opts.trays === false || this.opts.compact) return;
      const n = Math.min(10, Math.ceil(e.n / 6));
      const len = tr.line.cars * this.carLen();
      // along the line direction at this station: perpendicular to the cluster offset
      const lx = -sv.oy;
      const ly = sv.ox;
      for (let i = 0; i < n; i++) {
        const img = this.scene.add.image(-100, -100, 'dot').setScale(0.34 * s).setTint(C.ink).setAlpha(0);
        this.fxLayer.add(img);
        const along = (i / Math.max(1, n - 1) - 0.5) * len * 0.8;
        const tx = sv.x + lx * along + sv.ox * this.trackOff;
        const ty = sv.y + ly * along + sv.oy * this.trackOff;
        const boarding = e.k === 'board';
        let sx = sv.trayX + 8 + Math.random() * Math.max(1, sv.trayW - 16);
        let sy = sv.trayY + Math.random() * sv.trayH;
        if (!boarding && this.opts.detail) {
          // alighting riders head for the stairs and out
          sx = sv.trayX + sv.trayW * (0.3 + Math.random() * 0.4);
          sy = sv.trayY + sv.trayH + 50 * s;
        }
        this.flyers.push({
          img, t: -i * 0.04, dur: 0.5,
          x0: boarding ? sx : tx, y0: boarding ? sy : ty,
          x1: boarding ? tx : sx, y1: boarding ? ty : sy,
          tint: boarding ? tr.line.def.color : undefined,
        });
      }
    } else if (e.k === 'close') {
      const sv = this.stations[e.st];
      if (!sv) return;
      this.sparks.setParticleTint(this.warn);
      this.sparks.explode(40, sv.x, sv.y);
    }
  }

  // ---------- frame ----------

  update(dt: number): void {
    this.time += dt;
    for (const e of this.sim.drainFeed()) {
      this.handleFeed(e);
      this.opts.onFeed?.(e);
    }
    for (const v of this.stations) this.drawStation(v, dt);
    for (const tr of this.sim.trains) {
      let v = this.trains.get(tr.id);
      if (!v) {
        v = this.makeTrain(tr);
        this.trains.set(tr.id, v);
      }
      this.placeTrain(v, dt);
    }
    for (let i = this.flyers.length - 1; i >= 0; i--) {
      const f = this.flyers[i];
      f.t += dt;
      const u = Math.max(0, Math.min(1, f.t / f.dur));
      const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
      f.img.setPosition(f.x0 + (f.x1 - f.x0) * e, f.y0 + (f.y1 - f.y0) * e - Math.sin(u * Math.PI) * 6 * this.s);
      f.img.setAlpha(f.t < 0 ? 0 : 1 - Math.max(0, u - 0.75) / 0.25);
      if (f.t >= f.dur) {
        if (f.tint !== undefined) {
          this.sparks.setParticleTint(f.tint);
          this.sparks.explode(2, f.img.x, f.img.y);
        }
        f.img.destroy();
        this.flyers.splice(i, 1);
      }
    }
    this.drawIncidents();
    this.drawSelection();
  }

  private drawIncidents(): void {
    const g = this.incG;
    g.clear();
    const s = this.s;
    const seen = new Set<string>();
    for (const seg of this.sim.segs.values()) {
      if (!seg.closed && seg.limit === Infinity) continue;
      const key = [Math.min(seg.a, seg.b), Math.max(seg.a, seg.b), seg.closed ? 'c' : 's'].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const A = this.sim.stations[seg.a];
      const B = this.sim.stations[seg.b];
      const L = Math.hypot(B.x - A.x, B.y - A.y) || 1;
      const ux = (B.x - A.x) / L;
      const uy = (B.y - A.y) / L;
      const nx = -uy;
      const ny = ux;
      const inset = 18 * s;
      const x0 = A.x + ux * inset;
      const y0 = A.y + uy * inset;
      const len = L - inset * 2;
      if (seg.closed) {
        // a dark band with warning hatching across the track
        const hw = 13 * s;
        g.fillStyle(0x000000, 0.85);
        g.fillPoints([
          { x: x0 + nx * hw, y: y0 + ny * hw }, { x: x0 + ux * len + nx * hw, y: y0 + uy * len + ny * hw },
          { x: x0 + ux * len - nx * hw, y: y0 + uy * len - ny * hw }, { x: x0 - nx * hw, y: y0 - ny * hw },
        ], true);
        const pulse = 0.55 + 0.45 * Math.sin(this.time * 4);
        g.lineStyle(3 * s, this.warn, pulse);
        for (let d = 0; d < len - 6 * s; d += 12 * s) {
          const cx = x0 + ux * d;
          const cy = y0 + uy * d;
          g.lineBetween(cx + nx * hw, cy + ny * hw, cx + ux * 8 * s - nx * hw, cy + uy * 8 * s - ny * hw);
        }
      } else {
        // slow block: an amber dashed rule beside the track
        g.lineStyle(3 * s, this.warn, 0.55 + 0.35 * Math.sin(this.time * 3));
        const off = 16 * s;
        for (let d = 0; d < len; d += 14 * s) {
          const e = Math.min(len, d + 8 * s);
          g.lineBetween(x0 + ux * d + nx * off, y0 + uy * d + ny * off, x0 + ux * e + nx * off, y0 + uy * e + ny * off);
          g.lineBetween(x0 + ux * d - nx * off, y0 + uy * d - ny * off, x0 + ux * e - nx * off, y0 + uy * e - ny * off);
        }
      }
    }
    // shuttle buses: a dashed road arc beside the gap, buses moving along it, riders waiting
    for (const bus of this.sim.buses) {
      let t = this.busTexts.get(bus.idx);
      if (!bus.active) {
        t?.setVisible(false);
        continue;
      }
      const A = this.sim.stations[bus.a];
      const B = this.sim.stations[bus.b];
      const mx = (A.x + B.x) / 2;
      const my = (A.y + B.y) / 2;
      const L = Math.hypot(B.x - A.x, B.y - A.y) || 1;
      let nx = -(B.y - A.y) / L;
      let ny = (B.x - A.x) / L;
      if (ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      const bulge = Math.min(90, L * 0.35) * s;
      const cx = mx + nx * bulge * 2;
      const cy = my + ny * bulge * 2;
      const at = (u: number) => ({
        x: (1 - u) * (1 - u) * A.x + 2 * (1 - u) * u * cx + u * u * B.x,
        y: (1 - u) * (1 - u) * A.y + 2 * (1 - u) * u * cy + u * u * B.y,
      });
      g.lineStyle(2.5 * s, this.ok, 0.8);
      for (let u = 0; u < 1; u += 0.05) {
        const p = at(u);
        const q = at(Math.min(1, u + 0.03));
        g.lineBetween(p.x, p.y, q.x, q.y);
      }
      // two buses shuttling in opposite directions
      for (const ph of [0, 0.5]) {
        const k = (this.time * 0.12 + ph) % 1;
        const u = k < 0.5 ? k * 2 : 2 - k * 2;
        const p = at(u);
        g.fillStyle(0x000000, 1);
        g.fillRect(p.x - 9 * s, p.y - 5 * s, 18 * s, 10 * s);
        g.fillStyle(this.ok, 1);
        g.fillRect(p.x - 8 * s, p.y - 4 * s, 16 * s, 8 * s);
        g.fillStyle(0x05070a, 1);
        g.fillRect(p.x - 6 * s, p.y - 2.5 * s, 12 * s, 2.5 * s);
      }
      if (!t) {
        t = this.scene.add.text(0, 0, '', monoStyle(Math.round(13 * Math.max(1, s)), this.ok, true)).setOrigin(0.5);
        this.fxLayer.add(t);
        this.busTexts.set(bus.idx, t);
      }
      const p = at(0.5);
      t.setVisible(true).setPosition(p.x + nx * 18 * s, p.y + ny * 18 * s).setText(`BUS  ${bus.qN[0] + bus.qN[1]} WAITING`);
    }
  }

  private drawSelection(): void {
    const g = this.selG;
    g.clear();
    const s = this.s;
    if (this.selectedLine !== null) {
      const geom = this.lineGeom.find((l) => l.line.idx === this.selectedLine);
      if (geom) {
        g.lineStyle(2, C.ink, 0.5 + 0.3 * Math.sin(this.time * 4));
        const w = 15 * s + 22 * s;
        for (let i = 1; i < geom.pts.length; i++) {
          const a = geom.pts[i - 1];
          const b = geom.pts[i];
          const L = Math.hypot(b.x - a.x, b.y - a.y);
          const nx = (-(b.y - a.y) / L) * (w / 2);
          const ny = ((b.x - a.x) / L) * (w / 2);
          g.lineBetween(a.x + nx, a.y + ny, b.x + nx, b.y + ny);
          g.lineBetween(a.x - nx, a.y - ny, b.x - nx, b.y - ny);
        }
      }
    }
    if (this.selectedStation !== null) {
      const v = this.stations[this.selectedStation];
      const r = 30 * s;
      const k = 8 * s;
      g.lineStyle(2, C.ink, 0.9);
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        g.lineBetween(v.x + sx * r, v.y + sy * r, v.x + sx * (r - k), v.y + sy * r);
        g.lineBetween(v.x + sx * r, v.y + sy * r, v.x + sx * r, v.y + sy * (r - k));
      }
    }
    if (this.selectedTrain !== null) {
      const v = this.trains.get(this.selectedTrain);
      if (v && v.visible) {
        const cx = v.x - (Math.cos(v.ang) * v.len) / 2;
        const cy = v.y - (Math.sin(v.ang) * v.len) / 2;
        g.lineStyle(2, C.ink, 0.6 + 0.4 * Math.sin(this.time * 6));
        g.strokeCircle(cx, cy, v.len / 2 + 12 * s);
      }
    }
  }

  // ---------- picking ----------

  pick(x: number, y: number): { kind: 'station'; idx: number } | { kind: 'train'; id: number } | { kind: 'line'; idx: number } | null {
    const s = this.s;
    let best: { kind: 'train'; id: number } | null = null;
    let bd = 22 * s;
    for (const v of this.trains.values()) {
      if (!v.visible) continue;
      const cx = v.x - (Math.cos(v.ang) * v.len) / 2;
      const cy = v.y - (Math.sin(v.ang) * v.len) / 2;
      const d = Math.hypot(cx - x, cy - y) - v.len / 2;
      if (d < bd) {
        bd = d;
        best = { kind: 'train', id: v.tr.id };
      }
    }
    if (best) return best;
    for (const v of this.stations) {
      const extra = this.opts.detail ? 260 * s : this.opts.compact ? 10 * s : 30 * s;
      const inCluster = x > v.trayX - 20 && x < v.trayX + v.trayW + 20 && y > v.trayY - 10 && y < v.trayY + v.trayH + extra;
      if (Math.hypot(v.x - x, v.y - y) < (this.opts.compact ? 20 : 28) * s || inCluster) return { kind: 'station', idx: v.st.idx };
      if (v.label) {
        const b = v.label.getBounds();
        if (b.contains(x, y)) return { kind: 'station', idx: v.st.idx };
      }
      if (v.plate && Math.abs(v.plate.x - x) < 120 * s && Math.abs(v.plate.y - y) < 22 * s) return { kind: 'station', idx: v.st.idx };
    }
    for (const { line, pts } of this.lineGeom) {
      for (let i = 1; i < pts.length; i++) if (distToSeg(x, y, pts[i - 1], pts[i]) < 16 * s) return { kind: 'line', idx: line.idx };
    }
    return null;
  }

  hotspot(): { v: StationView; stress: number } | null {
    let best: StationView | null = null;
    for (const v of this.stations) if (!best || v.stress > best.stress) best = v;
    return best ? { v: best, stress: best.stress } : null;
  }

  meanTrainSpeed(): number {
    let s = 0;
    let n = 0;
    for (const tr of this.sim.trains) {
      const p = this.sim.trainPos(tr);
      if (!p) continue;
      s += p.v;
      n++;
    }
    return n ? s / n / 18 : 0;
  }

  drainOnly(): void {
    this.sim.drainFeed();
  }

  destroy(): void {
    this.root.destroy();
  }
}

/** Shift a polyline sideways by d (positive = right of the direction of travel), mitred. */
function offsetPolyline(pts: { x: number; y: number }[], d: number): { x: number; y: number }[] {
  if (!d || pts.length < 2) return pts.map((p) => ({ ...p }));
  const n = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
  };
  return pts.map((p, i) => {
    const n0 = i > 0 ? n(pts[i - 1], p) : n(p, pts[i + 1]);
    const n1 = i < pts.length - 1 ? n(p, pts[i + 1]) : n0;
    let mx = n0.x + n1.x;
    let my = n0.y + n1.y;
    const ml = Math.hypot(mx, my) || 1;
    mx /= ml;
    my /= ml;
    const k = d / Math.max(0.5, mx * n0.x + my * n0.y);
    return { x: p.x + mx * k, y: p.y + my * k };
  });
}

function distToSeg(px: number, py: number, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / L2));
  return Math.hypot(px - (a.x + dx * t), py - (a.y + dy * t));
}
