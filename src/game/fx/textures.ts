// Procedural textures generated once at boot: light falloff, grain, scanlines, dots.

import Phaser from 'phaser';
import { Rng } from '../../sim/rng';

export function makeTextures(scene: Phaser.Scene): void {
  const tex = scene.textures;

  // Soft light falloff used behind lamps and headlights (a light source, not decoration).
  if (!tex.exists('glow')) {
    const size = 128;
    const c = tex.createCanvas('glow', size, size)!;
    const ctx = c.getContext();
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.14)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    c.refresh();
  }

  // Film grain tile.
  if (!tex.exists('grain')) {
    const size = 256;
    const c = tex.createCanvas('grain', size, size)!;
    const ctx = c.getContext();
    const img = ctx.createImageData(size, size);
    const rng = new Rng(99);
    for (let i = 0; i < size * size; i++) {
      const v = Math.floor(rng.next() * 255);
      img.data[i * 4] = v;
      img.data[i * 4 + 1] = v;
      img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = Math.floor(rng.next() * 40);
    }
    ctx.putImageData(img, 0, 0);
    c.refresh();
  }

  // Scanlines: one bright row every 3 px.
  if (!tex.exists('scan')) {
    const c = tex.createCanvas('scan', 4, 3)!;
    const ctx = c.getContext();
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fillRect(0, 0, 4, 1);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(0, 2, 4, 1);
    c.refresh();
  }

  // Brushed metal: faint horizontal streaks.
  if (!tex.exists('brushed')) {
    const w = 512, h = 128;
    const c = tex.createCanvas('brushed', w, h)!;
    const ctx = c.getContext();
    const rng = new Rng(7);
    for (let i = 0; i < 900; i++) {
      const y = rng.next() * h;
      const x = rng.next() * w;
      const len = 30 + rng.next() * 160;
      const a = 0.015 + rng.next() * 0.04;
      ctx.fillStyle = rng.next() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a * 1.5})`;
      ctx.fillRect(x, y, len, 1);
    }
    c.refresh();
  }

  // Rider dot and spark.
  if (!tex.exists('dot')) {
    const c = tex.createCanvas('dot', 16, 16)!;
    const ctx = c.getContext();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(8, 8, 6, 0, Math.PI * 2);
    ctx.fill();
    c.refresh();
  }
  if (!tex.exists('spark')) {
    const c = tex.createCanvas('spark', 8, 8)!;
    const ctx = c.getContext();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(2, 2, 4, 4);
    c.refresh();
  }
}
