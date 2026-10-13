import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
const errs = [];
page.on('pageerror', e => errs.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 200)); });
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__store?.getState().ready);

const b7 = await page.evaluate(async () => {
  const app = window.__app; const def = await import('/src/blocks/defaults.ts');
  const nb = app.systemNotebook('scratch').id;
  const t1 = def.txt('above'), sig = def.makeBlock('stamp', { kind: 'signature', at: Date.now(), by: 'Me' }), t2 = def.txt('below');
  const pid = app.createPage({ notebookId: nb, title: 'sig', blocks: [t1, sig, t2] });
  const order = () => app.useStore.getState().pages[pid].blocks.map(b => b.id);
  app.moveBlock(pid, t2.id, 0); const movedAbove = order()[0] === t2.id;
  app.moveBlock(pid, t1.id, 2); const movedLocked = order()[2] === t1.id;
  const n0 = order().length; app.insertBlock(pid, t1.id, 'text', undefined, { focus: false }); const insertedAbove = order().length > n0;
  app.duplicateBlock(pid, t1.id); const dupLocked = order().length > n0;
  app.insertBlock(pid, t2.id, 'text', undefined, { focus: false }); const insertedBelow = order().length === n0 + 1;
  app.trashPage(pid);
  return { movedAbove, movedLocked, insertedAbove, dupLocked, insertedBelow };
});
console.log('B-7 locks (only insertedBelow should be true):', JSON.stringify(b7));

const b11 = await page.evaluate(async () => {
  const tb = await import('/src/blocks/data/TableBlock.tsx');
  const prev = { columns: [
    { id: 'c1', name: 'T_in', type: 'number', unit: 'degC' }, { id: 'c2', name: 'T_out', type: 'number', unit: 'degC' },
    { id: 'c3', name: 'dT', type: 'formula', formula: 'T_out - T_in', unit: 'K', total: 'avg' } ], rows: [] };
  const r = tb.importCSV('T_in,T_out\n20,65\n21,66', prev);
  return { cols: r.columns.map(c => [c.name, c.type, c.formula ?? '']), rows: r.rows.length, dTcells: r.rows.map(x => x.cells.c3 ?? null) };
});
console.log('B-11 import:', JSON.stringify(b11));

const d2 = await page.evaluate(async () => {
  const { downscaleImage } = await import('/src/util/image.ts');
  const c = document.createElement('canvas'); c.width = 4000; c.height = 3000;
  const ctx = c.getContext('2d'); for (let i = 0; i < 400; i++) { ctx.fillStyle = `hsl(${i * 7 % 360} 60% 50%)`; ctx.fillRect(Math.random() * 4000, Math.random() * 3000, 300, 300); }
  const big = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.97));
  const small = await downscaleImage(new File([big], 'IMG_0001.JPG', { type: 'image/jpeg' }));
  const bmp = await createImageBitmap(small);
  const png = await new Promise(res => c.toBlob(res, 'image/png'));
  const smallPng = await downscaleImage(new File([png], 'shot.png', { type: 'image/png' }));
  const tiny = new File([big.slice(0, 1000)], 'broken.heic', { type: 'image/heic' });
  const keep = await downscaleImage(tiny);
  return { bigKB: Math.round(big.size / 1024), smallKB: Math.round(small.size / 1024), dims: [bmp.width, bmp.height], name: small.name, pngType: smallPng.type, pngKB: Math.round(smallPng.size / 1024), undecodableKept: keep === tiny };
});
console.log('D-2 downscale:', JSON.stringify(d2));
console.log('B-16 nextRev:', await page.evaluate(() => [window.__app.nextRev('Z'), window.__app.nextRev('AZ')]));

const b15 = await page.evaluate(async () => {
  const app = window.__app; const def = await import('/src/blocks/defaults.ts'); const ex = await import('/src/features/export/html.tsx');
  return { exports: Object.keys(ex) };
});
console.log('B-15 html exports:', JSON.stringify(b15));
console.log('errors:', errs);
await browser.close();
