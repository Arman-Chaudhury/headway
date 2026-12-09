// Metal signage panels: chamfered plate, thin bevel, screws, brushed grain, scanlines.

import Phaser from 'phaser';
import { C, signStyle } from '../theme';

export function chamferPts(x: number, y: number, w: number, h: number, k: number): Phaser.Types.Math.Vector2Like[] {
  return [
    { x: x + k, y }, { x: x + w - k, y }, { x: x + w, y: y + k }, { x: x + w, y: y + h - k },
    { x: x + w - k, y: y + h }, { x: x + k, y: y + h }, { x, y: y + h - k }, { x, y: y + k },
  ];
}

/** Draw a beveled chamfered plate into g. raised = true for a lit-from-top plate. */
export function drawPlate(
  g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number,
  opts: { k?: number; fill?: number; raised?: boolean; border?: number } = {},
): void {
  const k = opts.k ?? 8;
  const fill = opts.fill ?? C.plate;
  const raised = opts.raised ?? true;
  // outer dark rim
  g.fillStyle(C.plateLo, 1);
  g.fillPoints(chamferPts(x - 2, y - 2, w + 4, h + 4, k + 1), true);
  g.fillStyle(fill, 1);
  g.fillPoints(chamferPts(x, y, w, h, k), true);
  // bevel: top and left edges catch light, bottom and right fall into shadow
  const hi = raised ? C.plateHi : C.plateLo;
  const lo = raised ? 0x050608 : C.plateHi;
  g.lineStyle(1.5, hi, 1);
  g.beginPath();
  g.moveTo(x + 1, y + h - k);
  g.lineTo(x + 1, y + k);
  g.lineTo(x + k, y + 1);
  g.lineTo(x + w - k, y + 1);
  g.strokePath();
  g.lineStyle(1.5, lo, 1);
  g.beginPath();
  g.moveTo(x + w - k, y + 1);
  g.lineTo(x + w - 1, y + k);
  g.lineTo(x + w - 1, y + h - k);
  g.lineTo(x + w - k, y + h - 1);
  g.lineTo(x + k, y + h - 1);
  g.lineTo(x + 1, y + h - k);
  g.strokePath();
  if (opts.border !== undefined) {
    g.lineStyle(1, opts.border, 0.6);
    g.strokePoints(chamferPts(x + 5, y + 5, w - 10, h - 10, Math.max(2, k - 4)), true);
  }
}

export function drawScrew(g: Phaser.GameObjects.Graphics, x: number, y: number, r: number, angle: number): void {
  g.fillStyle(0x050608, 1);
  g.fillCircle(x, y + 0.8, r + 1);
  g.fillStyle(C.screw, 1);
  g.fillCircle(x, y, r);
  g.fillStyle(0x4a545f, 1);
  g.fillCircle(x - r * 0.25, y - r * 0.25, r * 0.55);
  g.fillStyle(C.screw, 1);
  g.fillCircle(x, y, r * 0.62);
  g.lineStyle(1.4, 0x0b0e11, 1);
  const dx = Math.cos(angle) * r * 0.75;
  const dy = Math.sin(angle) * r * 0.75;
  g.lineBetween(x - dx, y - dy, x + dx, y + dy);
}

/** Overlay grain and scanlines clipped to a rectangle. */
export function addSurface(scene: Phaser.Scene, parent: Phaser.GameObjects.Container, x: number, y: number, w: number, h: number, strength = 1): void {
  const b = scene.add.tileSprite(x, y, w, h, 'brushed').setOrigin(0).setAlpha(0.9 * strength);
  const n = scene.add.tileSprite(x, y, w, h, 'grain').setOrigin(0).setAlpha(0.5 * strength);
  n.tilePositionX = Math.random() * 256;
  n.tilePositionY = Math.random() * 256;
  const s = scene.add.tileSprite(x, y, w, h, 'scan').setOrigin(0).setAlpha(0.7 * strength);
  parent.add([b, n, s]);
}

