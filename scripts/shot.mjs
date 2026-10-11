// Usage: node scripts/shot.mjs <url> <out.png> [width] [height] [actions-json]
import { chromium } from 'playwright';
const [url, out, w = '1440', h = '900', actions = '[]'] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' }).catch(() => chromium.launch());
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
for (const a of JSON.parse(actions)) {
  if (a.click) await page.click(a.click, { timeout: 4000 }).catch((e) => errors.push('click failed ' + a.click + ' ' + e.message.split('\n')[0]));
  if (a.type) await page.keyboard.type(a.type, { delay: 15 });
  if (a.press) await page.keyboard.press(a.press);
  if (a.wait) await page.waitForTimeout(a.wait);
  if (a.eval) console.log('eval:', JSON.stringify(await page.evaluate(a.eval)));
  if (a.shot) await page.screenshot({ path: a.shot });
}
await page.waitForTimeout(400);
await page.screenshot({ path: out });
console.log(errors.length ? errors.join('\n') : 'no errors');
await browser.close();
