// Performance probe for a large vault (docs/GAP_ANALYSIS.md §2, D-1/D-5): 1 500 pages, reload-to-ready, typing latency,
// context tabs, plot page, search palette, heap. Dev server only — it drives the app through window.__app, which main.tsx
// exposes only in DEV (a production preview has no hook; its numbers would be better but cannot be scripted this way).
//
// Usage: CHROMIUM=/path/to/chrome URL=http://localhost:5180/ node scripts/perf.mjs      (PAGES=1500 RUNS=2 to override)
import { chromium } from 'playwright';

const URL = process.env.URL ?? 'http://localhost:5173/';
const N = +(process.env.PAGES ?? 1500);
const RUNS = +(process.env.RUNS ?? 2);
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 300)); });

const r = {}; // results
const ms = (x) => Math.round(x);
const ready = () => page.waitForFunction(() => window.__store?.getState().ready && document.querySelector('.page, .page-missing, .view'), null, { polling: 'raf', timeout: 120_000 });
const settle = () => page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
const heap = () => page.evaluate(() => Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576));

await page.goto(URL, { waitUntil: 'networkidle' });
await ready();
r.heapBaselineMB = await heap();

// ------------------------------------------------------------------ build the vault
// Shape (GAP_ANALYSIS §2): N pages × [text, calc (3 lines), text]; every page links to another ([[…]]) and every
// tenth page borrows a quantity (@Page.name), so the backlinks and Quantities "used by" paths have real work to do.
const ids = await page.evaluate(async (N) => {
  const app = window.__app;
  const { makeBlock } = await import('/src/blocks/defaults.ts');
  const t0 = performance.now();
  const nbId = app.createNotebook('Perf vault', '⏱️');
  const title = (i) => `Perf ${String(i).padStart(4, '0')}`;
  const pageIds = [];
  for (let i = 0; i < N; i++) {
    const q = 10 + (i % 37), dp = 1 + (i % 9) * 0.5;
    const borrow = i % 10 === 9 ? `\nP_ref = @${title(i - 1)}.P * 1.1` : '';
    const blocks = [
      makeBlock('text', { text: `Pump skid ${i}: pressure drop across the strainer at design flow. See [[${title((i + 7) % N)}]] and the data sheet for the rated head. Cavitation margin checked at 35 °C.`, variant: 'p' }),
      makeBlock('calc', { source: `Q = ${q} L/s\ndp = ${dp} bar\nP = Q * dp -> kW${borrow}` }),
      makeBlock('text', { text: `Result reviewed with the client; the ${i % 3 === 0 ? 'bronze' : 'duplex'} impeller is kept. Next: vibration survey on skid ${i + 1}.`, variant: 'p' })
    ];
    pageIds.push(app.createPage({ notebookId: nbId, title: title(i), kind: 'calc', blocks }));
  }
  // one page with a 60-row table and a line plot of it, for the plot typing test
  const cx = 'cx1', cy = 'cy1', cz = 'cz1';
  const rows = Array.from({ length: 60 }, (_, k) => ({ id: 'r' + k, cells: { [cx]: String(k * 5), [cy]: (20 + 30 * Math.sin(k / 6)).toFixed(2), [cz]: (0.4 * k + 3).toFixed(1) } }));
  const table = makeBlock('table', { title: 'Test run', columns: [{ id: cx, name: 't', type: 'number', unit: 's' }, { id: cy, name: 'T_out', type: 'number', unit: 'degC' }, { id: cz, name: 'p', type: 'number', unit: 'bar' }], rows });
  const plot = makeBlock('plot', { mode: 'table', tableBlockId: table.id, x: cx, series: [{ y: cy }, { y: cz }], chart: 'line', title: 'Test run' });
  const plotPage = app.createPage({ notebookId: nbId, title: 'Perf plot', kind: 'free', blocks: [makeBlock('text', { text: 'Notes on the run.', variant: 'p' }), table, plot] });
  const built = performance.now() - t0;
  const f0 = performance.now();
  await app.flush();
  return { nbId, first: pageIds[1], mid: pageIds[Math.floor(N / 2)], plotPage, built, flushed: performance.now() - f0 };
}, N);
r.buildMs = ms(ids.built);
r.flushMs = ms(ids.flushed);
// open a perf page so the reload lands on it (lastPage), as a real session would
await page.evaluate((id) => window.__app.navigate({ name: 'page', pageId: id }), ids.mid);
await settle();
await page.evaluate(() => window.__app.flush());
await page.waitForTimeout(400);

