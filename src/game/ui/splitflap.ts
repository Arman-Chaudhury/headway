// Split-flap number display. Changed characters flip; unchanged ones stay put.

import Phaser from 'phaser';
import { synth } from '../audio/synth';
import { C, hex, monoStyle } from '../theme';

export class SplitFlap extends Phaser.GameObjects.Container {
  private cells: { box: Phaser.GameObjects.Container; text: Phaser.GameObjects.Text; ch: string; busy: boolean }[] = [];
  private value = '';
  readonly cw: number;
  readonly ch: number;
  private color: number;
  private sound: boolean;

  constructor(scene: Phaser.Scene, x: number, y: number, count: number, size = 30, color = C.ink, sound = false) {
    super(scene, x, y);
    this.cw = Math.round(size * 0.72);
    this.ch = Math.round(size * 1.3);
    this.color = color;
    this.sound = sound;
    for (let i = 0; i < count; i++) {
      const cx = i * (this.cw + 3);
      const g = scene.add.graphics();
      g.fillStyle(0x000000, 1);
      g.fillRect(cx - 1, -1, this.cw + 2, this.ch + 2);
      g.fillStyle(0x12161b, 1);
      g.fillRect(cx, 0, this.cw, this.ch / 2 - 1);
      g.fillStyle(0x0e1216, 1);
      g.fillRect(cx, this.ch / 2, this.cw, this.ch / 2);
      this.add(g);
      const box = scene.add.container(cx + this.cw / 2, this.ch / 2);
      const text = scene.add.text(0, 1, ' ', monoStyle(size, color, true)).setOrigin(0.5);
      box.add(text);
      this.add(box);
      // hinge line and side pins drawn over the character
      const hinge = scene.add.graphics();
      hinge.fillStyle(0x000000, 0.9);
      hinge.fillRect(cx, this.ch / 2 - 1, this.cw, 2);
      hinge.fillStyle(0x2a3139, 1);
      hinge.fillRect(cx - 1, this.ch / 2 - 3, 2, 6);
      hinge.fillRect(cx + this.cw - 1, this.ch / 2 - 3, 2, 6);
      this.add(hinge);
      this.cells.push({ box, text, ch: ' ', busy: false });
    }
    scene.add.existing(this);
  }

  get flapWidth(): number {
    return this.cells.length * (this.cw + 3) - 3;
  }

  setColor(c: number): void {
    if (c === this.color) return;
    this.color = c;
    for (const cell of this.cells) cell.text.setColor(hex(c));
  }

  setValue(v: string, animate = true): void {
    const n = this.cells.length;
    v = v.length > n ? v.slice(-n) : v.padStart(n, ' ');
    if (v === this.value) return;
    this.value = v;
    let k = 0;
    this.cells.forEach((cell, i) => {
      const c = v[i];
      if (c === cell.ch) return;
      cell.ch = c;
      if (!animate || cell.busy) {
        cell.text.setText(c);
        cell.box.scaleY = 1;
        return;
      }
      cell.busy = true;
      const delay = k++ * 28;
      this.scene.tweens.add({
        targets: cell.box,
        scaleY: 0,
        duration: 70,
        delay,
        ease: 'Quad.easeIn',
        onComplete: () => {
          cell.text.setText(cell.ch);
          if (this.sound) synth.flap();
          this.scene.tweens.add({
            targets: cell.box,
            scaleY: 1,
            duration: 110,
            ease: 'Back.easeOut',
            onComplete: () => (cell.busy = false),
          });
        },
      });
    });
  }
}
