import Phaser from 'phaser';
import { Sim } from '../../sim';
import { synth } from '../audio/synth';
import { drawBackdrop, addScanlines } from '../fx/backdrop';
import { BoardView } from '../render/board';
import { drawLineMarker } from '../render/marker';
import { isProfessor, lockProfessor, tryUnlock } from '../professor';
import { PushButton } from '../ui/button';
import { addSurface, drawPlate, drawScrew } from '../ui/panel';
import { SplitFlap } from '../ui/splitflap';
import { C, H, LINE_COLORS, W, monoStyle, signStyle } from '../theme';
import { demoScenario } from './demoNet';

export class TitleScene extends Phaser.Scene {
  private sim!: Sim;
  private board!: BoardView;
  private clock!: SplitFlap;
  private simT = 0;
  private boardLayer!: Phaser.GameObjects.Container;

  constructor() {
    super('title');
  }

  create(): void {
    drawBackdrop(this);
    (window as unknown as { __title: TitleScene }).__title = this;
    this.boardLayer = this.add.container(0, 0);
    this.sim = new Sim(demoScenario(Math.floor(Math.random() * 1e6)));
    this.sim.runUntil(this.sim.sc.warmup);
    this.simT = this.sim.now;
    this.board = new BoardView(this, this.sim, { scale: 0.75, labels: false, trays: false, quiet: true });
    this.boardLayer.add(this.board.root);
    this.board.root.setAlpha(0.55);
    // dim veil behind the logo so it reads as mounted on the board
    const veil = this.add.graphics();
    veil.fillStyle(C.void, 0.55);
    veil.fillRect(0, 0, W, H);

    this.buildLogo(W / 2, 320);
    this.buildMenu(W / 2, 600);
    this.buildFooter();
    addScanlines(this);
    this.cameras.main.fadeIn(500, 4, 6, 9);
    this.input.keyboard?.on('keydown-ENTER', () => {
      if (!this.typing) this.go('levels');
    });
    this.input.once('pointerdown', () => synth.start());
  }

  private buildLogo(cx: number, cy: number): void {
    const w = 1000;
    const h = 260;
    const c = this.add.container(cx - w / 2, cy - h / 2);
    const g = this.add.graphics();
    drawPlate(g, 0, 0, w, h, { k: 18, border: C.faint });
    c.add(g);
    addSurface(this, c, 3, 3, w - 6, h - 6, 1);
    const d = this.add.graphics();
    [[24, 24], [w - 24, 24], [24, h - 24], [w - 24, h - 24]].forEach(([x, y], i) => drawScrew(d, x, y, 6, i * 0.9 + 0.3));
    // route strip across the bottom of the sign, in line colors
    const strip = [LINE_COLORS.L, LINE_COLORS['7'], LINE_COLORS.A, LINE_COLORS.G, LINE_COLORS.N, LINE_COLORS['4']];
    const sw = (w - 120) / strip.length;
    strip.forEach((col, i) => {
      d.fillStyle(col, 1);
      d.fillRect(60 + i * sw, h - 78, sw - 4, 10);
    });
    c.add(d);
    const word = this.add.text(w / 2 + 50, 104, 'HEADWAY', signStyle(140, C.ink, 800)).setOrigin(0.5).setLetterSpacing(20);
    c.add(word);
    // marker cluster left of the wordmark
    const m = this.add.graphics();
    drawLineMarker(m, 'diamond', 116, 104, 30, LINE_COLORS.L);
    c.add(m);
    const mk = this.add.text(116, 105, 'H', signStyle(40, 0x05070a, 800)).setOrigin(0.5);
    c.add(mk);
    const sub = this.add.text(w / 2, h - 40, 'SUBWAY CONTROL CENTER   /   QUEUEING DIVISION', signStyle(24, C.dim, 600)).setOrigin(0.5).setLetterSpacing(6);
    c.add(sub);
    // power-on: the sign flickers to life
    c.setAlpha(0);
    this.tweens.add({ targets: c, alpha: { from: 0, to: 1 }, duration: 90, yoyo: true, repeat: 2, onComplete: () => c.setAlpha(1) });
    this.tweens.add({ targets: c, y: c.y, duration: 600, ease: 'Back.easeOut', delay: 0, onStart: () => (c.y += 20) });
    // live clock flaps in the corner of the sign
    this.clock = new SplitFlap(this, cx + w / 2 - 180, cy - h / 2 - 62, 5, 30, C.ok);
    const lab = this.add.text(cx + w / 2 - 186, cy - h / 2 - 46, 'BOARD TIME', monoStyle(14, C.dim)).setOrigin(1, 0.5);
    void lab;
  }

