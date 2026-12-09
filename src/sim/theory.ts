// Closed-form queueing results used by the analyst report and the tests.

export interface ErlangC {
  stable: boolean;
  rho: number; // utilization per server
  pWait: number; // probability an arrival waits
  Wq: number; // mean wait in queue (s)
  Lq: number; // mean number waiting
}

/**
 * M/M/c queue. lambda = arrival rate, mu = service rate per server, c servers.
 * Uses the Erlang B recursion, which is numerically stable for large c:
 *   B(0) = 1, B(k) = a B(k-1) / (k + a B(k-1)),  a = lambda / mu
 *   C = c B(c) / (c - a (1 - B(c)))
 *   Wq = C / (c mu - lambda)
 */
export function erlangC(lambda: number, mu: number, c: number): ErlangC {
  const a = lambda / mu;
  const rho = a / c;
  if (c <= 0 || rho >= 1) return { stable: false, rho, pWait: 1, Wq: Infinity, Lq: Infinity };
  let B = 1;
  for (let k = 1; k <= c; k++) B = (a * B) / (k + a * B);
  const C = (c * B) / (c - a * (1 - B));
  const Wq = C / (c * mu - lambda);
  return { stable: true, rho, pWait: C, Wq, Lq: lambda * Wq };
}

export interface HeadwayWait {
  meanH: number;
  meanH2: number;
  /** E[H^2] / (2 E[H]): mean wait of a random (Poisson) arrival. */
  wait: number;
  /** E[H] / 2: the wait if the same trains were perfectly evenly spaced. */
  evenWait: number;
  /** wait - evenWait = Var(H) / (2 E[H]): the part caused by uneven spacing. */
  bunchingWait: number;
  cv: number;
}

export function headwayWait(headways: ArrayLike<number>): HeadwayWait | null {
  const n = headways.length;
  if (n < 2) return null;
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    s1 += headways[i];
    s2 += headways[i] * headways[i];
  }
  const m1 = s1 / n;
  const m2 = s2 / n;
  const wait = m2 / (2 * m1);
  const evenWait = m1 / 2;
  const variance = Math.max(0, m2 - m1 * m1);
  return { meanH: m1, meanH2: m2, wait, evenWait, bunchingWait: wait - evenWait, cv: Math.sqrt(variance) / m1 };
}

/** Line capacity in riders per hour: trains per hour times riders per train. */
export function lineCapacityPerHour(headwaySec: number, trainCapacity: number): number {
  return (3600 / headwaySec) * trainCapacity;
}

export function pctDiff(measured: number, theory: number): number {
  if (!isFinite(theory) || theory === 0) return NaN;
  return ((measured - theory) / theory) * 100;
}
