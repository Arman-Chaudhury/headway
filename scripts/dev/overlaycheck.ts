// Opens the Solution overlay, clicks the Wave 2 tab, then Close; then checks the report's Next wave button.
import { chromium } from '@playwright/test';
const base = process.argv[2] ?? 'http://localhost:5173/';
const H = '51766baac59d21ec63d0ac27a5f3d46d75814385a96b98759a5fd583b4c5248e';
const b = await chromium.launch({ args: ['--use-gl=angle', '--enable-webgl', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await p.goto(base); await p.evaluate(`localStorage.setItem('headway.professor.v1', '${H}')`);
await p.goto(base + '?levels'); await p.waitForTimeout(2000);
// Solution button on the Level 1 card: card x 80, y 200, button at (cw-470, ch-88) size 200x58
await p.mouse.click(80 + 90 + 100, 200 + 252 + 29); await p.waitForTimeout(900);
console.log('overlay open:', await p.evaluate(`!!__ls.overlay`));
// Wave 2 tab: panel at (W/2-750, H/2-460), tab 2 at content (300, 128) size 230x64
await p.mouse.click(210 + 300 + 115, 80 + 128 + 32); await p.waitForTimeout(500);
console.log('wave 2 shown:', await p.evaluate(`__ls.children.list.some(o => o.list && JSON.stringify(o.list.map(x => x.text||'')).includes('WAVE 2'))`) || await p.evaluate(`(() => { const t=[]; const walk=(c)=>{(c.list||[]).forEach(x=>{ if (x.text) t.push(x.text); walk(x);});}; walk(__ls.overlay); return t.some(s=>s.startsWith('WAVE 2  ')); })()`));
// Close: content (pw-300, ph-100) size 250x70
await p.mouse.click(210 + 1200 + 125, 80 + 820 + 35); await p.waitForTimeout(500);
console.log('overlay closed:', await p.evaluate(`!__ls.overlay`));
await p.mouse.click(80 + 310 + 105, 200 + 252 + 29); await p.waitForTimeout(1500);
console.log('run line works:', await p.evaluate(`!__ls.scene.isActive()`));
if (process.argv[3]) await p.screenshot({ path: process.argv[3] });
await b.close();
