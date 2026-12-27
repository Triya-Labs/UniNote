// Visit every route + seeded page; collect errors and screenshots.
import { chromium } from 'playwright';
const [base, outDir, w = '1440', h = '960'] = process.argv.slice(2);
// CHROMIUM overrides the browser binary (e.g. a preinstalled build); otherwise Playwright's own download is used.
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const page = await browser.newPage({ viewport: { width: +w, height: +h } });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 300)); });
await page.goto(base, { waitUntil: 'networkidle' });
await page.waitForTimeout(1000);
const nav = (route) => page.evaluate((r) => window.__nav(r), route);
await page.evaluate(() => { window.__nav = (r) => window.__app.navigate(r); });
const pages = await page.evaluate(() => window.__app.vaultPages().map((p) => [p.id, p.title]));
let i = 0;
for (const [id, title] of pages) {
  await nav({ name: 'page', pageId: id });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${outDir}/p${i++}-${title.replace(/[^a-z0-9]+/gi, '_').slice(0, 30)}.png`, fullPage: false });
}
for (const r of [{ name: 'library' }, { name: 'scratch' }, { name: 'register' }, { name: 'actions' }, { name: 'settings' }, { name: 'study' }, { name: 'templates' }, { name: 'trash' }, { name: 'day', date: new Date().toISOString().slice(0, 10) }]) {
  await nav(r);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${outDir}/r-${r.name}.png` });
}
await page.keyboard.press('Control+k'); await page.waitForTimeout(300);
await page.keyboard.type('> 10 bar'); await page.waitForTimeout(500);
await page.screenshot({ path: `${outDir}/search-units.png` });
await page.keyboard.press('Control+a'); await page.keyboard.type('cavitation'); await page.waitForTimeout(500);
await page.screenshot({ path: `${outDir}/search-words.png` });
await page.keyboard.press('Escape');
await page.evaluate(() => window.__app.setUI({ captureOpen: true }));
await page.waitForTimeout(600);
await page.screenshot({ path: `${outDir}/capture.png` });
console.log(errors.length ? [...new Set(errors)].join('\n') : 'no errors');
await browser.close();
