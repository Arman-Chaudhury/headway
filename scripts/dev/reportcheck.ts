// Plays a wave to the report, clicks Next wave with the mouse, then clicks Start wave.
import { chromium } from '@playwright/test';
const base = process.argv[2] ?? 'http://localhost:5173/';
const b = await chromium.launch({ args: ['--use-gl=angle', '--enable-webgl', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
const errs: string[] = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(base + '?level=03-7&wave=0'); await p.waitForTimeout(2000);
await p.evaluate(`__hw.startWave(); __hw.fastForward(4000)`); await p.waitForTimeout(2500);
console.log('phase:', await p.evaluate(`__hw.phase`));
await p.mouse.click(1610, 938); await p.waitForTimeout(1200);
console.log('after Next wave:', await p.evaluate(`__hw.phase`), 'wave', await p.evaluate(`__hw.state.wave + 1`));
await p.mouse.click(1904 - 340 + 150 - 16, 1080 - 196 + 56 + 48); await p.waitForTimeout(800);
console.log('after Start wave:', await p.evaluate(`__hw.phase`));
console.log('errors:', errs.length ? errs : 'none');
await b.close();
