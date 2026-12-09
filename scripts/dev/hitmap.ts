// Maps which points over the title Play button respond, by asking Phaser directly.
import { chromium } from '@playwright/test';
const base = process.argv[2] ?? 'http://localhost:5173/';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
await p.goto(base); await p.waitForTimeout(2500);
const rows: string[] = [];
for (let y = 560; y <= 720; y += 16) {
  let row = String(y).padStart(4) + ' ';
  for (let x = 700; x <= 1220; x += 20) {
    const hit = await p.evaluate(`(() => { const s = __title; const ptr = s.input.activePointer; ptr.x = ${x}; ptr.y = ${y}; ptr.worldX = ${x}; ptr.worldY = ${y}; const objs = s.input.manager.hitTest(ptr, s.input._list, s.cameras.main); return objs.some(o => o.constructor && o.bw === 380) ? 1 : 0; })()`);
    row += hit ? '#' : '.';
  }
  rows.push(row);
}
console.log('x from 700 to 1220 step 20; button drawn at x 770..1150, y 600..672');
console.log(rows.join('\n'));
await b.close();
