// Takes review screenshots of every screen at 1280x720 and 1920x1080.
//   npm run shots            (starts its own dev server)
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { mkdirSync } from 'node:fs';

const out = 'shots';
mkdirSync(out, { recursive: true });
const server = await createServer({ server: { port: 5199, strictPort: true }, logLevel: 'error' });
await server.listen();
const base = 'http://localhost:5199/';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--enable-webgl', '--ignore-gpu-blocklist'] });

type Shot = { name: string; url: string; wait?: number; act?: string; pre?: string };
const shots: Shot[] = [
  { name: 'lab', url: '?lab', wait: 2500 },
  { name: 'title', url: '', wait: 3500 },
  { name: 'levels', url: '?levels', wait: 1500 },
  { name: 'build', url: '?level=01-shuttle&wave=1', wait: 1800, act: `__hw.select({kind:'station', idx:1})` },
  { name: 'wave', url: '?level=01-shuttle&wave=1', wait: 600, act: `__hw.startWave(); __hw.fastForward(1080); __hw.select({kind:'line', idx:0})` },
  { name: 'wave-burst', url: '?level=01-shuttle&wave=2', wait: 600, act: `__hw.startWave(); __hw.fastForward(1020); __hw.select({kind:'station', idx:0})` },
  { name: 'settings', url: '?settings', wait: 1200 },
  { name: 'dispatch', url: '?level=02-l&wave=1', wait: 800, act: `__hw.startWave(); __hw.fastForward(700); __hw.select({kind:'train', id: __hw.sim.trains.find(t => t.state === 4).id})` },
  { name: 'unlocked', url: '?levels', wait: 1500, pre: `localStorage.setItem('headway.progress.v1', JSON.stringify({unlocked: 6, stars: {'01-shuttle': 3, '02-l': 2}, current: null}))` },
  { name: 'l2-wave', url: '?level=02-l&wave=0', wait: 600, act: `__hw.startWave(); __hw.fastForward(900); __hw.select({kind:'station', idx:5})` },
  { name: 'l3-wave', url: '?level=03-7&wave=0', wait: 600, act: `__hw.buyFor('express','7'); __hw.startWave(); __hw.fastForward(900); __hw.select({kind:'line', idx:0})` },
  { name: 'l3-closure', url: '?level=03-7&wave=3', wait: 600, act: `__hw.buyFor('bus','all'); __hw.startWave(); __hw.fastForward(900)` },
  { name: 'l4-wave', url: '?level=04-tsq&wave=2', wait: 600, act: `__hw.startWave(); __hw.fastForward(900); __hw.select({kind:'station', idx:2})` },
  { name: 'l5-build', url: '?level=05-qbl&wave=0', wait: 1500, act: `__hw.select({kind:'line', idx:0})` },
  { name: 'l6-build', url: '?level=06-system&wave=3', wait: 1500 },
  { name: 'l6-wave', url: '?level=06-system&wave=3', wait: 600, act: `__hw.startWave(); __hw.fastForward(1200); __hw.select({kind:'line', idx:2})` },
  { name: 'report', url: '?level=03-7&wave=0', wait: 5000, act: `__hw.startWave(); __hw.fastForward(4000)` },
  { name: 'prof-title', url: '', wait: 2500, act: `__title.showProfessor()` },
  { name: 'prof-title-on', url: '', wait: 2500, act: `__title.showProfessor()`, pre: `localStorage.setItem('headway.professor.v1', '51766baac59d21ec63d0ac27a5f3d46d75814385a96b98759a5fd583b4c5248e')` },
  { name: 'prof-levels', url: '?levels', wait: 1500, pre: `localStorage.setItem('headway.professor.v1', '51766baac59d21ec63d0ac27a5f3d46d75814385a96b98759a5fd583b4c5248e'); localStorage.removeItem('headway.progress.v1')` },
  { name: 'prof-solution', url: '?levels', wait: 1500, act: `__ls.showSolution('04-tsq')`, pre: `localStorage.setItem('headway.professor.v1', '51766baac59d21ec63d0ac27a5f3d46d75814385a96b98759a5fd583b4c5248e')` },
  { name: 'prof-build', url: '?level=05-qbl&wave=0', wait: 1500, pre: `localStorage.setItem('headway.professor.v1', '51766baac59d21ec63d0ac27a5f3d46d75814385a96b98759a5fd583b4c5248e')` },
  { name: 'l5-wave', url: '?level=05-qbl&wave=1', wait: 600, act: `__hw.startWave(); __hw.fastForward(1000)` },
];
const only = process.argv[2];
for (const [w, h] of [[1920, 1080], [1280, 720]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });
  for (const s of shots) {
    if (only && !s.name.startsWith(only)) continue;
    if (s.pre) {
      await page.goto(base);
      await page.evaluate(s.pre);
    }
    await page.goto(base + s.url);
    await page.waitForTimeout(1200);
    if (s.act) {
      await page.evaluate(s.act);
    }
    await page.waitForTimeout(s.wait ?? 1000);
    await page.screenshot({ path: `${out}/${s.name}-${w}.png` });
    if (s.pre) await page.evaluate(`localStorage.removeItem('headway.professor.v1')`);
  }
  await page.close();
}
await browser.close();
await server.close();
console.log('saved to', out);