export interface PanelOpts {
  title?: string;
  /** Color of the small status lamp in the header. */
  lamp?: number;
  screws?: boolean;
  k?: number;
}

export class Panel extends Phaser.GameObjects.Container {
  readonly w: number;
  readonly h: number;
  readonly content: Phaser.GameObjects.Container;
  private lampG?: Phaser.GameObjects.Graphics;
  private homeX = 0;
  private homeY = 0;
  titleText?: Phaser.GameObjects.Text;

  constructor(scene: Phaser.Scene, x: number, y: number, w: number, h: number, opts: PanelOpts = {}) {
    super(scene, x, y);
    this.w = w;
    this.h = h;
    this.homeX = x;
    this.homeY = y;
    const g = scene.add.graphics();
    drawPlate(g, 0, 0, w, h, { k: opts.k ?? 10, border: C.faint });
    this.add(g);
    addSurface(scene, this, 3, 3, w - 6, h - 6, 0.8);
    const deco = scene.add.graphics();
    if (opts.screws !== false) {
      const r = 4.5;
      const m = 15;
      [[m, m], [w - m, m], [m, h - m], [w - m, h - m]].forEach(([sx, sy], i) => drawScrew(deco, sx, sy, r, 0.4 + i * 1.3));
    }
    this.add(deco);
    if (opts.title) {
      // recessed header band with the panel title in sign lettering
      const hb = scene.add.graphics();
      hb.fillStyle(C.inset, 1);
      hb.fillRect(28, 12, w - 56, 34);
      hb.lineStyle(1, 0x000000, 1);
      hb.lineBetween(28, 12, w - 28, 12);
      hb.lineStyle(1, C.plateHi, 0.8);
      hb.lineBetween(28, 46, w - 28, 46);
      this.add(hb);
      this.titleText = scene.add.text(40, 29, opts.title.toUpperCase(), signStyle(22, C.ink, 700)).setOrigin(0, 0.5);
      this.titleText.setLetterSpacing(2);
      this.add(this.titleText);
      if (opts.lamp !== undefined) {
        this.lampG = scene.add.graphics();
        this.add(this.lampG);
        this.setLamp(opts.lamp);
      }
    }
    this.content = scene.add.container(0, 0);
    this.add(this.content);
    scene.add.existing(this);
  }

  setLamp(color: number): void {
    if (!this.lampG) return;
    const g = this.lampG;
    const x = this.w - 46;
    g.clear();
    g.fillStyle(0x000000, 1);
    g.fillCircle(x, 29, 8);
    g.fillStyle(color, 0.25);
    g.fillCircle(x, 29, 7);
    g.fillStyle(color, 1);
    g.fillCircle(x, 29, 4.5);
    g.fillStyle(0xffffff, 0.6);
    g.fillCircle(x - 1.5, 27.5, 1.4);
  }

  /** Slide in from an edge with a small overshoot. */
  slideIn(from: 'left' | 'right' | 'top' | 'bottom', delay = 0, dist = 80): this {
    const tx = this.homeX;
    const ty = this.homeY;
    if (from === 'left') this.x = tx - dist;
    if (from === 'right') this.x = tx + dist;
    if (from === 'top') this.y = ty - dist;
    if (from === 'bottom') this.y = ty + dist;
    this.alpha = 0;
    this.scene.tweens.add({ targets: this, x: tx, y: ty, alpha: 1, duration: 420, delay, ease: 'Back.easeOut', easeParams: [1.6] });
    return this;
  }

  slideOut(to: 'left' | 'right' | 'top' | 'bottom', onDone?: () => void, dist = 80): void {
    const p: Record<string, number> = { alpha: 0 };
    if (to === 'left') p.x = this.x - dist;
    if (to === 'right') p.x = this.x + dist;
    if (to === 'top') p.y = this.y - dist;
    if (to === 'bottom') p.y = this.y + dist;
    this.scene.tweens.add({ targets: this, ...p, duration: 220, ease: 'Cubic.easeIn', onComplete: () => onDone?.() });
  }
}
