import Phaser from 'phaser';
import { synth } from '../audio/synth';
import { addScanlines, drawBackdrop } from '../fx/backdrop';
import { saveSettings, type Settings } from '../save';
import { PushButton } from '../ui/button';
import { Panel } from '../ui/panel';
import { SplitFlap } from '../ui/splitflap';
import { C, CB, H, W, monoStyle, signStyle } from '../theme';

export class SettingsScene extends Phaser.Scene {
  private from = 'title';
  private s!: Settings;

  constructor() {
    super('settings');
  }

  init(data: { from?: string }): void {
    this.from = data.from ?? 'title';
  }

  create(): void {
    this.s = { ...this.registry.get('settings') };
    if (this.from === 'game') {
      const veil = this.add.graphics();
      veil.fillStyle(0x000000, 0.7);
      veil.fillRect(0, 0, W, H);
    } else drawBackdrop(this);
    const pw = 860;
    const ph = 640;
    const p = new Panel(this, W / 2 - pw / 2, H / 2 - ph / 2, pw, ph, { title: 'Settings', lamp: C.ok });
    p.slideIn('bottom', 0, 80);
    const rows: [keyof Settings, string][] = [['master', 'Master volume'], ['sfx', 'Effects'], ['ambient', 'Ambient hum']];
    rows.forEach(([key, label], i) => {
      const y = 100 + i * 96;
      p.content.add(this.add.text(50, y, label.toUpperCase(), signStyle(24, C.ink, 700)).setOrigin(0, 0.5).setLetterSpacing(2));
      const flap = new SplitFlap(this, 470, y - 20, 3, 26, C.ok);
      p.content.add(flap);
      const show = () => flap.setValue(String(Math.round((this.s[key] as number) * 100)));
      show();
      const step = (d: number) => {
        (this.s[key] as number) = Math.max(0, Math.min(1, Math.round(((this.s[key] as number) + d) * 10) / 10));
        show();
        this.apply();
      };
      p.content.add(new PushButton(this, 360, y - 30, 80, 60, { label: '-', size: 34, onClick: () => step(-0.1) }));
      p.content.add(new PushButton(this, 580, y - 30, 80, 60, { label: '+', size: 34, onClick: () => step(0.1) }));
    });
    const y = 100 + 3 * 96;
    p.content.add(this.add.text(50, y, 'COLORBLIND-SAFE PALETTE', signStyle(24, C.ink, 700)).setOrigin(0, 0.5).setLetterSpacing(2));
    p.content.add(this.add.text(50, y + 30, 'Warning and healthy lamps switch to orange and sky blue.', monoStyle(14, C.dim)).setOrigin(0, 0.5));
    const cbBtn = new PushButton(this, 580, y - 30, 220, 60, {
      label: this.s.colorblind ? 'On' : 'Off', size: 26, accent: CB.ok,
      onClick: () => {
        this.s.colorblind = !this.s.colorblind;
        cbBtn.setLabel(this.s.colorblind ? 'On' : 'Off');
        cbBtn.setActive(this.s.colorblind);
        this.apply();
      },
    }).setActive(this.s.colorblind);
    p.content.add(cbBtn);
    const y2 = y + 96;
    p.content.add(this.add.text(50, y2, 'DEFAULT SPEED', signStyle(24, C.ink, 700)).setOrigin(0, 0.5).setLetterSpacing(2));
    const sp: PushButton[] = [];
    ([1, 2, 4] as const).forEach((v, i) => {
      const b = new PushButton(this, 400 + i * 136, y2 - 30, 120, 60, {
        label: `${v}x`, size: 26,
        onClick: () => {
          this.s.speed = v;
          sp.forEach((x, k) => x.setActive([1, 2, 4][k] === v));
          this.apply();
        },
      }).setActive(this.s.speed === v);
      sp.push(b);
      p.content.add(b);
    });
    p.content.add(new PushButton(this, pw - 300, ph - 100, 250, 70, { label: 'Done', icon: 'check', hotkey: 'ESC', size: 28, onClick: () => this.close() }));
    this.input.keyboard?.on('keydown-ESC', () => this.close());
    if (this.from !== 'game') addScanlines(this);
  }

  private apply(): void {
    this.registry.set('settings', this.s);
    saveSettings(this.s);
    synth.setVolumes(this.s.master, this.s.sfx, this.s.ambient);
    synth.start();
    synth.click();
  }

  private close(): void {
    if (this.from === 'game') {
      this.scene.stop();
      this.scene.resume('game');
    } else this.scene.start(this.from === 'levels' ? 'levels' : 'title');
  }
}
