// Plays level 1 end to end in a real browser through the testing hooks and fails on any page error.
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const server = await createServer({ server: { port: 5198, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const lvl = process.argv[2] ?? '01-shuttle';
await page.goto(`http://localhost:5198/?level=${lvl}`);
await page.waitForTimeout(1500);
const phase = () => page.evaluate('__hw.phase');
for (let w = 0; w < 4; w++) {
  // buy something sensible each build phase through the real UI path
  // strings, not functions: the tsx transform would inject helpers the page lacks
  if (w === 1) await page.evaluate(`__hw.buyFor('turnstiles', '901'); __hw.buyFor('trains', 'S')`);
  if (w === 2) await page.evaluate(`__hw.buyFor('turnstiles', '902'); __hw.buyFor('turnstiles', '902')`);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  // run part of the wave in real time at 4x, then jump to the end
  await page.keyboard.press('3');
  await page.waitForTimeout(2500);
  await page.evaluate('__hw.fastForward(99999)');
  await page.waitForTimeout(800);
  const p = await phase();
  console.log(`wave ${w + 1}: phase after end = ${p}`);
  await page.screenshot({ path: `shots/smoke-w${w + 1}.png` });
  if (p === 'end') break;
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
}
await page.screenshot({ path: 'shots/smoke-end.png' });
console.log('errors:', errors.length ? errors : 'none');
await browser.close();
await server.close();
process.exit(errors.length ? 1 : 0);
