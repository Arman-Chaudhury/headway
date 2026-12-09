// All sound is synthesized with the Web Audio API. No audio files.

type EventSting = 'rush' | 'signal' | 'sick' | 'burst' | 'closure' | 'weekend' | 'blizzard';

class Synth {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private amb!: GainNode;
  private humOsc: OscillatorNode[] = [];
  private humFilter!: BiquadFilterNode;
  private rumbleGain!: GainNode;
  private rumbleFilter!: BiquadFilterNode;
  private riseOsc!: OscillatorNode;
  private riseGain!: GainNode;
  private noiseBuf!: AudioBuffer;
  volume = 0.7;
  sfxVolume = 0.8;
  ambVolume = 0.5;

  /** Must be called from a user gesture. Safe to call more than once. */
  start(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    this.sfx = ctx.createGain();
    this.sfx.gain.value = this.sfxVolume;
    this.sfx.connect(this.master);
    this.amb = ctx.createGain();
    this.amb.gain.value = this.ambVolume;
    this.amb.connect(this.master);

    // noise buffer for rumble and clicks
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < len; i++) {
      // brown-ish noise
      b = (b + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = b * 3.5;
    }

    // ambient hum: two detuned low saws through a lowpass that opens with stress
    this.humFilter = ctx.createBiquadFilter();
    this.humFilter.type = 'lowpass';
    this.humFilter.frequency.value = 140;
    this.humFilter.Q.value = 3;
    const humGain = ctx.createGain();
    humGain.gain.value = 0.11;
    this.humFilter.connect(humGain).connect(this.amb);
    for (const f of [55, 55.4, 110.3]) {
      const o = ctx.createOscillator();
      o.type = f > 100 ? 'triangle' : 'sawtooth';
      o.frequency.value = f;
      o.connect(this.humFilter);
      o.start();
      this.humOsc.push(o);
    }

    // train rumble: looped noise through a lowpass, gain follows train speed
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    this.rumbleFilter = ctx.createBiquadFilter();
    this.rumbleFilter.type = 'lowpass';
    this.rumbleFilter.frequency.value = 120;
    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0;
    src.connect(this.rumbleFilter).connect(this.rumbleGain).connect(this.amb);
    src.start();

    // rising tone as platforms fill
    this.riseOsc = ctx.createOscillator();
    this.riseOsc.type = 'sine';
    this.riseOsc.frequency.value = 220;
    this.riseGain = ctx.createGain();
    this.riseGain.gain.value = 0;
    this.riseOsc.connect(this.riseGain).connect(this.sfx);
    this.riseOsc.start();
  }

  setVolumes(master: number, sfx: number, amb: number): void {
    this.volume = master;
    this.sfxVolume = sfx;
    this.ambVolume = amb;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(master, t, 0.05);
    this.sfx.gain.setTargetAtTime(sfx, t, 0.05);
    this.amb.gain.setTargetAtTime(amb, t, 0.05);
  }

  /** stress 0..1 changes the hum's brightness and pitch slightly. */
  setStress(stress: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.humFilter.frequency.setTargetAtTime(140 + stress * 900, t, 0.8);
    this.humOsc[2]?.detune.setTargetAtTime(stress * 40, t, 0.8);
  }

  /** speed 0..1, the average speed of trains on screen. */
  setRumble(speed: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.rumbleGain.gain.setTargetAtTime(0.05 + speed * 0.35, t, 0.3);
    this.rumbleFilter.frequency.setTargetAtTime(70 + speed * 260, t, 0.3);
  }

  /** fill 0..1 of the fullest platform. Silent below 0.6. */
  setFill(fill: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const on = Math.max(0, (fill - 0.6) / 0.4);
    this.riseGain.gain.setTargetAtTime(on * on * 0.05, t, 0.4);
    this.riseOsc.frequency.setTargetAtTime(220 + on * 440, t, 0.4);
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, when = 0, slideTo?: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private noise(dur: number, freq: number, gain: number, when = 0): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + when;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.sfx);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  /** Mechanical button: a short click and a thunk. */
  click(): void {
    this.noise(0.03, 3200, 0.5);
    this.tone(140, 0.07, 'square', 0.05);
  }

  hover(): void {
    this.noise(0.015, 5000, 0.12);
  }

  /** Two-note door chime, kept short so it does not grate at high speed. */
  chime(pan = 0): void {
    void pan;
    this.tone(880, 0.35, 'sine', 0.06);
    this.tone(660, 0.5, 'sine', 0.06, 0.16);
  }

  doorsClose(): void {
    this.tone(523, 0.18, 'triangle', 0.035);
  }

  alarm(): void {
    for (let i = 0; i < 3; i++) this.tone(740, 0.12, 'square', 0.04, i * 0.22, 700);
  }

  closure(): void {
    this.tone(330, 0.9, 'sawtooth', 0.07, 0, 110);
    this.noise(0.6, 180, 0.8);
  }

  flap(): void {
    this.noise(0.012, 2400, 0.08);
  }

  sting(kind: EventSting): void {
    switch (kind) {
      case 'rush':
        [392, 494, 587].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.05, i * 0.09));
        break;
      case 'signal':
        this.tone(1200, 0.1, 'square', 0.04);
        this.tone(1200, 0.1, 'square', 0.04, 0.18);
        this.tone(600, 0.4, 'square', 0.03, 0.36);
        break;
      case 'sick':
        this.tone(440, 0.5, 'sine', 0.06, 0, 330);
        break;
      case 'burst':
        this.noise(0.8, 900, 0.5);
        [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.18, 'square', 0.03, i * 0.06));
        break;
      case 'closure':
        this.tone(200, 0.6, 'sawtooth', 0.05, 0, 120);
        this.tone(150, 0.6, 'sawtooth', 0.05, 0.3, 90);
        break;
      case 'weekend':
        this.tone(330, 0.3, 'triangle', 0.05);
        this.tone(262, 0.5, 'triangle', 0.05, 0.2);
        break;
      case 'blizzard':
        this.noise(2.0, 4000, 0.25);
        this.tone(1568, 1.2, 'sine', 0.02, 0.2, 1480);
        break;
    }
  }

  victory(): void {
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.5, 'triangle', 0.06, i * 0.12));
  }

  defeat(): void {
    [392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.6, 'sawtooth', 0.04, i * 0.18));
  }
}

export const synth = new Synth();
