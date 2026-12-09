// End-to-end: open the menu, press P, type a wrong then the right code, check the level select.
import { chromium } from '@playwright/test';
const base = process.argv[2] ?? 'http://localhost:5173/';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
const errs: string[] = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(base); await p.waitForTimeout(2500);
await p.mouse.click(300, 300); await p.keyboard.press('p'); await p.waitForTimeout(600);
await p.keyboard.type('wrongpass'); await p.keyboard.press('Enter'); await p.waitForTimeout(600);
console.log('scene after wrong Enter:', await p.evaluate(`__title.scene.isActive() ? 'title' : 'other'`), 'key:', await p.evaluate(`localStorage.getItem('headway.professor.v1')`));
await p.mouse.click(1406, 824); await p.keyboard.type('381brown'); await p.keyboard.press('Enter'); await p.waitForTimeout(800);
console.log('unlocked:', !!(await p.evaluate(`localStorage.getItem('headway.professor.v1')`)));
await p.screenshot({ path: process.argv[3] });
console.log('errors:', errs.length ? errs : 'none'); await b.close();
