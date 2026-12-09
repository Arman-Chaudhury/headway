import { levelById } from '../../src/core/data';
import { gameSeed, newLevelState } from '../../src/core/level';
import { trialRun } from '../../src/core/solver';
const l = levelById(process.argv[2])!; const s = newLevelState(l);
for (let w = 0; w < l.waves.length; w++) { s.wave = w; const m = trialRun(l, s, gameSeed(l, w)).m; console.log(`w${w + 1} lost ${((m.lost / m.arrived) * 100).toFixed(1)}% closures ${m.closures}`); }
