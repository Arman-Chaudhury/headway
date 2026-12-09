import Phaser from 'phaser';
import { levelById, LEVELS } from '../../core/data';
import {
  buildScenario, buy, canBuy, clockString, DISPATCH, gameSeed, newLevelState, parseClock, settleWave, starsFor, UPGRADES,
  upgradeCount, type DispatchKind, type LevelDef, type LevelState, type UpgradeDef, type WaveResult,
} from '../../core/level';
import { Sim, TS, type FeedEvent, type LineRT, type StationRT, type Train, type WaveEvent } from '../../sim';
import { synth } from '../audio/synth';
import { analyzeWave, counterfactuals } from '../../core/report';
import { isProfessor, solutionFor } from '../professor';
import { addScanlines, drawBackdrop } from '../fx/backdrop';
import { BoardView } from '../render/board';
import { drawLineMarker } from '../render/marker';
import { loadProgress, saveProgress, type Settings } from '../save';
import { PushButton } from '../ui/button';
import { drawIcon, type IconName } from '../ui/icons';
import { Panel } from '../ui/panel';
import { SplitFlap } from '../ui/splitflap';
import { C, CB, H, hex, LINE_COLORS, monoStyle, signStyle, W } from '../theme';

type Phase = 'build' | 'wave' | 'report' | 'end';
type Selection = { kind: 'station'; idx: number } | { kind: 'line'; idx: number } | { kind: 'train'; id: number } | null;

const SIM_PER_SEC = 10; // simulated seconds per real second at 1x

const EVENT_INFO: Record<WaveEvent['type'], { name: string; icon: IconName; sting: Parameters<typeof synth.sting>[0] }> = {
  rush: { name: 'Rush Hour', icon: 'rider', sting: 'rush' },
  signal: { name: 'Signal Failure', icon: 'signal', sting: 'signal' },
  sick: { name: 'Sick Passenger', icon: 'hold', sting: 'sick' },
  burst: { name: 'Game Night', icon: 'served', sting: 'burst' },
  closure: { name: 'Track Closure', icon: 'closed', sting: 'closure' },
  weekend: { name: 'Weekend Work', icon: 'clock', sting: 'weekend' },
  blizzard: { name: 'The Blizzard', icon: 'warn', sting: 'blizzard' },
};

