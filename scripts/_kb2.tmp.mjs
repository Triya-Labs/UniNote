import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
await page.goto('http://localhost:5174/', { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
await page.evaluate(() => { const p = window.__app.vaultPages().find((p) => p.title.startsWith('Welcome')); window.__app.navigate({ name: 'page', pageId: p.id }); });
await page.waitForTimeout(800);
await page.evaluate(() => { window.__log = []; document.addEventListener('focusin', (e) => window.__log.push('in:' + e.target.tagName + '.' + (e.target.className || '').toString().slice(0, 30)), true); document.addEventListener('focusout', (e) => window.__log.push('out:' + e.target.tagName + '.' + (e.target.className || '').toString().slice(0, 30)), true); });
await page.click('[data-type="text"] .rt-view');
await page.waitForTimeout(200);
await page.keyboard.press('Control+/');
for (const t of [0, 50, 300]) { await page.waitForTimeout(t); console.log(t, await page.evaluate(() => document.activeElement?.tagName + '.' + document.activeElement?.className + ' | ' + window.__log.join(' , '))); }
await browser.close();
