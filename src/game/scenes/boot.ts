import Phaser from 'phaser';
import { synth } from '../audio/synth';
import { makeTextures } from '../fx/textures';
import { loadSettings } from '../save';

export class BootScene extends Phaser.Scene {
  constructor() {
    super('boot');
  }

  create(): void {
    makeTextures(this);
    const s = loadSettings();
    synth.setVolumes(s.master, s.sfx, s.ambient);
    this.registry.set('settings', s);
    // Deep links for screenshots and testing: ?lab, ?level=01-shuttle&wave=1
    const q = new URLSearchParams(location.search);
    if (q.has('lab')) this.scene.start('lab');
    else if (q.has('level')) this.scene.start('game', { levelId: q.get('level'), wave: Number(q.get('wave') ?? 0), auto: q.get('auto'), demo: q.has('demo') });
    else if (q.has('levels')) this.scene.start('levels');
    else if (q.has('settings')) this.scene.start('settings', { from: 'title' });
    else this.scene.start('title');
  }
}