  private buildMenu(cx: number, y: number): void {
    const bw = 380;
    const bh = 72;
    const items: [string, string, () => void, string][] = [
      ['Play', 'ENTER', () => this.go('levels'), 'play'],
      ['Settings', 'S', () => this.go('settings'), 'gear'],
      ['How it works', 'I', () => this.showInfo(), 'chart'],
      [isProfessor() ? 'Professor: on' : 'Professor mode', 'P', () => this.showProfessor(), 'lock'],
    ];
    items.forEach(([label, key, fn, icon], i) => {
      const b = new PushButton(this, cx - bw / 2, y + i * (bh + 18), bw, bh, {
        label, hotkey: key, onClick: fn, size: 30, icon: icon as never, accent: i === 0 ? C.ok : C.dim,
      });
      if (i === 3) this.profBtn = b;
      b.setAlpha(0);
      this.tweens.add({ targets: b, alpha: 1, x: { from: b.x - 40, to: b.x }, duration: 420, delay: 350 + i * 90, ease: 'Back.easeOut' });
    });
    this.input.keyboard?.on('keydown-S', () => !this.typing && this.go('settings'));
    this.input.keyboard?.on('keydown-I', () => !this.typing && this.showInfo());
    this.input.keyboard?.on('keydown-P', () => !this.typing && this.showProfessor());
  }

  private infoPanel?: Phaser.GameObjects.Container;
  private profPanel?: Phaser.GameObjects.Container;
  private profBtn?: PushButton;
  private typing = false;

  /** Instructor code entry: unlocks every level and the worked solutions. */
  showProfessor(): void {
    synth.start();
    this.infoPanel?.destroy();
    this.infoPanel = undefined;
    if (this.profPanel) {
      this.profPanel.destroy();
      this.profPanel = undefined;
      this.typing = false;
      return;
    }
    const w = 680;
    const h = 340;
    const c = this.add.container(W / 2 + 230, 600);
    this.profPanel = c;
    const g = this.add.graphics();
    drawPlate(g, 0, 0, w, h, { k: 12, border: C.faint });
    c.add(g);
    addSurface(this, c, 3, 3, w - 6, h - 6, 0.8);
    c.add(this.add.text(36, 30, 'PROFESSOR MODE', signStyle(30, C.ink, 800)).setLetterSpacing(3));
    const note = this.add.text(36, 84, '', monoStyle(17, C.dim)).setWordWrapWidth(w - 72).setLineSpacing(6);
    c.add(note);
    const box = this.add.graphics();
    c.add(box);
    const bx = 36;
    const by = 190;
    const field = this.add.text(bx + 20, by + 34, '', monoStyle(24, C.ok, true)).setOrigin(0, 0.5).setLetterSpacing(4);
    c.add(field);
    let typed = '';
    const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
    const lockBtn = new PushButton(this, 376, by + 4, 150, 60, {
      label: 'Lock', icon: 'lock', size: 22,
      onClick: () => {
        lockProfessor();
        draw();
      },
    });
    const playBtn = new PushButton(this, 536, by + 4, 120, 60, { label: 'Play', icon: 'play', size: 22, onClick: () => this.go('levels') });
    c.add([lockBtn, playBtn]);
    const hint = this.add.text(bx, by + 84, 'Type the code, then press Enter.', monoStyle(14, C.dim));
    c.add(hint);
    const draw = () => {
      const on = isProfessor();
      box.clear();
      box.fillStyle(0x000000, 1);
      box.fillRect(bx - 2, by - 2, 324, 72);
      box.fillStyle(C.inset, 1);
      box.fillRect(bx, by, 320, 68);
      box.lineStyle(2, this.typing ? C.ok : C.faint, 1);
      box.strokeRect(bx, by, 320, 68);
      field.setText(on ? 'UNLOCKED' : this.typing ? '*'.repeat(typed.length) + '_' : 'CLICK TO TYPE');
      field.setColor(hex(on || this.typing ? C.ok : C.dim)).setFontSize(on || this.typing ? 24 : 16);
      if (!note.getData('err')) {
        note.setText(on
          ? 'Every level is open, each level card has a Solution button, and the build phase shows the suggested purchases.'
          : 'For instructors. Enter the code to open every level and see the worked solutions.');
      }
      lockBtn.setVisible(on);
      hint.setVisible(!on);
      playBtn.setVisible(on);
      this.profBtn?.setLabel(on ? 'Professor: on' : 'Professor mode');
    };
    const zone = this.add.zone(bx, by, 320, 68).setOrigin(0).setInteractive({ useHandCursor: true });
    c.add(zone);
    const startTyping = () => {
      if (isProfessor()) return;
      this.typing = true;
      typed = '';
      note.setData('err', false);
      synth.click();
      draw();
    };
    zone.on('pointerdown', startTyping);
    const onKey = (e: KeyboardEvent) => {
      if (!this.typing || !c.active) return;
      if (e.key === 'Enter') {
        void tryUnlock(typed).then((ok) => {
          typed = '';
          setTimeout(() => {
            this.typing = false;
            if (!ok) {
              note.setData('err', true);
              note.setText('That code is not right. Click the box to try again.');
              this.tweens.add({ targets: field, x: { from: field.x - 8, to: field.x }, duration: 60, yoyo: true, repeat: 3 });
            } else synth.click();
            draw();
          }, 0);
        });
      } else if (e.key === 'Escape') {
        typed = '';
        setTimeout(() => {
          this.typing = false;
          draw();
        }, 0);
      } else if (e.key === 'Backspace') typed = typed.slice(0, -1);
      else if (e.key.length === 1 && typed.length < 16) typed += e.key;
      draw();
    };
    this.input.keyboard?.on('keydown', onKey);
    c.once('destroy', () => this.input.keyboard?.off('keydown', onKey));
    draw();
    if (!isProfessor()) setTimeout(() => c.active && startTyping(), 0);
    c.setAlpha(0);
    this.tweens.add({ targets: c, alpha: 1, y: { from: c.y + 60, to: c.y }, duration: 380, ease: 'Back.easeOut' });
  }

