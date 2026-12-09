import Phaser from 'phaser';
import { H, W } from './game/theme';
import { BootScene } from './game/scenes/boot';
import { TitleScene } from './game/scenes/title';
import { LabScene } from './game/scenes/lab';
import { GameScene } from './game/scenes/game';
import { LevelSelectScene } from './game/scenes/levelselect';
import { SettingsScene } from './game/scenes/settings';

// Advance the loading bar while fonts and the engine come up.
const bars = Array.from(document.querySelectorAll('#loader .bar span'));
let lit = 0;
const tick = setInterval(() => {
  if (lit < bars.length - 1) bars[lit++].classList.add('on');
}, 70);

async function start(): Promise<void> {
  await Promise.all([
    document.fonts.load('700 20px "HW Sign"'),
    document.fonts.load('800 20px "HW Sign"'),
    document.fonts.load('600 20px "HW Sign"'),
    document.fonts.load('400 20px "HW Mono"'),
    document.fonts.load('700 20px "HW Mono"'),
  ]).catch(() => undefined);
  const game = new Phaser.Game({
    type: Phaser.WEBGL,
    parent: 'game',
    width: W,
    height: H,
    backgroundColor: '#040609',
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    render: { antialias: true, roundPixels: false },
    scene: [BootScene, TitleScene, LevelSelectScene, GameScene, SettingsScene, LabScene],
  });
  (window as unknown as { __game: Phaser.Game }).__game = game;
  game.events.once('ready', () => {
    clearInterval(tick);
    bars.forEach((b) => b.classList.add('on'));
    setTimeout(() => document.getElementById('loader')?.classList.add('done'), 250);
  });
}

void start();
