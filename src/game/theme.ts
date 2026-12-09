// Visual identity: a transit control room at night.
// Palette rule: near-black, one warm signal color, one cool healthy color, and line colors.

export const W = 1920;
export const H = 1080;

export const C = {
  void: 0x040609, // page and board background
  wall: 0x080b0f, // board surface
  grid: 0x10151b, // faint board grid
  plate: 0x151a20, // sign metal
  plateHi: 0x2b333c, // bevel highlight
  plateLo: 0x07090c, // bevel shadow
  inset: 0x0b0f13, // recessed areas
  screw: 0x39424c,
  ink: 0xe9edf1, // primary text on signs
  dim: 0x7b8692, // secondary text
  faint: 0x3a434d, // hairlines
  warn: 0xffa52e, // the one warm signal color
  ok: 0x2fe0bd, // the one cool healthy color
};

/** Original line palette (not the MTA's). Shapes back up color for colorblind play. */
export const LINE_COLORS: Record<string, number> = {
  S: 0xa9b4bf,
  L: 0x9d7bff,
  '7': 0xf2509b,
  '1': 0xe8463c, '2': 0xe8463c, '3': 0xe8463c,
  N: 0xd9c23a, Q: 0xd9c23a, R: 0xd9c23a, W: 0xd9c23a,
  A: 0x3d7dff, C: 0x3d7dff, E: 0x3d7dff,
  B: 0xff7a1a, D: 0xff7a1a, F: 0xff7a1a, M: 0xff7a1a,
  G: 0x7bd14a, J: 0x9b6b3d, Z: 0x9b6b3d,
  '4': 0x1fae5a, '5': 0x1fae5a, '6': 0x1fae5a,
};

/** Colorblind-safe alternates (Okabe-Ito based) used when the setting is on. */
export const CB = {
  warn: 0xe69f00,
  ok: 0x56b4e9,
};

export const FONT_SIGN = 'HW Sign';
export const FONT_MONO = 'HW Mono';

export function hex(c: number): string {
  return '#' + c.toString(16).padStart(6, '0');
}

export function signStyle(size: number, color = C.ink, weight: 600 | 700 | 800 = 700): Phaser.Types.GameObjects.Text.TextStyle {
  return {
    fontFamily: `"${FONT_SIGN}"`,
    fontSize: `${size}px`,
    fontStyle: String(weight),
    color: hex(color),
    resolution: 2,
  };
}

export function monoStyle(size: number, color = C.ink, bold = false): Phaser.Types.GameObjects.Text.TextStyle {
  return {
    fontFamily: `"${FONT_MONO}"`,
    fontSize: `${size}px`,
    fontStyle: bold ? '700' : '400',
    color: hex(color),
    resolution: 2,
  };
}

/** Mix two colors. t = 0 gives a, t = 1 gives b. */
export function mix(a: number, b: number, t: number): number {
  t = Math.max(0, Math.min(1, t));
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
}

export function shade(c: number, k: number): number {
  return k >= 0 ? mix(c, 0xffffff, k) : mix(c, 0x000000, -k);
}
