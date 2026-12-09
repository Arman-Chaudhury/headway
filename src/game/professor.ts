// Professor mode: unlocks every level and shows the worked solutions.
// This is a static site, so the code only keeps a SHA-256 hash of the password.
// That keeps the password out of the source, but it is a courtesy lock, not security.

import solutions from '../../data/solutions.json';

const HASH = '51766baac59d21ec63d0ac27a5f3d46d75814385a96b98759a5fd583b4c5248e';
const KEY = 'headway.professor.v1';

export interface SolutionBuy {
  id: string;
  target: string;
  count: number;
  cost: number;
  /** Riders the purchase saved in the trial replay. */
  saved: number;
  name: string;
  why: string;
}
export interface SolutionWave {
  wave: number;
  name: string;
  buys: SolutionBuy[];
  lostPct: number;
  closures: number;
  budgetAfter: number;
}
export interface LevelSolution {
  won: boolean;
  waves: SolutionWave[];
}

async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function isProfessor(): boolean {
  try {
    return localStorage.getItem(KEY) === HASH;
  } catch {
    return false;
  }
}

/** Checks a typed password; on success, turns professor mode on for this browser. */
export async function tryUnlock(password: string): Promise<boolean> {
  const h = await sha256(password.trim().toLowerCase());
  if (h !== HASH) return false;
  try {
    localStorage.setItem(KEY, HASH);
  } catch {
    /* storage blocked: mode lasts only while nothing reloads */
  }
  return true;
}

export function lockProfessor(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing stored */
  }
}

export function solutionFor(levelId: string): LevelSolution | undefined {
  return (solutions as unknown as Record<string, LevelSolution>)[levelId];
}
