// Clicks each corner and the center of the title Play button and reports which ones fire.
import { chromium } from '@playwright/test';
const base = process.argv[2] ?? 'http://localhost:5173/';
const b = await chromium.launch({ args: ['--use-gl=angle', '--enable-webgl', '--ignore-gpu-blocklist'] }); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
// Play button: x 770..1150, y 600..672 at 1920x1080
const pts: [string, number, number][] = [['top-left', 778, 606], ['top-right', 1142, 606], ['center', 960, 636], ['bottom-left', 778, 666], ['bottom-right', 1142, 666]];
for (const [name, x, y] of pts) {
  await p.goto(base); await p.waitForTimeout(2200);
  await p.mouse.click(x, y); await p.waitForTimeout(700);
  const left = await p.evaluate(`!__title.scene.isActive()`);
  console.log(name.padEnd(13), left ? 'fires' : 'DEAD');
}
await b.close();
