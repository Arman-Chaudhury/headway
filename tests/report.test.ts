import { describe, expect, it } from 'vitest';
import { levelById, LEVELS } from '../src/core/data';
import { gameSeed, newLevelState } from '../src/core/level';
import { analyzeWave, counterfactuals } from '../src/core/report';
import { trialRun } from '../src/core/solver';
import solutions from '../data/solutions.json';

describe('analyst report', () => {
  const level = levelById('03-7')!;
  const state = newLevelState(level);
  const sim = trialRun(level, state, gameSeed(level, 0));
  const a = analyzeWave(sim);

  it('compares the busiest gates with Erlang C', () => {
    expect(a.turnstile).not.toBeNull();
    const t = a.turnstile!;
    // utilization from the formula and from the busy-time integral should be close
    expect(Math.abs(t.rhoTheory - t.rhoMeasured)).toBeLessThan(0.1);
    expect(t.wqMeasured).toBeGreaterThan(0);
  });

  it('computes line capacity as 3600 / H x b', () => {
    for (const l of a.lines) expect(l.capPerHour).toBeCloseTo((3600 / l.headway) * l.trainCap, 6);
  });

  it('splits the train wait into even spacing plus bunching', () => {
    const h = a.headway!;
    expect(h.wait).toBeGreaterThanOrEqual(h.evenWait - 1e-9);
    expect(h.bunchShare).toBeGreaterThanOrEqual(0);
    expect(h.bunchShare).toBeLessThan(1);
    expect(a.takeaway.length).toBeGreaterThan(20);
  });

  it('finds a hindsight purchase that saves riders', () => {
    const gen = counterfactuals(level, state, gameSeed(level, 0), sim);
    let r = gen.next();
    while (!r.done) r = gen.next();
    expect(r.value).not.toBeNull();
    expect(r.value!.saved).toBeGreaterThan(0);
  });
});

describe('professor solutions', () => {
  it('cover every level and win it', () => {
    const sol = solutions as unknown as Record<string, { won: boolean; waves: { lostPct: number }[] }>;
    for (const l of LEVELS) {
      expect(sol[l.id], l.id).toBeDefined();
      expect(sol[l.id].won, l.id).toBe(true);
      expect(sol[l.id].waves.length).toBe(l.waves.length);
    }
  });
});
