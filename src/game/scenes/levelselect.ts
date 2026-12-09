import Phaser from 'phaser';
import { LEVELS } from '../../core/data';
import { synth } from '../audio/synth';
import { addScanlines, drawBackdrop } from '../fx/backdrop';
import { drawLineMarker } from '../render/marker';
import { loadProgress } from '../save';
import { PushButton } from '../ui/button';
import { drawIcon } from '../ui/icons';
import { addSurface, drawPlate, drawScrew } from '../ui/panel';
import { C, H, LINE_COLORS, W, monoStyle, signStyle } from '../theme';
import type { Shape } from '../../sim/types';

// The campaign: built levels read their title and marker from the level data;
// levels not built yet show as under construction.
const PLAN: { num: number; title: string; sub: string; line: string; shape: Shape }[] = [1, 2, 3, 4, 5, 6].map((num) => {
  const def = LEVELS.find((l) => l.num === num);
  if (def) {
    const mark = def.lines.find((l) => l.id === ({ 4: 'S', 5: 'E' } as Record<number, string>)[num]) ?? def.lines[0];
    return { num, title: def.title, sub: def.subtitle, line: mark.label, shape: mark.shape };
  }
  return { num, title: 'The Whole System', sub: 'Every line at once', line: 'A', shape: 'triangle' as Shape };
});

export class LevelSelectScene extends Phaser.Scene {
  constructor() {
    super('levels');
  }

  create(): void {
    drawBackdrop(this);
    const prog = loadProgress();
    this.add.text(80, 70, 'SELECT A LINE', signStyle(54, C.ink, 800)).setLetterSpacing(5);
    this.add.text(80, 132, 'Each level is a real line or hub. Clear one to open the next.', monoStyle(18, C.dim));
    const cw = 560;
    const ch = 340;
    PLAN.forEach((lv, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const x = 80 + col * (cw + 40);
      const y = 200 + row * (ch + 40);
      const def = LEVELS.find((l) => l.num === lv.num);
      const open = !!def && lv.num <= prog.unlocked;
      const c = this.add.container(x, y);
      const g = this.add.graphics();
      drawPlate(g, 0, 0, cw, ch, { k: 14, border: C.faint });
      c.add(g);
      addSurface(this, c, 3, 3, cw - 6, ch - 6, 0.8);
      const d = this.add.graphics();
      [[18, 18], [cw - 18, 18], [18, ch - 18], [cw - 18, ch - 18]].forEach(([sx, sy], k) => drawScrew(d, sx, sy, 5, k + i));
      drawLineMarker(d, lv.shape, 80, 92, 30, open ? LINE_COLORS[lv.line] : 0x2a3139);
      d.fillStyle(open ? LINE_COLORS[lv.line] : 0x1d232a, 1);
      d.fillRect(40, ch - 18, cw - 80, 5);
      c.add(d);
      c.add(this.add.text(80, 94, lv.line, signStyle(40, 0x05070a, 800)).setOrigin(0.5));
      c.add(this.add.text(148, 64, `LEVEL ${lv.num}`, monoStyle(16, C.dim, true)).setLetterSpacing(2));
      c.add(this.add.text(148, 82, lv.title.toUpperCase(), signStyle(36, open ? C.ink : C.dim, 800)).setLetterSpacing(2));
      c.add(this.add.text(148, 128, lv.sub, monoStyle(16, C.dim)).setWordWrapWidth(cw - 170));
      if (def && open) c.add(this.add.text(40, 162, def.blurb, monoStyle(14, C.dim)).setWordWrapWidth(cw - 80).setLineSpacing(3));
      // star lamps
      const stars = prog.stars[def?.id ?? ''] ?? 0;
      const sg = this.add.graphics();
      for (let k = 0; k < 3; k++) {
        const sx = cw - 140 + k * 36;
        sg.fillStyle(0x000000, 1);
        sg.fillCircle(sx, 70, 13);
        sg.fillStyle(0x2a3139, 1);
        sg.fillCircle(sx, 70, 11);
        sg.fillStyle(k < stars ? C.ok : 0x0b0e11, 1);
        sg.fillCircle(sx, 70, 7);
      }
      c.add(sg);
      if (!open) {
        const lg = this.add.graphics();
        drawIcon(lg, 'lock', cw - 70, ch - 62, 34, C.dim);
        c.add(lg);
        c.add(this.add.text(40, ch - 62, def ? 'CLEAR THE PREVIOUS LEVEL' : 'UNDER CONSTRUCTION', signStyle(20, C.dim, 700)).setOrigin(0, 0.5).setLetterSpacing(2));
      } else {
        const resume = prog.current && prog.current.levelId === def!.id && prog.current.wave > 0;
        const b = new PushButton(this, cw - 250, ch - 88, 210, 58, {
          label: resume ? `Resume w${prog.current!.wave + 1}` : 'Run line', icon: 'play', size: 24, hotkey: String(lv.num),
          onClick: () => this.start(def!.id, !!resume),
        });
        c.add(b);
        this.input.keyboard?.on(`keydown-${['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX'][i]}`, () => b.fire());
      }
      c.setAlpha(0);
      this.tweens.add({ targets: c, alpha: 1, y: { from: y + 40, to: y }, duration: 420, delay: 60 * i, ease: 'Back.easeOut' });
    });
    new PushButton(this, 80, H - 120, 240, 70, { label: 'Back', icon: 'back', hotkey: 'ESC', size: 26, onClick: () => this.back() });
    new PushButton(this, 340, H - 120, 260, 70, { label: 'Settings', icon: 'gear', size: 26, onClick: () => this.scene.start('settings', { from: 'levels' }) });
    this.input.keyboard?.on('keydown-ESC', () => this.back());
    addScanlines(this);
    this.cameras.main.fadeIn(300, 4, 6, 9);
    this.input.once('pointerdown', () => synth.start());
    void W;
  }

  private start(id: string, resume: boolean): void {
    this.cameras.main.fadeOut(250, 4, 6, 9);
    this.cameras.main.once('camerafadeoutcomplete', () => this.scene.start('game', { levelId: id, resume }));
  }

  private back(): void {
    this.scene.start('title');
  }
}
