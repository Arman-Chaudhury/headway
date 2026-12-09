// Route markers: each line gets a shape as well as a color, so lines stay distinct
// without relying on color alone. These are original shapes, not the MTA's bullets.

import Phaser from 'phaser';
import type { Shape } from '../../sim';

export function drawLineMarker(g: Phaser.GameObjects.Graphics, shape: Shape, x: number, y: number, r: number, color: number): void {
  const poly = (n: number, rot: number, rr = r) => {
    const pts: Phaser.Types.Math.Vector2Like[] = [];
    for (let i = 0; i < n; i++) {
      const a = rot + (i / n) * Math.PI * 2;
      pts.push({ x: x + Math.cos(a) * rr, y: y + Math.sin(a) * rr });
    }
    return pts;
  };
  const draw = (rr: number, col: number) => {
    g.fillStyle(col, 1);
    switch (shape) {
      case 'circle':
        g.fillCircle(x, y, rr);
        break;
      case 'diamond':
        g.fillPoints(poly(4, 0, rr * 1.2), true);
        break;
      case 'square':
        g.fillRect(x - rr * 0.9, y - rr * 0.9, rr * 1.8, rr * 1.8);
        break;
      case 'hex':
        g.fillPoints(poly(6, Math.PI / 6, rr * 1.08), true);
        break;
      case 'triangle':
        g.fillPoints(poly(3, -Math.PI / 2, rr * 1.3).map((p) => ({ x: p.x, y: p.y + rr * 0.25 })), true);
        break;
      case 'pill':
        g.fillRect(x - rr * 1.1, y - rr * 0.75, rr * 2.2, rr * 1.5);
        g.fillCircle(x - rr * 1.1, y, rr * 0.75);
        g.fillCircle(x + rr * 1.1, y, rr * 0.75);
        break;
    }
  };
  draw(r + 3, 0x000000);
  draw(r, color);
}
