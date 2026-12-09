// Train motion between two points: accelerate, cruise, brake.
// The renderer uses the same functions, so trains on screen match the sim.

export interface Profile {
  L: number; // segment length (m)
  v0: number; // speed at entry (m/s)
  v1: number; // speed at exit (m/s)
  vp: number; // peak speed reached
  a: number; // acceleration (m/s^2)
  d: number; // braking (m/s^2)
  t1: number; // end of acceleration phase
  t2: number; // end of cruise phase
  T: number; // total time
}

export function makeProfile(L: number, vmax: number, a: number, d: number, v0: number, v1: number): Profile {
  vmax = Math.max(0.5, vmax);
  v0 = Math.min(v0, vmax);
  v1 = Math.min(v1, vmax);
  // Entry speed must allow braking to v1 within L, and v1 must be reachable from v0.
  v0 = Math.min(v0, Math.sqrt(v1 * v1 + 2 * d * L));
  v1 = Math.min(v1, Math.sqrt(v0 * v0 + 2 * a * L));
  const da = (vmax * vmax - v0 * v0) / (2 * a);
  const dd = (vmax * vmax - v1 * v1) / (2 * d);
  let vp: number;
  let cruise: number;
  if (da + dd <= L) {
    vp = vmax;
    cruise = (L - da - dd) / vmax;
  } else {
    vp = Math.sqrt((2 * a * d * L + d * v0 * v0 + a * v1 * v1) / (a + d));
    vp = Math.max(vp, v0, v1);
    cruise = 0;
  }
  const t1 = (vp - v0) / a;
  const t2 = t1 + cruise;
  const T = t2 + (vp - v1) / d;
  return { L, v0, v1, vp, a, d, t1, t2, T };
}

/** Distance covered after time t in the segment. */
export function posAt(p: Profile, t: number): number {
  if (t <= 0) return 0;
  if (t >= p.T) return p.L;
  if (t < p.t1) return p.v0 * t + 0.5 * p.a * t * t;
  const x1 = p.v0 * p.t1 + 0.5 * p.a * p.t1 * p.t1;
  if (t < p.t2) return x1 + p.vp * (t - p.t1);
  const x2 = x1 + p.vp * (p.t2 - p.t1);
  const u = t - p.t2;
  return Math.min(p.L, x2 + p.vp * u - 0.5 * p.d * u * u);
}

export function speedAt(p: Profile, t: number): number {
  if (t <= 0) return p.v0;
  if (t >= p.T) return p.v1;
  if (t < p.t1) return p.v0 + p.a * t;
  if (t < p.t2) return p.vp;
  return Math.max(0, p.vp - p.d * (t - p.t2));
}
