import Phaser from 'phaser';
import { LEVELS } from '../../core/data';
import { synth } from '../audio/synth';
import { addScanlines, drawBackdrop } from '../fx/backdrop';
import { drawLineMarker } from '../render/marker';
import { isProfessor, solutionFor } from '../professor';
import { loadProgress } from '../save';
import { Panel } from '../ui/panel';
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
  return { num, title: 'Coming soon', sub: '', line: 'A', shape: 'triangle' as Shape };
});

export class LevelSelectScene extends Phaser.Scene {
  constructor() {
    super('levels');
  }

  create(): void {
    drawBackdrop(this);
    (window as unknown as { __ls: LevelSelectScene }).__ls = this;
    const prog = loadProgress();
    const prof = isProfessor();
    this.add.text(80, 70, 'SELECT A LINE', signStyle(54, C.ink, 800)).setLetterSpacing(5);
    this.add.text(80, 132, prof ? 'Professor mode: every level is open. Solution shows the purchases that clear each wave, and why.' : 'Each level is a real line or hub. Clear one to open the next.', monoStyle(18, prof ? C.ok : C.dim));
    const cw = 560;
    const ch = 340;
    PLAN.forEach((lv, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const x = 80 + col * (cw + 40);
      const y = 200 + row * (ch + 40);
      const def = LEVELS.find((l) => l.num === lv.num);
      const open = !!def && (prof || lv.num <= prog.unlocked);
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
        if (prof && solutionFor(def!.id)) {
          c.add(new PushButton(this, cw - 470, ch - 88, 200, 58, { label: 'Solution', icon: 'chart', size: 22, onClick: () => this.showSolution(def!.id) }));
        }
        this.input.keyboard?.on(`keydown-${['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX'][i]}`, () => {
          if (!this.overlay) b.fire();
        });
      }
      c.setAlpha(0);
      this.tweens.add({ targets: c, alpha: 1, y: { from: y + 40, to: y }, duration: 420, delay: 60 * i, ease: 'Back.easeOut' });
    });
    new PushButton(this, 80, H - 120, 240, 70, { label: 'Back', icon: 'back', hotkey: 'ESC', size: 26, onClick: () => this.back() });
    new PushButton(this, 340, H - 120, 260, 70, { label: 'Settings', icon: 'gear', size: 26, onClick: () => this.scene.start('settings', { from: 'levels' }) });
    this.input.keyboard?.on('keydown-ESC', () => {
      if (this.overlay) {
        this.overlay.destroy();
        this.overlay = undefined;
      } else this.back();
    });
    addScanlines(this);
    this.cameras.main.fadeIn(300, 4, 6, 9);
    this.input.once('pointerdown', () => synth.start());
    void W;
  }

  private overlay?: Phaser.GameObjects.Container;

  showSolution(id: string): void {
    const def = LEVELS.find((l) => l.id === id)!;
    const sol = solutionFor(id)!;
    this.overlay?.destroy();
    const o = this.add.container(0, 0).setDepth(50);
    this.overlay = o;
    const veil = this.add.graphics();
    veil.fillStyle(0x000000, 0.78);
    veil.fillRect(0, 0, W, H);
    o.add(veil);
    o.add(this.add.zone(0, 0, W, H).setOrigin(0).setInteractive());
    const pw = 1500;
    const ph = 920;
    const p = new Panel(this, W / 2 - pw / 2, H / 2 - ph / 2, pw, ph, { title: `Solution: level ${def.num}, ${def.title}`, lamp: C.ok });
    o.add(p);
    const b = p.content;
    b.add(this.add.text(50, 66, `Start with $${def.budget}. Buy these during each wave's build phase, in order. Each purchase was chosen by a search that tries every option in a trial run and keeps the one that saves the most riders per dollar. "Saves" is that purchase's effect in the replay.`, monoStyle(15, C.dim)).setWordWrapWidth(pw - 100).setLineSpacing(4));
    // one wave at a time: tabs across the top, purchases flowing in two columns
    const body = this.add.container(0, 0);
    b.add(body);
    const tabs: PushButton[] = [];
    const show = (i: number) => {
      tabs.forEach((t, k) => t.setActive(k === i));
      body.removeAll(true);
      const w = sol.waves[i];
      body.add(this.add.text(50, 222, `WAVE ${w.wave}  ${w.name.toUpperCase()}`, signStyle(30, C.ink, 800)).setLetterSpacing(2));
      const spent = w.buys.reduce((a2, u) => a2 + u.cost, 0);
      body.add(this.add.text(pw - 50, 230, `spend $${spent}  /  result: lost ${w.lostPct}%, ${w.closures} closures  /  $${w.budgetAfter} after the wave`, monoStyle(15, w.lostPct < 10 ? C.ok : C.warn, true)).setOrigin(1, 0));
      if (!w.buys.length) {
        body.add(this.add.text(50, 290, 'Buy nothing. The starting network handles this wave, and the budget carries over to harder waves.', monoStyle(17, C.dim)).setWordWrapWidth(pw - 100));
        return;
      }
      const colW = (pw - 140) / 2;
      let col = 0;
      let ty = 284;
      const maxY = ph - 120;
      for (const u of w.buys) {
        const head = this.add.text(0, 0, `$${u.cost}  ${u.name}`, monoStyle(17, C.ok, true));
        const why = this.add.text(0, 0, u.why, monoStyle(14, C.dim)).setWordWrapWidth(colW - 20).setLineSpacing(3);
        const hgt = 28 + why.height + 22;
        if (ty + hgt > maxY && col === 0) {
          col = 1;
          ty = 284;
        }
        const x = 50 + col * (colW + 40);
        head.setPosition(x, ty);
        why.setPosition(x + 20, ty + 28);
        body.add([head, why]);
        if (u.saved > 0) body.add(this.add.text(x + colW, ty + 2, `saves ${u.saved} riders`, monoStyle(14, C.dim, true)).setOrigin(1, 0));
        ty += hgt;
      }
    };
    sol.waves.forEach((w, i) => {
      const t = new PushButton(this, 50 + i * 250, 128, 230, 64, { label: `Wave ${w.wave}`, sub: w.name, size: 22, hotkey: String(i + 1), onClick: () => show(i) });
      tabs.push(t);
      b.add(t);
    });
    const keys = ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX'];
    sol.waves.forEach((_, i) => this.input.keyboard?.on(`keydown-${keys[i]}`, () => this.overlay && show(i)));
    show(0);
    b.add(this.add.text(50, ph - 70, 'Results are from the same random seed the game uses, so following the plan exactly reproduces them. Dispatcher actions are not needed.', monoStyle(13, C.dim)).setWordWrapWidth(pw - 420));
    const close = () => {
      o.destroy();
      this.overlay = undefined;
    };
    b.add(new PushButton(this, pw - 300, ph - 100, 250, 70, { label: 'Close', icon: 'back', hotkey: 'ESC', size: 26, onClick: close }));
    p.slideIn('bottom', 0, 60);
  }

  private start(id: string, resume: boolean): void {
    this.cameras.main.fadeOut(250, 4, 6, 9);
    this.cameras.main.once('camerafadeoutcomplete', () => this.scene.start('game', { levelId: id, resume }));
  }

  private back(): void {
    this.scene.start('title');
  }
}
