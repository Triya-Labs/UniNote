// Keyboard / a11y checks (spec §11): Ctrl+/ sheet while typing, block keys on a non-text shell, Tab indent, MathML, sidebar and palette focus.
// Usage: CHROMIUM=/path/to/chrome node scripts/qa-keyboard.mjs   (dev server on '+(process.env.URL ?? 'http://localhost:5173/')+')
import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 300)); });
const ok = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); if (!cond) process.exitCode = 1; };

await page.goto(''+(process.env.URL ?? 'http://localhost:5173/')+'', { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
const welcome = await page.evaluate(() => { const p = window.__app.vaultPages().find((p) => p.title.startsWith('Welcome')); window.__app.navigate({ name: 'page', pageId: p.id }); return p.id; });
await page.waitForTimeout(800);

// 1. Focus a text block (click its view → textarea), press Control+/ → sheet opens and reports the text block type.
await page.click('[data-type="text"] .rt-view');
await page.waitForTimeout(200);
ok('text block textarea focused', await page.evaluate(() => document.activeElement?.tagName === 'TEXTAREA'));
await page.keyboard.press('Control+/');
await page.waitForTimeout(300);
const sheet = await page.evaluate(() => { const m = document.querySelector('.modal'); return m ? { title: m.querySelector('h2')?.textContent, note: m.querySelector('.modal-body p')?.textContent ?? '' } : null; });
ok('Ctrl+/ opens the shortcut sheet while typing', !!sheet && sheet.title === 'Keyboard shortcuts', JSON.stringify(sheet));
ok('sheet reports the focused block type', !!sheet && sheet.note.includes('text block'), sheet?.note);
ok('focus is inside the sheet', await page.evaluate(() => !!document.activeElement?.closest('.modal')));
await page.screenshot({ path: '/tmp/qa-kb/kb-sheet.png' });
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
ok('Escape closes the sheet', await page.evaluate(() => !document.querySelector('.modal')));
ok('focus returns to the text block', await page.evaluate(() => !!document.activeElement?.closest('[data-type="text"]')), await page.evaluate(() => document.activeElement?.tagName + '.' + document.activeElement?.className));

// 2. Alt+ArrowDown on a non-text block shell (callout) moves it one down.
const before = await page.evaluate((id) => window.__app.useStore.getState().pages[id].blocks.map((b) => b.id), welcome);
const calloutId = await page.evaluate(() => document.querySelector('[data-type="callout"]').dataset.block);
await page.focus(`[data-block="${calloutId}"]`);
ok('callout shell takes focus', await page.evaluate((id) => document.activeElement?.dataset.block === id, calloutId));
await page.keyboard.press('Alt+ArrowDown');
await page.waitForTimeout(300);
const after = await page.evaluate((id) => window.__app.useStore.getState().pages[id].blocks.map((b) => b.id), welcome);
ok('Alt+ArrowDown moves the callout down', after.indexOf(calloutId) === before.indexOf(calloutId) + 1, `${before.indexOf(calloutId)} → ${after.indexOf(calloutId)}`);
ok('shell keeps focus after the move', await page.evaluate((id) => document.activeElement?.dataset.block === id, calloutId));
await page.keyboard.press('Alt+ArrowUp');
await page.waitForTimeout(300);
const back = await page.evaluate((id) => window.__app.useStore.getState().pages[id].blocks.map((b) => b.id), welcome);
ok('Alt+ArrowUp moves it back', back.join() === before.join());

// Ctrl+D duplicates, Delete on the shell removes the copy.
await page.keyboard.press('Control+d');
await page.waitForTimeout(300);
const dup = await page.evaluate((id) => window.__app.useStore.getState().pages[id].blocks, welcome);
ok('Ctrl+D duplicates the block', dup.length === before.length + 1 && dup[before.indexOf(calloutId) + 1].type === 'callout', `${before.length} → ${dup.length}`);
const copyId = dup[before.indexOf(calloutId) + 1].id;
await page.focus(`[data-block="${copyId}"]`);
await page.keyboard.press('Delete');
await page.waitForTimeout(300);
const del = await page.evaluate((id) => window.__app.useStore.getState().pages[id].blocks.map((b) => b.id), welcome);
ok('Delete on the shell removes the block', del.join() === before.join());
ok('focus lands on a block after delete', await page.evaluate(() => !!document.activeElement?.closest('[data-block]')), await page.evaluate(() => document.activeElement?.tagName));

// Alt+ArrowDown in a text textarea must move exactly once (TextBlock handles it, shell skips).
await page.click('[data-type="text"] .rt-view');
await page.waitForTimeout(200);
const tId = await page.evaluate(() => document.activeElement?.closest('[data-block]')?.dataset.block);
const b0 = await page.evaluate((id) => window.__app.useStore.getState().pages[id].blocks.map((b) => b.id), welcome);
await page.keyboard.press('Alt+ArrowDown');
await page.waitForTimeout(300);
const b1 = await page.evaluate((id) => window.__app.useStore.getState().pages[id].blocks.map((b) => b.id), welcome);
ok('Alt+ArrowDown in a text block moves exactly one step', b1.indexOf(tId) === b0.indexOf(tId) + 1, `${b0.indexOf(tId)} → ${b1.indexOf(tId)}`);
await page.keyboard.press('Alt+ArrowUp');
await page.waitForTimeout(200);

// Tab indents a paragraph; Shift+Tab outdents.
await page.keyboard.press('Tab');
await page.waitForTimeout(200);
const ind = await page.evaluate(({ id, b }) => window.__app.useStore.getState().pages[id].blocks.find((x) => x.id === b).data.indent, { id: welcome, b: tId });
ok('Tab indents a paragraph', ind === 1, 'indent=' + ind);
await page.keyboard.press('Shift+Tab');
await page.waitForTimeout(200);
const ind2 = await page.evaluate(({ id, b }) => window.__app.useStore.getState().pages[id].blocks.find((x) => x.id === b).data.indent, { id: welcome, b: tId });
ok('Shift+Tab outdents', ind2 === 0, 'indent=' + ind2);

// 3. MathML copy for screen readers on a page with an equation.
await page.keyboard.press('Escape');
ok('.katex-mathml exists on an equation page', await page.evaluate(() => !!document.querySelector('.katex-mathml')));
ok('calc rows carry aria-labels', await page.evaluate(() => { const p = window.__app.vaultPages().find((p) => p.blocks.some((b) => b.type === 'calc')); if (!p) return 'no calc page'; window.__app.navigate({ name: 'page', pageId: p.id }); return true; }));
await page.waitForTimeout(800);
const labels = await page.evaluate(() => Array.from(document.querySelectorAll('.cx-row[aria-label]')).map((e) => e.getAttribute('aria-label')).slice(0, 4));
ok('calc row aria-labels read as words', labels.length > 0 && labels.every((l) => / equals |: OK|: NOT OK|: error/.test(l)), JSON.stringify(labels));

// 4. Sidebar notebook row keys: Enter opens the overview, Space folds.
await page.focus('.nb-title');
await page.keyboard.press(' ');
await page.waitForTimeout(200);
const folded = await page.evaluate(() => document.activeElement?.getAttribute('aria-expanded'));
await page.keyboard.press('ArrowRight');
await page.waitForTimeout(200);
const unfolded = await page.evaluate(() => document.activeElement?.getAttribute('aria-expanded'));
ok('Space collapses / ArrowRight expands the notebook', folded === 'false' && unfolded === 'true', `${folded} → ${unfolded}`);
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
ok('Enter opens the notebook overview', await page.evaluate(() => window.__app.useStore.getState().ui.route.name === 'notebook'));

// 5. Search palette focus trap: Tab cycles inside, Escape restores.
await page.keyboard.press('Control+k');
await page.waitForTimeout(300);
ok('search input focused', await page.evaluate(() => document.activeElement?.classList.contains('sp-input')));
for (let i = 0; i < 25; i++) await page.keyboard.press('Tab');
ok('Tab stays inside the palette', await page.evaluate(() => !!document.activeElement?.closest('.sp')), await page.evaluate(() => document.activeElement?.className));
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
ok('palette closed', await page.evaluate(() => !document.querySelector('.sp')));

console.log(errors.length ? 'ERRORS:\n' + [...new Set(errors)].join('\n') : 'no page errors');
await browser.close();
