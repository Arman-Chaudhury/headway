// Physical push buttons: a recessed socket, a raised cap that depresses, an indicator LED.

import Phaser from 'phaser';
import { synth } from '../audio/synth';
import { C, mix, monoStyle, signStyle } from '../theme';
import { drawIcon, type IconName } from './icons';
import { chamferPts, drawPlate } from './panel';

export interface ButtonOpts {
  label?: string;
  icon?: IconName;
  hotkey?: string;
  accent?: number;
  size?: number; // label font size
  onClick?: () => void;
  toggle?: boolean;
  sub?: string; // small secondary line (cost etc.)
}

export class PushButton extends Phaser.GameObjects.Container {
  readonly bw: number;
  readonly bh: number;
  private socket: Phaser.GameObjects.Graphics;
  private cap: Phaser.GameObjects.Container;
  private capG: Phaser.GameObjects.Graphics;
  private led: Phaser.GameObjects.Graphics;
  private iconG?: Phaser.GameObjects.Graphics;
  private labelT?: Phaser.GameObjects.Text;
  private subT?: Phaser.GameObjects.Text;
  private keyT?: Phaser.GameObjects.Text;
  private hovered = false;
  private pressed = false;
  private _enabled = true;
  private _active = false;
  readonly opts: ButtonOpts;
  private accent: number;

  constructor(scene: Phaser.Scene, x: number, y: number, w: number, h: number, opts: ButtonOpts) {
    super(scene, x, y);
    this.bw = w;
    this.bh = h;
    this.opts = opts;
    this.accent = opts.accent ?? C.ok;
    this.socket = scene.add.graphics();
    this.add(this.socket);
    this.cap = scene.add.container(0, 0);
    this.capG = scene.add.graphics();
    this.cap.add(this.capG);
    this.led = scene.add.graphics();
    this.cap.add(this.led);
    const hasIcon = !!opts.icon;
    const textX = hasIcon && opts.label ? 54 : opts.label ? 26 : w / 2;
    if (opts.icon) {
      this.iconG = scene.add.graphics();
      this.cap.add(this.iconG);
    }
    if (opts.label) {
      const centered = !hasIcon;
      this.labelT = scene.add
        .text(centered ? w / 2 : textX, opts.sub ? h / 2 - 9 : h / 2, opts.label.toUpperCase(), signStyle(opts.size ?? 24, C.ink, 700))
        .setOrigin(centered ? 0.5 : 0, 0.5)
        .setLetterSpacing(1.5);
      this.cap.add(this.labelT);
    }
    if (opts.sub) {
      // the secondary line wraps inside the cap, clear of the hotkey in the corner
      const wrapW = hasIcon ? w - textX - (opts.hotkey ? 30 : 16) : w - 32;
      this.subT = scene.add
        .text(hasIcon ? textX : w / 2, 0, opts.sub, monoStyle(13, C.dim))
        .setOrigin(hasIcon ? 0 : 0.5, 0)
        .setWordWrapWidth(wrapW, true)
        .setLineSpacing(1);
      this.cap.add(this.subT);
      this.layoutText();
    }
    if (opts.hotkey) {
      this.keyT = scene.add.text(w - 9, h - 7, opts.hotkey, monoStyle(12, C.dim, true)).setOrigin(1, 1);
      this.cap.add(this.keyT);
    }
    this.add(this.cap);
    this.setSize(w, h);
    // A sized container tests input in coordinates measured from its center
    // (its display origin is w/2, h/2), so the hit box is shifted by that
    // much to cover the whole drawn button, not just its top-left quarter.
    const hit = new Phaser.Geom.Rectangle(w / 2, h / 2, w, h);
    this.setInteractive(hit, Phaser.Geom.Rectangle.Contains);
    if (this.input) this.input.cursor = 'pointer';
    this.on('pointerover', () => {
      if (!this._enabled) return;
      this.hovered = true;
      synth.hover();
      this.redraw();
    });
    this.on('pointerout', () => {
      this.hovered = false;
      this.pressed = false;
      this.redraw();
    });
    this.on('pointerdown', () => {
      if (!this._enabled) return;
      this.pressed = true;
      this.redraw();
    });
    this.on('pointerup', () => {
      if (!this._enabled || !this.pressed) return;
      this.pressed = false;
      this.redraw();
      this.fire();
    });
    this.redraw();
    scene.add.existing(this);
  }