// ------------------------------------------------------------------ reload-to-ready
r.reloadMs = [];
r.firstPaintMs = [];
for (let i = 0; i < RUNS; i++) {
  await page.reload({ waitUntil: 'commit' });
  await ready();
  const t = await page.evaluate(() => ({ ready: performance.now(), paint: performance.getEntriesByType('paint').find((e) => e.name === 'first-contentful-paint')?.startTime ?? 0 }));
  r.reloadMs.push(ms(t.ready));
  r.firstPaintMs.push(ms(t.paint));
  await page.waitForTimeout(1200); // let idle work (storage estimate, index warming) finish before the next run
}
r.heapAfterLoadMB = await heap();

// ------------------------------------------------------------------ typing
const typeInto = async (keys, text) => {
  await page.click('[data-type="text"] .rt-view');
  await page.waitForTimeout(150);
  await page.keyboard.press('End');
  const t0 = performance.now();
  await page.keyboard.type(text.slice(0, keys), { delay: 0 });
  const wall = performance.now() - t0;
  await settle();
  return wall;
};
const LOREM = ' the strainer dp was re-read after the bypass closed and the pump settled at duty point ok';
await page.evaluate((id) => window.__app.navigate({ name: 'page', pageId: id }), ids.mid);
await settle();
await page.evaluate(() => window.__app.setUI({ contextOpen: false }));
await settle();
await typeInto(5, LOREM); // warm up (JIT, fonts)
r.type40Ms = ms(await typeInto(40, LOREM));

// context tabs: open cold, then type with each open
const openTab = (tab) => page.evaluate(async (tab) => {
  const t0 = performance.now();
  window.__app.setUI({ contextOpen: true, contextTab: tab });
  await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
  return performance.now() - t0;
}, tab);
await page.evaluate(() => window.__app.setUI({ contextOpen: true, contextTab: 'outline' }));
await settle();
r.openQuantitiesMs = ms(await openTab('quantities'));
r.type20QuantitiesOpenMs = ms(await typeInto(20, LOREM));
r.openLinksMs = ms(await openTab('links'));
r.type20LinksOpenMs = ms(await typeInto(20, LOREM));
await page.evaluate(() => window.__app.setUI({ contextOpen: false }));
await settle();

// plot page
await page.evaluate((id) => window.__app.navigate({ name: 'page', pageId: id }), ids.plotPage);
await page.waitForSelector('.pl-svg', { timeout: 20_000 });
await settle();
r.type20PlotMs = ms(await typeInto(20, LOREM));

// search palette
await page.keyboard.press('Escape');
await page.keyboard.press('Control+k');
await page.waitForSelector('.sp-input', { timeout: 10_000 });
await page.waitForTimeout(200);
{
  const t0 = performance.now();
  await page.keyboard.type('cavitation margin', { delay: 0 });
  r.searchTypeMs = ms(performance.now() - t0);
  await settle();
  await page.keyboard.press('Control+a');
  const t1 = performance.now();
  await page.keyboard.type('> 10 bar', { delay: 0 });
  r.searchUnitsMs = ms(performance.now() - t1);
  await settle();
  await page.keyboard.press('Escape');
}
r.heapEndMB = await heap();

// ------------------------------------------------------------------ clean up
await page.evaluate(async (nbId) => { await window.__app.deleteNotebook(nbId); await window.__app.flush(); }, ids.nbId);
await page.waitForTimeout(500);
r.pagesLeft = await page.evaluate(() => window.__app.vaultPages().length);

console.log(JSON.stringify({ url: URL, pages: N, ...r }, null, 1));
console.log(errors.length ? 'ERRORS:\n' + [...new Set(errors)].join('\n') : 'no errors');
await browser.close();