  private showInfo(): void {
    synth.start();
    this.profPanel?.destroy();
    this.profPanel = undefined;
    this.typing = false;
    if (this.infoPanel) {
      this.infoPanel.destroy();
      this.infoPanel = undefined;
      return;
    }
    const w = 760;
    const h = 420;
    const c = this.add.container(W - w - 60, H - h - 90);
    const g = this.add.graphics();
    drawPlate(g, 0, 0, w, h, { k: 12, border: C.faint });
    c.add(g);
    addSurface(this, c, 3, 3, w - 6, h - 6, 0.8);
    const lines = [
      'Riders are customers. Overcrowding is the enemy.',
      '',
      'Turnstiles are c parallel servers (an M/M/c queue).',
      'Stairs are a second stage. Platforms hold K riders.',
      'Trains are batch servers that carry b riders',
      'and arrive every H minutes. Delays make them bunch.',
      '',
      'Every upgrade changes one of those numbers.',
      'After each wave the analyst compares what happened',
      'with what queueing theory predicts.',
    ];
    c.add(this.add.text(36, 30, 'HOW IT WORKS', signStyle(30, C.ink, 800)).setLetterSpacing(3));
    c.add(this.add.text(36, 86, lines.join('\n'), monoStyle(19, C.ink)).setLineSpacing(8));
    this.infoPanel = c;
    c.setAlpha(0);
    this.tweens.add({ targets: c, alpha: 1, y: { from: c.y + 60, to: c.y }, duration: 380, ease: 'Back.easeOut' });
  }

  private buildFooter(): void {
    this.add.text(40, H - 40, 'Station data: MTA open data via data.ny.gov. Not affiliated with the MTA.', monoStyle(14, C.faint)).setOrigin(0, 0.5);
    this.add.text(W - 40, H - 40, 'v0.1', monoStyle(14, C.faint)).setOrigin(1, 0.5);
  }

  private go(scene: string): void {
    synth.start();
    this.cameras.main.fadeOut(260, 4, 6, 9);
    this.cameras.main.once('camerafadeoutcomplete', () => this.scene.start(scene, { from: 'title' }));
  }

  update(_t: number, dtMs: number): void {
    const dt = Math.min(0.05, dtMs / 1000);
    this.simT += dt * 8;
    if (this.simT >= this.sim.end - 10) {
      this.sim = new Sim(demoScenario(Math.floor(Math.random() * 1e6)));
      this.sim.runUntil(this.sim.sc.warmup);
      this.simT = this.sim.now;
      this.board.destroy();
      this.board = new BoardView(this, this.sim, { scale: 0.75, labels: false, trays: false, quiet: true });
      this.boardLayer.add(this.board.root);
      this.board.root.setAlpha(0.55);
    }
    this.sim.runUntil(this.simT);
    this.board.update(dt);
    const d = new Date();
    this.clock.setValue(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
  }
}