  /** Trigger as if clicked (used by hotkeys), with the press animation. */
  fire(): void {
    if (!this._enabled) return;
    synth.click();
    this.pressed = true;
    this.redraw();
    const scene = this.scene;
    scene.time.delayedCall(90, () => {
      // the click may have closed the panel this button sits in
      if (!this.active || !this.scene) return;
      this.pressed = false;
      this.redraw();
    });
    this.opts.onClick?.();
  }

  setEnabled(on: boolean): this {
    this._enabled = on;
    this.redraw();
    return this;
  }

  get enabled(): boolean {
    return this._enabled;
  }

  setActive(on: boolean): this {
    this._active = on;
    this.redraw();
    return this;
  }

  setLabel(s: string): void {
    this.labelT?.setText(s.toUpperCase());
  }

  setSub(s: string): void {
    if (!this.subT || this.subT.text === s) return;
    this.subT.setText(s);
    this.layoutText();
  }

  /** Centre the label and the wrapped sub text together vertically. */
  private layoutText(): void {
    if (!this.subT) return;
    const lh = this.labelT ? this.labelT.height * 0.82 : 0;
    const total = lh + 3 + this.subT.height;
    const top = Math.max(6, (this.bh - total) / 2);
    if (this.labelT) this.labelT.setY(top + lh / 2);
    this.subT.setY(top + lh + 3);
  }

  setAccent(c: number): void {
    this.accent = c;
    this.redraw();
  }

  private redraw(): void {
    if (!this.active || !this.scene) return;
    const w = this.bw;
    const h = this.bh;
    const down = this.pressed || this._active;
    const depth = this.pressed ? 5 : this._active ? 3 : this.hovered ? -1 : 0;
    // socket: recessed well the cap sits in
    const s = this.socket;
    s.clear();
    // metal bezel around a recessed well
    s.fillStyle(0x2a3139, 1);
    s.fillPoints(chamferPts(-6, -5, w + 12, h + 16, 9), true);
    s.lineStyle(1, 0x48515b, 1);
    s.beginPath();
    s.moveTo(-6, h + 2);
    s.lineTo(-6, 4);
    s.lineTo(3, -5);
    s.lineTo(w - 3, -5);
    s.strokePath();
    s.fillStyle(0x020304, 1);
    s.fillPoints(chamferPts(-3, -2, w + 6, h + 10, 7), true);

    this.cap.y = depth;
    const g = this.capG;
    g.clear();
    const base = this._enabled ? (this.hovered ? 0x232a32 : 0x1b2128) : 0x13171b;
    // side wall visible under the cap when not pressed
    // the cap's side wall shows below it and shrinks as the cap goes down
    const wall = 6 - Math.max(0, depth);
    if (wall > 0) {
      g.fillStyle(0x0e1216, 1);
      g.fillPoints(chamferPts(1, h - 6, w - 2, 6 + wall, 5), true);
      g.fillStyle(0x161b21, 1);
      g.fillRect(6, h + wall - 1, w - 12, 1);
    }
    drawPlate(g, 0, 0, w, h, { k: 6, fill: down ? mix(base, 0x000000, 0.25) : base, raised: !down });
    // LED indicator strip on the left edge
    const lit = this._enabled && (this._active || this.hovered || this.pressed);
    const ledC = this._enabled ? this.accent : C.faint;
    this.led.clear();
    this.led.fillStyle(0x000000, 1);
    this.led.fillRect(8, 9, 5, h - 18);
    this.led.fillStyle(ledC, lit ? 1 : 0.22);
    this.led.fillRect(9, 10, 3, h - 20);
    if (lit) {
      this.led.fillStyle(ledC, 0.18);
      this.led.fillRect(5, 6, 11, h - 12);
    }
    const ink = this._enabled ? (lit ? C.ink : mix(C.ink, C.dim, 0.35)) : C.faint;
    if (this.iconG && this.opts.icon) {
      this.iconG.clear();
      const ix = this.opts.label ? 34 : w / 2 + 3;
      drawIcon(this.iconG, this.opts.icon, ix, h / 2, Math.min(26, h - 18), this._active ? this.accent : ink);
    }
    this.labelT?.setColor('#' + ink.toString(16).padStart(6, '0'));
    this.alpha = this._enabled ? 1 : 0.55;
  }
}
