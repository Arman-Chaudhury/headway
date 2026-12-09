// The wall board the map is mounted on: dark enamel panels with seams, a fine grid,
// small screws at the seams, and film grain. Everything drawn in code.

import Phaser from 'phaser';
import { C, H, W } from '../theme';
import { drawScrew } from '../ui/panel';

export function drawBackdrop(scene: Phaser.Scene, opts: { seams?: boolean; gridAlpha?: number } = {}): Phaser.GameObjects.Container {
  const c = scene.add.container(0, 0);
  const g = scene.add.graphics();
  g.fillStyle(C.void, 1);
  g.fillRect(0, 0, W, H);
  g.fillStyle(C.wall, 1);
  g.fillRect(0, 0, W, H);
  // fine dot grid, like a plotting board
  const ga = opts.gridAlpha ?? 1;
  g.fillStyle(C.grid, ga);
  for (let x = 20; x < W; x += 40) for (let y = 20; y < H; y += 40) g.fillRect(x - 1, y - 1, 2, 2);
  g.fillStyle(0x141a21, ga);
  for (let x = 20; x < W; x += 200) for (let y = 20; y < H; y += 200) g.fillRect(x - 3, y - 0.5, 6, 1), g.fillRect(x - 0.5, y - 3, 1, 6);
  c.add(g);
  if (opts.seams !== false) {
    const s = scene.add.graphics();
    for (let x = 480; x < W; x += 480) {
      s.fillStyle(0x020304, 1);
      s.fillRect(x - 1, 0, 2, H);
      s.fillStyle(0x161c23, 1);
      s.fillRect(x + 1, 0, 1, H);
      for (let y = 90; y < H; y += 300) drawScrew(s, x, y, 4, x * 0.01 + y);
    }
    c.add(s);
  }
  const grain = scene.add.tileSprite(0, 0, W, H, 'grain').setOrigin(0).setAlpha(0.35);
  c.add(grain);
  // darkened border so the board reads as a mounted surface
  const frame = scene.add.graphics();
  for (let i = 0; i < 24; i++) {
    frame.lineStyle(2, 0x000000, 0.06 + i * 0.004);
    frame.strokeRect(i * 2, i * 2, W - i * 4, H - i * 4);
  }
  c.add(frame);
  return c;
}

export function addScanlines(scene: Phaser.Scene): Phaser.GameObjects.TileSprite {
  return scene.add.tileSprite(0, 0, W, H, 'scan').setOrigin(0).setAlpha(0.35).setDepth(1000).setScrollFactor(0);
}
