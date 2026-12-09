// Style prototype: one station at three stress levels, a moving train, a panel and buttons.
// Open with ?lab. Used for the art direction review.

import Phaser from 'phaser';
import { Sim, simpleLine, type Scenario, type StationDef } from '../../sim';
import { synth } from '../audio/synth';
import { addScanlines, drawBackdrop } from '../fx/backdrop';
import { BoardView } from '../render/board';
import { PushButton } from '../ui/button';
import { drawIcon, type IconName } from '../ui/icons';
import { Panel } from '../ui/panel';
import { SplitFlap } from '../ui/splitflap';
import { C, LINE_COLORS, monoStyle, signStyle } from '../theme';

function st(id: string, name: string, x: number, y: number, over: Partial<StationDef> = {}): StationDef {
  return { id, name, x, y, label: 'n', turnstiles: 6, turnstileRate: 0.4, stairs: 3, stairsRate: 1, platformK: 400, closeBacklog: 260, rate: 0.6, attract: 1, ...over };
}

function scenario(): Scenario {
  return {
    seed: 3,
    stations: [
      st('s1', 'Calm', 300, 310), st('s2', 'Warning', 300, 520), st('s3', 'Critical', 300, 730),
      st('m1', 'Bedford Av', 560, 960, { rate: 1.4, label: 's' }), st('m2', 'Lorimer St', 1040, 960, { rate: 0.8, label: 's' }),
    ],
    lines: [
      simpleLine({ id: 'S', color: LINE_COLORS.S, shape: 'pill', stations: ['s1', 's2', 's3'], fleet: 0 }),
      simpleLine({ id: 'L', color: LINE_COLORS.L, shape: 'diamond', stations: ['m1', 'm2'], fleet: 2, cars: 8, headway: 90, dwellBase: 18 }),
    ],
    segments: [{ a: 'm1', b: 'm2', length: 900 }],
    sMin: 30,
    riders: { patienceMedian: 900, patienceSigma: 0.4, balkQ0: 80, balkQ1: 200 },
    closeCooldown: 300,
    profile: [],
    events: [],
    duration: 99999,
    warmup: 0,
  };
}

export class LabScene extends Phaser.Scene {
  private sim!: Sim;
  private board!: BoardView;
  private flap!: SplitFlap;
  private budget = 1250;

  constructor() {
    super('lab');
  }

  create(): void {
    drawBackdrop(this);
    this.sim = new Sim(scenario());
    this.board = new BoardView(this, this.sim, { scale: 1.2 });
    const t = this.add.text(60, 60, 'STYLE PROTOTYPE', signStyle(40, C.ink, 800)).setLetterSpacing(4);
    void t;
    this.add.text(60, 108, 'one station at three stress levels, a moving train, a panel, three buttons', monoStyle(16, C.dim));

    const p = new Panel(this, 1180, 60, 680, 560, { title: 'Times Sq-42 St', lamp: C.warn });
    p.slideIn('right', 200);
    const rows: [IconName, string, string][] = [
      ['rider', 'Arrival rate', '3,780 /h'],
      ['platform', 'Platform load', '312 / 420'],
      ['clock', 'Mean wait', '2:41'],
      ['lost', 'Riders lost', '127'],
      ['turnstile', 'Turnstile queue', '44'],
      ['stairs', 'Stairs queue', '18'],
    ];
    const ig = this.add.graphics();
    p.content.add(ig);
    rows.forEach(([icon, k, v], i) => {
      const y = 92 + i * 52;
      drawIcon(ig, icon, 54, y, 26, C.dim);
      p.content.add(this.add.text(84, y, k.toUpperCase(), signStyle(22, C.dim, 600)).setOrigin(0, 0.5).setLetterSpacing(1));
      p.content.add(this.add.text(640, y, v, monoStyle(24, i === 1 ? C.warn : C.ink, true)).setOrigin(1, 0.5));
      ig.lineStyle(1, C.faint, 0.6);
      ig.lineBetween(40, y + 26, 640, y + 26);
    });
    p.content.add(this.add.text(40, 420, 'BUDGET', signStyle(20, C.dim, 600)).setLetterSpacing(2));
    this.flap = new SplitFlap(this, 0, 0, 6, 34, C.ok);
    p.content.add(this.flap);
    this.flap.setPosition(40, 452);
    this.flap.setValue('$1,250', false);

    const bx = 1180;
    const by = 680;
    new PushButton(this, bx, by, 320, 76, { label: 'Start wave', icon: 'play', hotkey: 'SPACE', size: 28, onClick: () => this.bump(-90) });
    new PushButton(this, bx + 340, by, 160, 76, { label: 'Hold', icon: 'hold', hotkey: 'H', accent: C.warn, size: 26, onClick: () => this.bump(-10) });
    new PushButton(this, bx + 520, by, 160, 76, { label: 'Skip', icon: 'skip', hotkey: 'K', size: 26, onClick: () => this.bump(-15) }).setEnabled(false);
    const speeds = [['pause', 'SPC'], ['play', '1'], ['ff2', '2'], ['ff4', '3']] as const;
    speeds.forEach(([icon, key], i) => {
      new PushButton(this, bx + i * 92, by + 110, 80, 64, { icon, hotkey: key, onClick: () => undefined }).setActive(i === 1);
    });
    addScanlines(this);
    this.input.once('pointerdown', () => synth.start());
  }

  private bump(d: number): void {
    this.budget += d;
    this.flap.setValue('$' + this.budget.toLocaleString('en-US'));
  }

  update(_t: number, dtMs: number): void {
    const dt = Math.min(0.05, dtMs / 1000);
    this.sim.runUntil(this.sim.now + dt * 6);
    // pin the three demo stations at fixed stress
    const pin = (i: number, plat: number, tq: number) => {
      const s = this.sim.stations[i];
      s.platN = plat;
      s.tqN = tq;
    };
    pin(0, 60, 2);
    pin(1, 250, 60);
    pin(2, 405, 210);
    this.board.update(dt);
  }
}