export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function fmtDur(sec: number): string {
  if (!isFinite(sec)) return '--:--';
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export class GameScene extends Phaser.Scene {
  level!: LevelDef;
  state!: LevelState;
  sim!: Sim;
  board!: BoardView;
  phase: Phase = 'build';
  speed = 1;
  private paused = false;
  private simClock = 0;
  private boardLayer!: Phaser.GameObjects.Container;
  private settings!: Settings;
  private warn = C.warn;
  private ok = C.ok;

  // HUD
  private flBudget!: SplitFlap;
  private flClock!: SplitFlap;
  private flServed!: SplitFlap;
  private flLost!: SplitFlap;
  private closeLamps!: Phaser.GameObjects.Graphics;
  private waveLabel!: Phaser.GameObjects.Text;
  private speedBtns: PushButton[] = [];
  private hudTick = 0;

  // panels
  private inspector?: Panel;
  private inspectorSel: Selection = null;
  private inspectorRefresh?: () => void;
  private bottom?: Panel;
  private bottomRefresh?: () => void;
  private overlay?: Phaser.GameObjects.Container;
  private banner?: Phaser.GameObjects.Container;
  private cooldowns: Record<DispatchKind, number> = { hold: -1e9, shortTurn: -1e9, skip: -1e9 };
  private selection: Selection = null;
  private nudge = { x: 0, y: 0 };

  constructor() {
    super('game');
  }

  init(data: { levelId?: string; wave?: number; resume?: boolean; demo?: boolean }): void {
    this.level = levelById(data.levelId ?? '') ?? LEVELS[0];
    const prog = loadProgress();
    if (data.resume && prog.current && prog.current.levelId === this.level.id) this.state = prog.current;
    else this.state = newLevelState(this.level);
    if (data.wave) this.state.wave = Math.min(data.wave, this.level.waves.length - 1);
    this.phase = 'build';
    this.selection = null;
    this.inspectorSel = null;
    this.paused = false;
    this.speedBtns = [];
  }

  create(): void {
    (window as unknown as { __hw: GameScene }).__hw = this;
    this.settings = this.registry.get('settings');
    if (this.settings.colorblind) {
      this.warn = CB.warn;
      this.ok = CB.ok;
    } else {
      this.warn = C.warn;
      this.ok = C.ok;
    }
    this.speed = this.settings.speed;
    drawBackdrop(this);
    this.boardLayer = this.add.container(0, 0);
    this.buildHud();
    this.enterBuild();
    addScanlines(this);
    this.bindKeys();
    this.input.on('pointerdown', (p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) => {
      synth.start();
      if (over.length) return;
      const hit = this.board.pick(p.worldX - this.boardLayer.x, p.worldY - this.boardLayer.y);
      this.select(hit);
    });
    this.cameras.main.fadeIn(400, 4, 6, 9);
    this.events.on('resume', () => {
      this.settings = this.registry.get('settings');
    });
  }

  // ---------- sim lifecycle ----------

  /** The level state as the wave started, for the hindsight replay. */
  private preWave?: LevelState;

  private seed(): number {
    return gameSeed(this.level, this.state.wave);
  }

  /** Build-phase preview: warm the sim up so trains are spread out, then freeze. */
  private makeSim(): void {
    const sc = buildScenario(this.level, this.state, this.seed());
    for (const l of sc.lines) l.color = LINE_COLORS[l.id] ?? C.dim;
    this.sim = new Sim(sc);
    this.sim.runUntil(sc.warmup);
    this.simClock = this.sim.now;
    this.board?.destroy();
    this.board = new BoardView(this, this.sim, {
      scale: this.level.scale,
      detail: this.level.detail,
      compact: this.level.compact,
      palette: { warn: this.warn, ok: this.ok },
      onFeed: (e) => this.onFeed(e),
    });
    this.boardLayer.add(this.board.root);
    this.board.drainOnly();
    this.reselect();
  }

  private reselect(): void {
    const sel = this.selection;
    this.board.selectedStation = sel?.kind === 'station' ? sel.idx : null;
    this.board.selectedLine = sel?.kind === 'line' ? sel.idx : null;
    this.board.selectedTrain = sel?.kind === 'train' ? sel.id : null;
    if (sel?.kind === 'train' && !this.sim.trains.some((t) => t.id === sel.id)) this.select(null);
    else this.openInspector(true);
  }

  private enterBuild(): void {
    this.phase = 'build';
    this.paused = false;
    this.cooldowns = { hold: -1e9, shortTurn: -1e9, skip: -1e9 };
    this.makeSim();
    this.showBuildBar();
    this.saveCurrent();
    this.refreshHud(true);
  }

  /** Testing hook: buy an upgrade as if its button was pressed. */
  buyFor(id: string, target: string): boolean {
    if (this.phase !== 'build' || !buy(this.level, this.state, id, target)) return false;
    this.makeSim();
    this.refreshHud();
    this.showBuildBar();
    return true;
  }

  /** Testing hook: jump the running wave forward by sim seconds. */
  fastForward(sec: number): void {
    this.simClock += sec;
    this.sim.runUntil(this.simClock);
  }

  startWave(): void {
    if (this.phase !== 'build') return;
    this.preWave = JSON.parse(JSON.stringify(this.state)) as LevelState;
    this.phase = 'wave';
    this.paused = false;
    this.setSpeed(this.speed || 1);
    this.showWaveBar();
    this.openInspector(true);
    const w = this.level.waves[this.state.wave];
    this.showBanner(`WAVE ${this.state.wave + 1}: ${w.name.toUpperCase()}`, w.forecast, this.ok, 'play');
  }

  private endWave(): void {
    this.phase = 'report';
    const res = settleWave(this.level, this.state, this.sim.m);
    if (res.failed) {
      this.finishLevel(false, res);
      return;
    }
    this.showReport(res);
  }

  private finishLevel(won: boolean, last?: WaveResult): void {
    this.phase = 'end';
    const prog = loadProgress();
    prog.current = undefined;
    if (won) {
      const stars = starsFor(this.level, this.state);
      prog.stars[this.level.id] = Math.max(prog.stars[this.level.id] ?? 0, stars);
      prog.unlocked = Math.max(prog.unlocked, this.level.num + 1);
      synth.victory();
    } else synth.defeat();
    saveProgress(prog);
    this.showEnd(won, last);
  }

  private saveCurrent(): void {
    const prog = loadProgress();
    prog.current = this.state;
    saveProgress(prog);
  }

  // ---------- frame ----------

  update(_t: number, dtMs: number): void {
    const dt = Math.min(0.05, dtMs / 1000);
    if (this.phase === 'wave' && !this.paused && this.speed > 0) {
      this.simClock += dt * SIM_PER_SEC * this.speed;
      this.sim.runUntil(this.simClock);
      if (this.state.closures + this.sim.m.closures > this.level.lose.maxClosures) {
        const res = settleWave(this.level, this.state, this.sim.m);
        this.finishLevel(false, res);
      } else if (this.sim.finished) this.endWave();
    }
    const frozen = this.phase !== 'wave' || this.paused || this.speed === 0;
    this.board.update(frozen ? dt * 0.25 : dt);
    this.hudTick += dt;
    if (this.hudTick > 0.2) {
      this.hudTick = 0;
      this.refreshHud();
      this.inspectorRefresh?.();
      this.bottomRefresh?.();
    }
    // camera nudge toward the most stressed platform
    const hot = this.board.hotspot();
    let tx = 0;
    let ty = 0;
    if (hot && hot.stress > 0.85 && this.phase === 'wave') {
      tx = Phaser.Math.Clamp((W / 2 - 200 - hot.v.x) * -0.03, -18, 18);
      ty = Phaser.Math.Clamp((H / 2 - hot.v.y) * -0.03, -14, 14);
    }
    this.nudge.x += (tx - this.nudge.x) * Math.min(1, dt * 1.5);
    this.nudge.y += (ty - this.nudge.y) * Math.min(1, dt * 1.5);
    this.boardLayer.setPosition(-this.nudge.x, -this.nudge.y);
    // sound bed
    if (this.phase === 'wave' && !this.paused) {
      synth.setStress(hot ? Math.min(1, hot.stress) : 0);
      synth.setRumble(Math.min(1, this.board.meanTrainSpeed()));
      let fill = 0;
      for (const s of this.sim.stations) fill = Math.max(fill, s.platN / s.K);
      synth.setFill(fill);
    } else {
      synth.setRumble(0);
      synth.setFill(0);
      synth.setStress(0);
    }
  }

  private onFeed(e: FeedEvent): void {
    if (e.k === 'close') {
      synth.closure();
      this.cameras.main.shake(380, 0.006);
      const st = this.sim.stations[e.st];
      this.showBanner(`${st.name.toUpperCase()} CLOSED`, `Backlog passed ${st.closeBacklog} riders. Entry is shut for ${fmtDur(this.sim.sc.closeCooldown)}.`, this.warn, 'closed');
    } else if (e.k === 'event' && e.on) {
      const info = EVENT_INFO[e.ev.type];
      synth.sting(info.sting);
      this.showBanner(info.name.toUpperCase(), this.describeEvent(e.ev), this.warn, info.icon);
    }
  }

  stationName(id: string): string {
    return this.level.stations.find((s) => s.id === id)?.name ?? id;
  }

  describeEvent(ev: WaveEvent): string {
    switch (ev.type) {
      case 'rush':
        return `Arrivals x${ev.mult} at ${ev.stations === 'all' ? 'every station' : [...new Set(ev.stations.map((s) => this.stationName(s)))].join(', ')} for ${Math.round(ev.dur / 60)} min.`;
      case 'burst':
        return `About ${fmtInt(ev.riders)} riders at ${this.stationName(ev.station)} within ${Math.round(ev.dur / 60)} min.`;
      case 'signal':
        return `Trains limited to ${Math.round(ev.vmax * 3.6)} km/h from ${this.stationName(ev.segs[0][0])} to ${this.stationName(ev.segs[ev.segs.length - 1][1])}.`;
      case 'sick':
        return `A train holds at ${this.stationName(ev.station)} for ${Math.round(ev.hold / 60)} min.`;
      case 'closure':
        return `No trains from ${this.stationName(ev.segs[0][0])} to ${this.stationName(ev.segs[ev.segs.length - 1][1])} for ${Math.round(ev.dur / 60)} min.${this.sim.buses.length ? ' Shuttle buses run across the gap.' : ''}`;
      case 'weekend':
        return `Track work: line ${ev.line} runs every ${ev.headwayMult} times its usual headway.`;
      case 'blizzard':
        return `Speeds x${ev.speed}, dwell x${ev.dwell}, ridership x${ev.ridership}.`;
    }
  }

  // ---------- HUD ----------

  private buildHud(): void {
    const hud = new Panel(this, 16, 12, W - 32, 100, { screws: true, k: 10 });
    const b = hud.content;
    const m = this.add.graphics();
    const line = this.level.lines[0];
    drawLineMarker(m, line.shape, 62, 50, 20, LINE_COLORS[line.id] ?? C.dim);
    b.add(m);
    b.add(this.add.text(62, 51, line.label, signStyle(26, 0x05070a, 800)).setOrigin(0.5));
    b.add(this.add.text(118, 32, this.level.title.toUpperCase(), signStyle(30, C.ink, 800)).setOrigin(0, 0.5).setLetterSpacing(2));
    this.waveLabel = this.add.text(118, 66, '', signStyle(19, C.dim, 600)).setOrigin(0, 0.5).setLetterSpacing(1.5);
    b.add(this.waveLabel);

    const group = (x: number, label: string, icon: IconName, n: number, color: number) => {
      const g = this.add.graphics();
      drawIcon(g, icon, x + 10, 26, 18, C.dim);
      b.add(g);
      b.add(this.add.text(x + 26, 26, label, signStyle(16, C.dim, 600)).setOrigin(0, 0.5).setLetterSpacing(2));
      const f = new SplitFlap(this, x, 42, n, 26, color);
      b.add(f);
      return f;
    };
    this.flBudget = group(470, 'BUDGET', 'coin', 7, this.ok);
    this.flClock = group(660, 'CLOCK', 'clock', 5, C.ink);
    this.flServed = group(810, 'SERVED', 'served', 7, C.ink);
    this.flLost = group(1000, 'LOST', 'lost', 6, this.warn);
    const cg = this.add.graphics();
    drawIcon(cg, 'closed', 1180, 26, 18, C.dim);
    b.add(cg);
    b.add(this.add.text(1196, 26, 'CLOSURES', signStyle(16, C.dim, 600)).setOrigin(0, 0.5).setLetterSpacing(2));
    this.closeLamps = this.add.graphics();
    b.add(this.closeLamps);

    const speeds: [IconName, string, number][] = [['pause', 'SPC', 0], ['play', '1', 1], ['ff2', '2', 2], ['ff4', '3', 4]];
    speeds.forEach(([icon, key, sp], i) => {
      const btn = new PushButton(this, 1420 + i * 86, 18, 74, 62, { icon, hotkey: key, onClick: () => this.setSpeed(sp) });
      b.add(btn);
      this.speedBtns.push(btn);
    });
    const menu = new PushButton(this, 1420 + 4 * 86 + 16, 18, 74, 62, { icon: 'gear', hotkey: 'ESC', onClick: () => this.togglePause() });
    b.add(menu);
    this.setSpeed(this.speed);
  }

  private setSpeed(sp: number): void {
    if (sp === 0) {
      // pause button toggles between paused and the last speed
      this.paused = !this.paused;
    } else {
      this.speed = sp;
      this.paused = false;
      this.settings.speed = sp as 1 | 2 | 4;
    }
    const active = this.paused ? 0 : this.speed;
    [0, 1, 2, 4].forEach((v, i) => this.speedBtns[i]?.setActive(v === active));
  }

  private refreshHud(instant = false): void {
    const anim = !instant;
    this.flBudget.setValue('$' + fmtInt(this.state.budget), anim);
    const w = this.level.waves[this.state.wave];
    const t = parseClock(w.start) + Math.max(0, this.sim.waveTime);
    this.flClock.setValue(clockString(t), anim);
    const served = this.state.served + (this.phase === 'wave' ? this.sim.m.served : 0);
    const lost = this.state.lost + (this.phase === 'wave' ? this.sim.m.lost : 0);
    this.flServed.setValue(fmtInt(served), anim);
    this.flLost.setValue(fmtInt(lost), anim);
    this.waveLabel.setText(`WAVE ${this.state.wave + 1} OF ${this.level.waves.length}   ${w.name.toUpperCase()}   ${this.phase === 'build' ? 'BUILD PHASE' : this.phase === 'wave' ? 'LIVE' : ''}`);
    // keep the subtitle clear of the budget counter
    this.waveLabel.setScale(Math.min(1, 330 / Math.max(1, this.waveLabel.width)), 1);
    // closure lamps: one per allowed closure plus the one that loses
    const g = this.closeLamps;
    g.clear();
    const used = this.state.closures + (this.phase === 'wave' ? this.sim.m.closures : 0);
    const n = this.level.lose.maxClosures + 1;
    for (let i = 0; i < n; i++) {
      const x = 1192 + i * 34;
      const on = i < used;
      g.fillStyle(0x000000, 1);
      g.fillCircle(x, 58, 13);
      g.fillStyle(0x2a3139, 1);
      g.fillCircle(x, 58, 11);
      g.fillStyle(on ? this.warn : 0x0b0e11, 1);
      g.fillCircle(x, 58, 8);
      if (i === n - 1) {
        g.lineStyle(2, on ? 0x000000 : this.warn, on ? 1 : 0.5);
        g.lineBetween(x - 4, 54, x + 4, 62);
        g.lineBetween(x + 4, 54, x - 4, 62);
      }
    }
  }

  // ---------- selection and inspector ----------

  select(hit: Selection): void {
    if (this.phase === 'end') return;
    const same = JSON.stringify(hit) === JSON.stringify(this.selection);
    this.selection = same ? null : hit;
    if (hit) synth.click();
    this.reselect();
  }

  private openInspector(force = false): void {
    const sel = this.selection;
    if (!force && JSON.stringify(sel) === JSON.stringify(this.inspectorSel)) return;
    const sameTarget = JSON.stringify(sel) === JSON.stringify(this.inspectorSel) && this.inspector;
    const old = this.inspector;
    this.inspectorSel = sel;
    this.inspector = undefined;
    this.inspectorRefresh = undefined;
    if (old) {
      if (sameTarget) old.destroy();
      else old.slideOut('right', () => old.destroy(), 60);
    }
    if (!sel) return;
    if (sel.kind === 'station') this.stationPanel(this.sim.stations[sel.idx], !sameTarget);
    else if (sel.kind === 'line') this.linePanel(this.sim.lines[sel.idx], !sameTarget);
    else {
      const tr = this.sim.trains.find((t) => t.id === sel.id);
      if (tr) this.trainPanel(tr, !sameTarget);
    }
  }

  private inspectorFrame(title: string, h: number, animate: boolean, lamp?: number): Panel {
    const p = new Panel(this, W - 476, 130, 460, h, { title, lamp });
    if (animate) p.slideIn('right', 0, 70);
    this.inspector = p;
    return p;
  }

  private rows(p: Panel, y0: number, rows: { icon: IconName; label: string; get: () => string; warn?: () => boolean }[]): () => void {
    const ig = this.add.graphics();
    p.content.add(ig);
    const texts: Phaser.GameObjects.Text[] = [];
    rows.forEach((r, i) => {
      const y = y0 + i * 40;
      drawIcon(ig, r.icon, 46, y, 20, C.dim);
      p.content.add(this.add.text(68, y, r.label.toUpperCase(), signStyle(19, C.dim, 600)).setOrigin(0, 0.5).setLetterSpacing(1));
      const t = this.add.text(p.w - 36, y, '', monoStyle(20, C.ink, true)).setOrigin(1, 0.5);
      texts.push(t);
      p.content.add(t);
      ig.lineStyle(1, C.faint, 0.5);
      ig.lineBetween(32, y + 20, p.w - 32, y + 20);
    });
    return () => {
      rows.forEach((r, i) => {
        texts[i].setText(r.get());
        texts[i].setColor(hex(r.warn?.() ? this.warn : C.ink));
      });
    };
  }

  private upgradeButtons(
    p: Panel, y0: number, scope: UpgradeDef['scope'], targetIn: string, describe: (u: UpgradeDef) => string,
    opts: { heading?: string; bh?: number; step?: number } = {},
  ): number {
    const list = UPGRADES.filter((u) => u.scope === scope && this.level.upgrades.includes(u.id));
    if (!list.length) return y0;
    const bh = opts.bh ?? 58;
    const step = opts.step ?? 68;
    let y = y0;
    if (opts.heading !== '') {
      const head = opts.heading ?? 'UPGRADES';
      p.content.add(this.add.text(32, y0, this.phase === 'build' ? head : `${head} (BUILD PHASE ONLY)`, signStyle(17, C.dim, 700)).setLetterSpacing(2.5));
      y += 26;
    }
    for (const u of list) {
      const target = u.scope === 'system' ? 'all' : targetIn;
      const n = upgradeCount(this.state, u.id, target);
      const check = canBuy(this.level, this.state, u.id, target);
      const sub = `$${u.cost} ${u.lifetime === 'wave' ? 'this wave' : ''}  ${describe(u)}`;
      const btn = new PushButton(this, 32, y, p.w - 64, bh, {
        label: `${u.name}${n ? `  x${n}` : ''}`, icon: u.icon as IconName, size: 20, sub,
        accent: u.lifetime === 'wave' ? this.warn : this.ok,
        onClick: () => {
          if (buy(this.level, this.state, u.id, target)) {
            this.makeSim();
            this.refreshHud();
            this.showBuildBar();
          }
        },
      });
      btn.setEnabled(this.phase === 'build' && check.ok);
      p.content.add(btn);
      y += step;
    }
    return y;
  }

  private stationPanel(st: StationRT, animate: boolean): void {
    const ups = UPGRADES.filter((u) => u.scope === 'station' && this.level.upgrades.includes(u.id)).length;
    const p = this.inspectorFrame(st.name, 342 + ups * 68 + 8, animate, this.ok);
    const lamp = () => p.setLamp(st.closed || this.sim.stress(st) > 0.85 || st.platN / st.K > 0.85 ? this.warn : this.ok);
    const meanWait = () => (st.recentWaits.length ? st.recentWaits.reduce((a, b) => a + b, 0) / st.recentWaits.length : NaN);
    const refresh = this.rows(p, 80, [
      { icon: 'rider', label: 'Arrival rate', get: () => `${fmtInt(this.sim.arrivalRate(st) * 3600)} /h` },
      { icon: 'platform', label: 'Platform load (K)', get: () => `${st.platN} / ${st.K}`, warn: () => st.platN / st.K > 0.85 },
      { icon: 'clock', label: 'Mean platform wait', get: () => fmtDur(meanWait()) },
      { icon: 'lost', label: 'Riders lost', get: () => fmtInt(st.stats.lost), warn: () => st.stats.lost > 0 },
      { icon: 'turnstile', label: `Turnstile line (c = ${st.c})`, get: () => (st.closed ? 'CLOSED' : `${st.tqN}`), warn: () => st.closed || st.tqN > st.c * 8 },
      { icon: 'stairs', label: `Stairs line (s = ${st.s})`, get: () => `${st.sqN + st.blockedN}`, warn: () => st.blockedN > 0 },
    ]);
    const def = this.level.stations.find((s) => s.id === st.id)!;
    this.upgradeButtons(p, 316, 'station', st.id, (u) => {
      if (u.id === 'turnstiles') return `c ${st.c} > ${st.c + 2}`;
      if (u.id === 'stairs') return `mu ${(st.muS * st.s).toFixed(1)} > ${(st.muS * st.s * 1.35).toFixed(1)} /s`;
      if (u.id === 'platform') return `K ${st.K} > ${Math.round(st.K * 1.4)}`;
      return '';
    });
    void def;
    this.inspectorRefresh = () => {
      refresh();
      lamp();
    };
    this.inspectorRefresh();
  }

  private linePanel(line: LineRT, animate: boolean): void {
    const lu = UPGRADES.filter((u) => u.scope === 'line' && this.level.upgrades.includes(u.id)).length;
    const su = UPGRADES.filter((u) => u.scope === 'system' && this.level.upgrades.includes(u.id)).length;
    const p = this.inspectorFrame(`Line ${line.def.label}`, 374 + (lu + su ? 26 + (lu + su) * 56 : 0) + 12, animate, LINE_COLORS[line.id]);
    const active = () => line.trains.filter((t) => t.state !== TS.LAYOVER);
    const capH = () => (3600 / line.headway) * line.cap;
    const refresh = this.rows(p, 80, [
      { icon: 'train', label: 'Fleet', get: () => `${line.trains.length} trains` },
      { icon: 'clock', label: 'Headway (H)', get: () => fmtDur(line.headway) },
      { icon: 'longer', label: 'Train size (b)', get: () => `${line.cars} cars, ${fmtInt(line.cap)}` },
      { icon: 'rider', label: 'Mean train load', get: () => { const a = active(); return a.length ? `${Math.round((a.reduce((s, t) => s + t.riders.length, 0) / a.length / line.cap) * 100)}%` : '0%'; } },
      { icon: 'chart', label: 'Capacity per direction', get: () => `${fmtInt(capH())} /h` },
    ]);
    // spacing strip: the loop unrolled, one tick per train, so bunching is visible
    const y = 80 + 5 * 40;
    p.content.add(this.add.text(32, y, 'SPACING', signStyle(17, C.dim, 700)).setLetterSpacing(2.5));
    const strip = this.add.graphics();
    p.content.add(strip);
    const drawStrip = () => {
      const x0 = 32;
      const x1 = p.w - 32;
      const sy = y + 46;
      strip.clear();
      strip.fillStyle(0x000000, 1);
      strip.fillRect(x0 - 2, sy - 16, x1 - x0 + 4, 32);
      strip.fillStyle(0x0b0f13, 1);
      strip.fillRect(x0, sy - 14, x1 - x0, 28);
      strip.lineStyle(1, C.faint, 1);
      strip.lineBetween(x0 + (x1 - x0) / 2, sy - 14, x0 + (x1 - x0) / 2, sy + 14);
      const n0 = line.services[0][0].path.length - 1;
      const n1 = line.services[1][0].path.length - 1;
      const total = n0 + n1 + 2;
      const pos: number[] = [];
      for (const tr of line.trains) {
        let u: number;
        if (tr.state === TS.LAYOVER) continue;
        const p0 = this.sim.trainPos(tr);
        const frac = p0 && p0.a !== p0.b ? p0.f : 0;
        const base = tr.dir === 0 ? tr.pi + frac : n0 + 1 + tr.pi + frac;
        u = base / total;
        pos.push(u);
        const x = x0 + u * (x1 - x0);
        strip.fillStyle(LINE_COLORS[line.id] ?? C.ink, 1);
        strip.fillRect(x - 4, sy - 9, 8, 18);
      }
      // gaps: mark pairs closer than a third of the even spacing
      pos.sort((a, b) => a - b);
      const even = 1 / Math.max(1, pos.length);
      for (let i = 1; i < pos.length; i++) {
        if (pos[i] - pos[i - 1] < even / 3) {
          const xa = x0 + pos[i - 1] * (x1 - x0);
          const xb = x0 + pos[i] * (x1 - x0);
          strip.lineStyle(2, this.warn, 1);
          strip.lineBetween(xa, sy + 13, xb, sy + 13);
        }
      }
    };
    p.content.add(this.add.text(32, y + 70, 'OUTBOUND', monoStyle(12, C.dim)).setOrigin(0, 0));
    p.content.add(this.add.text(p.w - 32, y + 70, 'RETURN', monoStyle(12, C.dim)).setOrigin(1, 0));
    const lineUps = UPGRADES.filter((u) => u.scope === 'line' && this.level.upgrades.includes(u.id));
    const yy = this.upgradeButtons(p, y + 94, 'line', line.id, (u) => {
      if (u.id === 'trains') return `H ${fmtDur(line.headway)} > ${fmtDur(line.cycle / (line.trains.length + 1))}`;
      if (u.id === 'cars') return `b ${fmtInt(line.cap)} > ${fmtInt(line.cap + line.def.capPerCar)}`;
      if (u.id === 'controllers') return 'dwell per rider -40%';
      if (u.id === 'express') return 'every 2nd train';
      return '';
    }, { bh: 50, step: 56 });
    void lineUps;
    // system-wide upgrades continue the same list, without a second heading
    this.upgradeButtons(p, lu ? yy : y + 94, 'system', 'all', (u) => (u.id === 'signals' ? `all lines  s ${Math.round(this.sim.sc.sMin)} > ${Math.round(this.sim.sc.sMin * 0.7)} s` : 'all lines'), { bh: 50, step: 56, heading: lu ? '' : 'UPGRADES' });
    this.inspectorRefresh = () => {
      refresh();
      drawStrip();
    };
    this.inspectorRefresh();
  }

  private trainPanel(tr: Train, animate: boolean): void {
    const p = this.inspectorFrame(`Train ${tr.line.def.label}-${tr.id}`, 240 + 26 + 3 * 92 + 16, animate, LINE_COLORS[tr.line.id]);
    const dest = () => this.sim.stations[tr.svc.path[tr.svc.path.length - 1].st].name;
    const stateName = () => ({ [TS.LAYOVER]: 'Terminal', [TS.DWELL]: 'Doors open', [TS.WAIT_DEPART]: 'Held at signal', [TS.RUN]: 'Running', [TS.WAIT_BERTH]: 'Waiting for platform', [TS.PASS]: 'Passing' })[tr.state];
    const refresh = this.rows(p, 80, [
      { icon: 'back', label: 'Toward', get: () => dest() },
      { icon: 'rider', label: 'Load', get: () => `${tr.riders.length} / ${tr.line.cap}`, warn: () => tr.riders.length > tr.line.cap * 0.9 },
      { icon: 'signal', label: 'State', get: () => stateName() ?? '' },
      { icon: 'clock', label: 'Next actions', get: () => [tr.skipNext ? 'skip' : '', tr.shortTurn ? 'turn' : ''].filter(Boolean).join(', ') || 'none' },
    ]);
    const y0 = 80 + 4 * 40;
    p.content.add(this.add.text(32, y0, this.phase === 'wave' ? 'DISPATCHER' : 'DISPATCHER (DURING WAVES)', signStyle(17, C.dim, 700)).setLetterSpacing(2.5));
    const btns: [DispatchKind, PushButton][] = [];
    (Object.keys(DISPATCH) as DispatchKind[]).forEach((k, i) => {
      const d = DISPATCH[k];
      const b = new PushButton(this, 32, y0 + 26 + i * 92, p.w - 64, 82, {
        label: d.name, icon: d.icon as IconName, hotkey: d.key, size: 21, sub: `$${d.cost}  ${d.explain}`, accent: this.warn,
        onClick: () => this.dispatch(k),
      });
      p.content.add(b);
      btns.push([k, b]);
    });
    this.inspectorRefresh = () => {
      refresh();
      for (const [k, b] of btns) {
        const left = this.cooldowns[k] + DISPATCH[k].cooldown - this.sim.now;
        b.setEnabled(this.phase === 'wave' && left <= 0 && this.state.budget >= DISPATCH[k].cost && tr.state !== TS.LAYOVER);
        b.setSub(left > 0 && this.phase === 'wave' ? `cooling down ${fmtDur(left)}` : `$${DISPATCH[k].cost}  ${DISPATCH[k].explain}`);
      }
    };
    this.inspectorRefresh();
  }

  private dispatch(k: DispatchKind): void {
    if (this.phase !== 'wave' || this.selection?.kind !== 'train') return;
    const id = this.selection.id;
    const d = DISPATCH[k];
    if (this.cooldowns[k] + d.cooldown > this.sim.now || this.state.budget < d.cost) return;
    const ok =
      k === 'hold' ? this.sim.apply({ type: 'hold', train: id, seconds: DISPATCH.hold.seconds })
      : k === 'skip' ? this.sim.apply({ type: 'skip', train: id })
      : this.sim.apply({ type: 'shortTurn', train: id });
    if (ok) {
      this.state.budget -= d.cost;
      this.cooldowns[k] = this.sim.now;
      this.refreshHud();
    }
  }

  // ---------- bottom bars ----------

  private replaceBottom(p: Panel): void {
    const old = this.bottom;
    if (old) old.slideOut('bottom', () => old.destroy(), 60);
    this.bottom = p;
    p.slideIn('bottom', 80, 70);
  }

  private showBuildBar(): void {
    const w = this.level.waves[this.state.wave];
    const p = new Panel(this, 16, H - 196, W - 32, 184, { title: `Forecast: wave ${this.state.wave + 1}, ${w.name}`, lamp: this.warn });
    const b = p.content;
    b.add(this.add.text(40, 64, `${w.start}  /  ${w.duration} MIN`, monoStyle(18, C.ok, true)));
    const fc = this.add.text(40, 92, w.forecast, signStyle(24, C.ink, 600)).setWordWrapWidth(860);
    if (fc.height > 40) fc.setFontSize(19).setY(86).setLineSpacing(-2);
    b.add(fc);
    const sol = isProfessor() ? solutionFor(this.level.id)?.waves[this.state.wave] : undefined;
    if (sol) {
      const list = sol.buys.length ? sol.buys.map((u) => u.name).join(';  ') : 'nothing this wave';
      b.add(this.add.text(940, 62, 'PROFESSOR: SOLUTION BUYS', signStyle(16, C.ok, 700)).setLetterSpacing(2));
      b.add(this.add.text(940, 86, list, monoStyle(14, C.ok)).setWordWrapWidth(560).setLineSpacing(3));
    } else if (w.tip) b.add(this.add.text(940, 62, w.tip, monoStyle(15, C.dim)).setWordWrapWidth(560).setLineSpacing(4));
    // event chips
    const g = this.add.graphics();
    b.add(g);
    let x = 40;
    for (const ev of w.events) {
      const info = EVENT_INFO[ev.type];
      const label = `${info.name.toUpperCase()}  ${clockString(parseClock(w.start) + ev.at)}`;
      const t = this.add.text(x + 38, 148, label, signStyle(18, this.warn, 700)).setOrigin(0, 0.5).setLetterSpacing(1.5);
      const cw = t.width + 52;
      g.fillStyle(0x000000, 1);
      g.fillRect(x - 2, 132, cw + 4, 32);
      g.fillStyle(0x1a1510, 1);
      g.fillRect(x, 134, cw, 28);
      g.fillStyle(this.warn, 1);
      g.fillRect(x, 134, 4, 28);
      drawIcon(g, info.icon, x + 22, 148, 18, this.warn);
      b.add(t);
      x += cw + 14;
    }
    if (!w.events.length) b.add(this.add.text(40, 148, 'NO INCIDENTS EXPECTED', signStyle(18, C.dim, 700)).setOrigin(0, 0.5).setLetterSpacing(1.5));
    const start = new PushButton(this, p.w - 340, 56, 300, 96, {
      label: 'Start wave', icon: 'play', hotkey: 'ENTER', size: 32, accent: this.ok, onClick: () => this.startWave(),
    });
    b.add(start);
    b.add(this.add.text(p.w - 380, 152, 'Click a station or a line to buy upgrades', monoStyle(13, C.dim)).setOrigin(1, 0.5));
    this.bottomRefresh = undefined;
    this.replaceBottom(p);
  }

  private showWaveBar(): void {
    const w = this.level.waves[this.state.wave];
    const p = new Panel(this, 16, H - 132, W - 32, 120, { screws: true });
    const b = p.content;
    const g = this.add.graphics();
    b.add(g);
    const evText = this.add.text(48, 44, '', signStyle(22, this.warn, 700)).setOrigin(0, 0.5).setLetterSpacing(1.5);
    const evSub = this.add.text(48, 78, '', monoStyle(15, C.dim)).setOrigin(0, 0.5).setWordWrapWidth(900).setMaxLines(2).setLineSpacing(2);
    b.add([evText, evSub]);
    const hint = this.add.text(1000, 44, 'DISPATCHER', signStyle(18, C.dim, 700)).setOrigin(0, 0.5).setLetterSpacing(2.5);
    const hint2 = this.add.text(1000, 78, 'Click a train, then H hold / T short turn / K skip', monoStyle(15, C.dim)).setOrigin(0, 0.5);
    b.add([hint, hint2]);
    const prog = this.add.graphics();
    b.add(prog);
    const tl = this.add.text(p.w - 40, 44, '', monoStyle(20, C.ink, true)).setOrigin(1, 0.5);
    b.add(tl);
    this.bottomRefresh = () => {
      const act = this.sim.activeEvents;
      if (act.length) {
        const ev = act[act.length - 1];
        const info = EVENT_INFO[ev.type];
        evText.setText(info.name.toUpperCase() + (act.length > 1 ? `  +${act.length - 1}` : ''));
        evSub.setText(this.describeEvent(ev));
        g.clear();
        drawIcon(g, info.icon, 28, 44, 20, this.warn);
      } else {
        const next = w.events.find((e) => e.at > this.sim.waveTime);
        evText.setText(next ? `NEXT: ${EVENT_INFO[next.type].name.toUpperCase()}` : 'ALL CLEAR');
        evText.setColor(hex(next ? C.ink : this.ok));
        evSub.setText(next ? `in ${fmtDur((next.at - this.sim.waveTime))} sim time` : 'No more incidents this wave');
        g.clear();
        drawIcon(g, next ? 'clock' : 'check', 28, 44, 20, next ? C.dim : this.ok);
      }
      if (act.length) evText.setColor(hex(this.warn));
      const f = Math.max(0, Math.min(1, this.sim.waveTime / this.sim.sc.duration));
      const x0 = 1500;
      const x1 = p.w - 200;
      prog.clear();
      prog.fillStyle(0x000000, 1);
      prog.fillRect(x0 - 2, 70, x1 - x0 + 4, 18);
      const segs = 20;
      const sw = (x1 - x0 - (segs - 1) * 2) / segs;
      for (let i = 0; i < segs; i++) {
        prog.fillStyle(i / segs < f ? this.ok : 0x161b21, 1);
        prog.fillRect(x0 + i * (sw + 2), 72, sw, 14);
      }
      for (const ev of w.events) {
        const ex = x0 + (ev.at / this.sim.sc.duration) * (x1 - x0);
        prog.fillStyle(this.warn, 1);
        prog.fillTriangle(ex - 6, 62, ex + 6, 62, ex, 70);
      }
      tl.setText(`${fmtDur(this.sim.sc.duration - this.sim.waveTime)} LEFT`);
    };
    this.bottomRefresh();
    this.replaceBottom(p);
  }

  // ---------- banners and overlays ----------

  private showBanner(title: string, sub: string, color: number, icon: IconName): void {
    this.banner?.destroy();
    const w = 900;
    const c = this.add.container(W / 2 - w / 2 - 200, 130);
    const p = new Panel(this, 0, 0, w, 96, { screws: false, k: 8 });
    c.add(p);
    const g = this.add.graphics();
    g.fillStyle(color, 1);
    g.fillRect(6, 6, 6, 84);
    drawIcon(g, icon, 46, 48, 30, color);
    c.add(g);
    c.add(this.add.text(84, 32, title, signStyle(30, color, 800)).setOrigin(0, 0.5).setLetterSpacing(2));
    c.add(this.add.text(84, 68, sub, monoStyle(16, C.ink)).setOrigin(0, 0.5).setWordWrapWidth(w - 110));
    this.banner = c;
    c.setAlpha(0);
    c.y = 100;
    this.tweens.add({ targets: c, y: 130, alpha: 1, duration: 380, ease: 'Back.easeOut' });
    this.tweens.add({
      targets: c, alpha: 0, y: 110, delay: 4200, duration: 320, ease: 'Cubic.easeIn',
      onComplete: () => {
        if (this.banner === c) this.banner = undefined;
        c.destroy();
      },
    });
  }

  private clearOverlay(): void {
    this.overlay?.destroy();
    this.overlay = undefined;
  }

  private overlayShell(w: number, h: number, title: string, lamp: number): Panel {
    this.clearOverlay();
    const c = this.add.container(0, 0);
    const veil = this.add.graphics();
    veil.fillStyle(0x000000, 0.62);
    veil.fillRect(0, 0, W, H);
    veil.setInteractive(new Phaser.Geom.Rectangle(0, 0, W, H), Phaser.Geom.Rectangle.Contains);
    c.add(veil);
    const p = new Panel(this, W / 2 - w / 2, H / 2 - h / 2, w, h, { title, lamp });
    c.add(p);
    p.slideIn('bottom', 0, 90);
    this.overlay = c;
    c.setDepth(500);
    return p;
  }

  private statBlock(p: Panel, x: number, y: number, label: string, value: string, color = C.ink): void {
    p.content.add(this.add.text(x, y, label.toUpperCase(), signStyle(18, C.dim, 600)).setLetterSpacing(2));
    const f = new SplitFlap(this, x, y + 28, Math.max(4, value.length), 30, color);
    p.content.add(f);
    f.setValue(' '.repeat(value.length), false);
    this.time.delayedCall(300, () => f.setValue(value));
  }

  private showReport(res: WaveResult): void {
    const pw = 1680;
    const p = this.overlayShell(pw, 940, `Analyst report: wave ${res.wave + 1}, ${this.level.waves[res.wave].name}`, this.ok);
    const warnLost = res.lostPct > this.level.lose.maxLostPct * 0.66;
    const blocks: [string, string, number][] = [
      ['Served', fmtInt(res.served), C.ink],
      ['Lost', fmtInt(res.lost), warnLost ? this.warn : C.ink],
      ['Lost share', `${(res.lostPct * 100).toFixed(1)}%`, warnLost ? this.warn : this.ok],
      ['Mean trip', fmtDur(res.meanTrip), C.ink],
      ['Closures', `${res.closures}`, res.closures ? this.warn : this.ok],
      ['Income', `+$${fmtInt(res.income)}`, this.ok],
    ];
    blocks.forEach(([l, v, c], i) => this.statBlock(p, 48 + i * 270, 64, l, v, c));
    const a = analyzeWave(this.sim);
    const b = p.content;
    const cw = (pw - 96 - 60) / 3;
    const cy = 186;
    const chh = 470;
    const card = (i: number, title: string, formula: string) => {
      const x = 48 + i * (cw + 30);
      const g = this.add.graphics();
      g.fillStyle(0x000000, 1);
      g.fillRect(x - 2, cy - 2, cw + 4, chh + 4);
      g.fillStyle(C.inset, 1);
      g.fillRect(x, cy, cw, chh);
      g.fillStyle(this.ok, 1);
      g.fillRect(x, cy, 4, chh);
      b.add(g);
      b.add(this.add.text(x + 24, cy + 18, title.toUpperCase(), signStyle(22, C.ink, 800)).setLetterSpacing(2));
      b.add(this.add.text(x + 24, cy + 50, formula, monoStyle(15, this.ok, true)));
      return x + 24;
    };
    const row = (x: number, y: number, k: string, v: string, tag?: 'theory' | 'sim', color: number = C.ink) => {
      b.add(this.add.text(x, y, k, monoStyle(15, C.dim)));
      b.add(this.add.text(x + cw - 48, y, v, monoStyle(16, color, true)).setOrigin(1, 0));
      if (tag) b.add(this.add.text(x + cw - 190, y + 1, tag === 'theory' ? 'THEORY' : 'SIMULATION', signStyle(13, tag === 'theory' ? this.ok : this.warn, 700)).setOrigin(1, 0).setLetterSpacing(1.5));
    };
    const note = (x: number, y: number, t: string) => b.add(this.add.text(x, y, t, monoStyle(13, C.dim)).setWordWrapWidth(cw - 48).setLineSpacing(3));
    const secs = (v: number) => (isFinite(v) ? (v < 90 ? `${v.toFixed(0)} s` : fmtDur(v)) : 'unbounded');
    // 1. turnstiles against Erlang C
    let x = card(0, 'Turnstiles', 'M/M/c, Erlang C: Wq = C(c, a) / (c mu - lambda)');
    if (a.turnstile) {
      const t = a.turnstile;
      b.add(this.add.text(x, cy + 86, t.station, signStyle(20, C.ink, 700)).setWordWrapWidth(cw - 48));
      row(x, cy + 124, 'arrivals lambda', `${t.lambda.toFixed(2)} /s`, 'sim');
      row(x, cy + 150, 'gates c x rate mu', `${t.c} x ${t.mu.toFixed(2)} /s`);
      row(x, cy + 186, 'utilization rho', t.rhoTheory.toFixed(2), 'theory');
      row(x, cy + 212, 'utilization rho', t.rhoMeasured.toFixed(2), 'sim');
      row(x, cy + 248, 'mean gate wait Wq', secs(t.wqTheory), 'theory', this.ok);
      row(x, cy + 274, 'mean gate wait Wq', secs(t.wqMeasured), 'sim', this.warn);
      const ratio = t.wqTheory > 0 && isFinite(t.wqTheory) ? t.wqMeasured / t.wqTheory : Infinity;
      note(x, cy + 316, !isFinite(t.wqTheory)
        ? 'rho is 1 or more, so Erlang C has no steady state: the queue grows for as long as the overload lasts. Add gates until c mu is above lambda.'
        : ratio > 1.5
          ? `Measured wait is ${ratio.toFixed(1)} times the formula. Erlang C assumes one steady rate; this wave's rush packed arrivals into peaks, and wait grows much faster than linearly as rho nears 1.`
          : 'Theory and simulation agree closely: arrivals were near steady, so the M/M/c formula describes these gates well.');
    } else note(x, cy + 90, 'No station had enough gate traffic this wave to compare.');
    // 2. line capacity
    x = card(1, 'Line capacity', 'riders/hour = 3600 / H x b');
    const hdr = ['LINE', 'H', 'CAP/H', 'USED/H', 'FULLEST'];
    const colX = [0, 70, 160, 270, 380].map((v) => x + v * ((cw - 48) / 460));
    hdr.forEach((h, i) => b.add(this.add.text(colX[i], cy + 90, h, signStyle(14, C.dim, 700)).setLetterSpacing(1.5)));
    a.lines.slice(0, 6).forEach((l, i) => {
      const y = cy + 118 + i * 30;
      const full = l.peakShare >= 0.95;
      const vals = [l.label, fmtDur(l.headway), fmtInt(Math.round(l.capPerHour)), fmtInt(Math.round(l.boardPerHour)), `${Math.round(l.peakShare * 100)}%`];
      vals.forEach((v, k) => b.add(this.add.text(colX[k], y, v, monoStyle(16, k === 4 && full ? this.warn : k === 2 ? this.ok : C.ink, true))));
    });
    note(x, cy + 128 + Math.min(6, a.lines.length) * 30, 'CAP/H is theory: trains per hour times riders per train b. USED/H (boardings per hour) and FULLEST (the most crowded train against b) are simulation only. A line can have spare hourly capacity and still leave riders behind if one stretch is full.');
    // 3. headway variability
    x = card(2, 'Waiting for a train', 'random arrival waits E[H^2] / (2 E[H])');
    if (a.headway) {
      const h = a.headway;
      b.add(this.add.text(x, cy + 86, `${h.station}, line ${h.line}`, signStyle(20, C.ink, 700)).setWordWrapWidth(cw - 48));
      row(x, cy + 124, 'mean gap E[H]', fmtDur(h.meanH), 'sim');
      row(x, cy + 150, 'gap spread (cv)', h.cv.toFixed(2), 'sim');
      row(x, cy + 186, 'if evenly spaced, E[H]/2', fmtDur(h.evenWait), 'theory');
      row(x, cy + 212, 'with these gaps', fmtDur(h.wait), 'theory', this.ok);
      row(x, cy + 238, 'measured platform wait', fmtDur(h.measured), 'sim', this.warn);
      b.add(this.add.text(x, cy + 280, 'SHARE OF WAIT FROM BUNCHING', signStyle(14, C.dim, 700)).setLetterSpacing(1.5));
      const bg = this.add.graphics();
      const bw = cw - 48;
      bg.fillStyle(0x000000, 1);
      bg.fillRect(x, cy + 304, bw, 18);
      bg.fillStyle(this.warn, 1);
      bg.fillRect(x + 1, cy + 305, Math.max(2, (bw - 2) * Math.min(1, h.bunchShare)), 16);
      b.add(bg);
      b.add(this.add.text(x + bw, cy + 280, `${Math.round(h.bunchShare * 100)}%`, monoStyle(16, this.warn, true)).setOrigin(1, 0));
      note(x, cy + 336, `Var(H) / (2 E[H]) is the extra wait caused only by uneven gaps. The measured wait differs from the formula because riders do not arrive purely at random and some are left behind by full trains.`);
    } else note(x, cy + 90, 'Too few departures this wave to measure the spacing.');
    // takeaway and the hindsight replay
    const ty = cy + chh + 26;
    b.add(this.add.text(48, ty, 'TAKEAWAY', signStyle(20, this.ok, 800)).setLetterSpacing(3));
    b.add(this.add.text(200, ty + 2, a.takeaway, monoStyle(16, C.ink)).setWordWrapWidth(1060).setLineSpacing(5));
    b.add(this.add.text(48, ty + 92, 'HINDSIGHT', signStyle(20, this.ok, 800)).setLetterSpacing(3));
    const hind = this.add.text(200, ty + 94, 'Replaying this wave with each affordable purchase...', monoStyle(16, C.dim)).setWordWrapWidth(1060).setLineSpacing(5);
    b.add(hind);
    if (this.preWave) {
      const gen = counterfactuals(this.level, this.preWave, this.seed(), this.sim);
      const step = () => {
        if (!hind.active) return;
        const r = gen.next();
        if (!r.done) {
          this.time.delayedCall(10, step);
          return;
        }
        const best = r.value;
        hind.setColor('#' + C.ink.toString(16).padStart(6, '0'));
        hind.setText(best
          ? `The best single extra purchase was ${best.name} ($${best.cost}): replaying this exact wave with it saves ${fmtInt(best.saved)} riders (simulation, same random seed, no dispatcher moves).`
          : 'No single extra purchase you could afford would have saved riders on this wave.');
      };
      this.time.delayedCall(600, step);
    } else hind.setText('');
    const last = this.state.wave >= this.level.waves.length - 1;
    const btn = new PushButton(this, p.w - 340, p.h - 112, 300, 80, {
      label: last ? 'Finish level' : 'Next wave', icon: last ? 'check' : 'play', hotkey: 'ENTER', size: 28,
      onClick: () => this.afterReport(),
    });
    b.add(btn);
  }

  private afterReport(): void {
    if (this.phase !== 'report') return;
    this.clearOverlay();
    if (this.state.wave >= this.level.waves.length - 1) {
      this.finishLevel(true);
      return;
    }
    this.state.wave++;
    this.enterBuild();
  }

  private showEnd(won: boolean, last?: WaveResult): void {
    const p = this.overlayShell(900, 500, won ? 'Level cleared' : 'Control lost', won ? this.ok : this.warn);
    const big = this.add.text(48, 96, won ? 'SERVICE HELD' : 'SYSTEM OVERWHELMED', signStyle(64, won ? this.ok : this.warn, 800)).setLetterSpacing(4);
    p.content.add(big);
    let why = '';
    if (!won && last) {
      if (this.state.closures > this.level.lose.maxClosures) why = `${this.state.closures} station closures. The limit is ${this.level.lose.maxClosures}.`;
      else why = `${(last.lostPct * 100).toFixed(1)}% of riders gave up in wave ${last.wave + 1}. The limit is ${Math.round(this.level.lose.maxLostPct * 100)}%.`;
    }
    if (won) {
      const stars = starsFor(this.level, this.state);
      why = `${fmtInt(this.state.served)} riders served, ${fmtInt(this.state.lost)} lost, ${this.state.closures} closures.`;
      const g = this.add.graphics();
      for (let i = 0; i < 3; i++) {
        const x = 70 + i * 60;
        g.fillStyle(0x000000, 1);
        g.fillCircle(x, 230, 22);
        g.fillStyle(0x2a3139, 1);
        g.fillCircle(x, 230, 19);
        g.fillStyle(i < stars ? this.ok : 0x0b0e11, 1);
        g.fillCircle(x, 230, 13);
      }
      p.content.add(g);
    }
    p.content.add(this.add.text(48, won ? 280 : 200, why, monoStyle(19, C.ink)).setWordWrapWidth(800).setLineSpacing(6));
    const next = LEVELS.find((l) => l.num === this.level.num + 1);
    const actions: [string, IconName, () => void][] = won
      ? [['Level select', 'back', () => this.goto('levels')], ...(next ? [['Next level', 'play', () => this.scene.restart({ levelId: next.id })] as [string, IconName, () => void]] : [])]
      : [['Level select', 'back', () => this.goto('levels')], ['Retry level', 'play', () => this.scene.restart({ levelId: this.level.id })]];
    actions.forEach(([label, icon, fn], i) => {
      p.content.add(new PushButton(this, p.w - 40 - (actions.length - i) * 290, p.h - 110, 270, 76, { label, icon, size: 26, onClick: fn }));
    });
    if (won) this.burstConfetti();
  }

  private burstConfetti(): void {
    for (const s of this.board.stations) {
      const e = this.add.particles(s.x, s.y, 'spark', {
        lifespan: 1200, speed: { min: 60, max: 220 }, scale: { start: 1.2, end: 0 }, tint: [this.ok, C.ink],
        blendMode: Phaser.BlendModes.ADD, emitting: false,
      });
      e.explode(60);
    }
  }

  private togglePause(): void {
    if (this.phase === 'end' || this.phase === 'report') return;
    if (this.overlay) {
      this.clearOverlay();
      this.paused = false;
      this.setSpeed(this.speed);
      return;
    }
    this.paused = true;
    [0, 1, 2, 4].forEach((v, i) => this.speedBtns[i]?.setActive(v === 0));
    const p = this.overlayShell(560, 470, 'Paused', this.warn);
    const items: [string, IconName, () => void][] = [
      ['Resume', 'play', () => this.togglePause()],
      ['Settings', 'gear', () => {
        this.scene.launch('settings', { from: 'game' });
        this.scene.pause();
      }],
      ['Restart level', 'shortturn', () => this.scene.restart({ levelId: this.level.id })],
      ['Quit to title', 'back', () => this.goto('title')],
    ];
    items.forEach(([label, icon, fn], i) => p.content.add(new PushButton(this, 50, 80 + i * 92, p.w - 100, 74, { label, icon, size: 28, onClick: fn })));
  }

  private goto(scene: string): void {
    this.cameras.main.fadeOut(250, 4, 6, 9);
    this.cameras.main.once('camerafadeoutcomplete', () => this.scene.start(scene));
  }

  // ---------- keys ----------

  private bindKeys(): void {
    const kb = this.input.keyboard!;
    kb.on('keydown-SPACE', () => this.setSpeed(0));
    kb.on('keydown-ONE', () => this.setSpeed(1));
    kb.on('keydown-TWO', () => this.setSpeed(2));
    kb.on('keydown-THREE', () => this.setSpeed(4));
    kb.on('keydown-H', () => this.dispatch('hold'));
    kb.on('keydown-T', () => this.dispatch('shortTurn'));
    kb.on('keydown-K', () => this.dispatch('skip'));
    kb.on('keydown-ESC', () => (this.selection && !this.overlay ? this.select(null) : this.togglePause()));
    kb.on('keydown-ENTER', () => {
      if (this.phase === 'build' && !this.overlay) this.startWave();
      else if (this.phase === 'report') this.afterReport();
    });
    kb.on('keydown-TAB', (e: KeyboardEvent) => {
      e.preventDefault();
      const live = this.sim.trains.filter((t) => t.state !== TS.LAYOVER);
      if (!live.length) return;
      const cur = this.selection?.kind === 'train' ? live.findIndex((t) => t.id === (this.selection as { id: number }).id) : -1;
      this.selection = null;
      this.select({ kind: 'train', id: live[(cur + 1) % live.length].id });
    });
  }
}
