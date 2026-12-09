import { LEVELS } from '../../src/core/data';
import { newLevelState } from '../../src/core/level';
import { trialRun } from '../../src/core/solver';
for (const l of LEVELS) { const s = newLevelState(l); s.wave = l.waves.length - 1; const t = performance.now(); trialRun(l, s, 5); console.log(l.id, Math.round(performance.now() - t), 'ms'); }
