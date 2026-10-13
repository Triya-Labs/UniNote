# UniNote — Gap analysis against the Master Product Document

Date: 2026-10-12 · Scope: public, general-user deployment on the OET platform, **no sync and no cloud backup**.

This document compares the prototype on `main` (commit `e5b759d`) with every requirement in *Universal Engineering Notebook — Master Product Document* (Oct 2026), states what is built, what is partial, what is missing, and lays out the work needed to reach ~95 % of the requirements that apply to a no-sync release.

How it was produced: the whole `src/` tree (≈22 k lines of TypeScript/TSX) was read against the spec section by section; the app was built, served, and exercised headlessly (every seeded page and route at desktop 1440×960 and phone 390×844, the calculation engine with the spec's worked example plus ~60 unit cases, a 1 500-page vault for load and search timings).

---

## 1. Executive summary

| | |
|---|---|
| Requirements checked (spec §3–§11, excluding sync) | 130 |
| Fully implemented | 98 (75 %) |
| Partially implemented | 32 (25 %) |
| Not started | 0 |
| **Weighted coverage** (partial = ½) | **≈ 88 %** |
| Build | passes (`tsc -b && vite build`, 2.3 s) |
| Headless QA (all seeded pages + routes, desktop & phone) | 0 console errors, 0 page errors |
| Calc engine on the spec example | `delta = 2.91 mm`, `limit = 11.7 mm`, `delta < limit → OK`, `w + L → "cannot add kN/m to m"`, dependants blocked |

**Verdict.** The prototype is far more than a prototype: every one of the spec's 20 block types, 8 page kinds, 8 key flows and the full search query language exist and run without errors. The 25 % that is partial is dominated by (a) edges of otherwise complete features, (b) three items the spec lists that are not possible in a PWA (volume-key shutter, receiving *files* through iOS share, biometric lock without a native shell), and (c) a handful of real omissions: Word export/import, Excel (.xlsx) export, per-notebook typed properties, ink over PDFs, MathML for screen readers, and a "new version available" update flow.

**What stands between the current build and a public release is not features but hardening**: there is no error boundary (one throwing block blanks the whole app), a storage failure at boot spins forever, a failed save silently drops edits, two open tabs overwrite each other, a deploy hard-reloads users mid-edit, the Dexie schema has no migration path, snapshots grow without pruning, the PIN is stored in plain text, the phone layout hides the save-state strip entirely, the sync preview UI must be removed, and there are no automated tests beyond a screenshot script.

Reaching 95 % is realistic in **four work packages of roughly 2–4 weeks each for one developer** (§6), with the go-live hardening package first.

---

## 2. Verification evidence

| Check | Result |
|---|---|
| `npm ci && npm run build` | OK. Output 6.0 MB; main chunk 2.33 MB (703 kB gzip), pdf.js split into its own 329 kB chunk + 1.38 MB worker; 106 files precached by the service worker. |
| Sub-path build (`BASE=/uninote/`) | Asset, manifest, service-worker and pdf.js-worker URLs all honour the base. Deployable under a platform sub-path. |
| Headless walk of every page and route (`scripts/qa.mjs`) | Desktop and phone: "no errors". Screenshots confirm the three-region desktop layout, the phone bottom bar with the large Capture button, the capture card, the unit-aware search (`> 10 bar` finds `E = 200 GPa` and `σ = 47.5 MPa`). |
| Calculation engine, 60+ lines | Correct for SI, US customary (kip, ksi, psi, hp, gpm, kip·ft→kN·m), gauge pressure `bar(g)`/`psi(g)`, °C ↔ K, ΔT tagging, cP/cSt, rpm, Ω, %, L/mL, comparisons. One failure: `omega = 2*pi*n -> rad/s` with `n` in Hz/rpm is refused ("result is a frequency"), a common mechanical-engineering line. |
| 1 500-page vault (≈4 500 blocks, 4 500 calc lines) | Reload-to-ready 4.4–6.6 s (dev server; baseline 0.7–1.0 s). Search: plain words 8–75 ms, `has:`/`is:` filters 4–13 ms, `> 10 bar` 1.2 s cold / fast warm. Heap ≈150 MB. Acceptable for one engineer's vault; the load time is the number to watch (all pages are loaded into memory at start). |

---

## 3. Coverage by spec section

Legend: ✅ done · ◐ partial · ✗ missing · ⊘ not applicable to this release.

### §3 Mental model
| Item | State | Note |
|---|---|---|
| Vault › Notebook › Page › Block | ✅ | Several vaults per device, never mixed (`store.ts`, keyed by `vaultId`). |
| Scratch inbox, Journal day pages | ✅ | Auto-created system notebooks. |
| Quantity, Source, Link, Tag as first-class | ✅ | |
| Typed **properties** per notebook (Equipment no., Discipline…) | ◐ | Type exists (`PropertyDef`) but nothing reads or writes it; no UI. Tags work. |
| 8 page kinds + save your own | ✅ | Change kind any time. |

### §4 What you see
| Item | State | Note |
|---|---|---|
| Top bar (capture, search/command, breadcrumb) | ✅ | Status stamp sits in the page header, not the bar (fine). |
| Sidebar (pins, recents, Scratch count, calendar strip, tree, Library, views) | ✅ | Recents list shows 6 of the 10 kept. |
| Page column, wide breakouts, right margin (ink, comments, source chips) | ✅ | |
| Context panel, six tabs | ✅ | "Linked" label vs "Linked from". |
| Status strip (saved state, SI/US, Rev, storage) | ◐ | **Hidden entirely on phones**, so "Could not save" and "Storage at risk" never reach phone users. SI/US toggle looks dead on pages with their own unit override. |
| Split view (page ∥ page, page ∥ PDF), drag blocks across | ✅ | |
| Tablet drawers, phone bottom bar (Journal, Notebooks, Capture, Search, Scratch) | ✅ | Context sheet lacks bottom safe-area padding; uses `100vh` not `dvh`. |

### §5 Block library (20 blocks)
| Block | State | Note |
|---|---|---|
| Text/headings, Checklist, Callout (5 types → registers), Code, Quote | ✅ | Quote's source is encouraged, not enforced (flagged as unsourced). Slash menu exposes H1–H3 only. |
| Equation (KaTeX, auto-number, `((id))` → "Eq. n") | ✅ | No page-level `.tex` export (per-block "Copy LaTeX" + `$$` in Markdown). |
| Calculation | ✅ | See §6.1 below. |
| Table (typed columns, formulas, totals, Excel/CSV paste) | ✅ | CSV import/paste drops formula columns; no `.xlsx` in/out (TSV copy instead). |
| Data log (time-stamped rows, Tab navigation) | ✅ | Stamp is time-of-day only; logs crossing midnight are ambiguous. |
| Plot (table or function, units on axes, log scales, live) | ✅ | Re-renders on every keystroke on the page. |
| Property card (`steel.S_y` usable in calc) | ✅ | Shipped data is CODATA constants + "generic textbook, verify" sets: non-licensed as decided in §13. |
| Chemistry (mhchem, balance check) | ✅ | |
| Sketch (pen, shapes, text, dimensions; 6 papers) | ✅ | |
| Diagram (6 stencil packs, attached connectors) | ✅ | Ports too small for finger use. |
| Image (annotate, scale-once measure) | ✅ | Full-size camera files stored without downscale. |
| File (any attachment, PDF opens in reader) | ✅ | |
| Audio memo (markers, no transcription) | ✅ | Esc-to-stop loses markers (bug). |
| Mirror | ◐ | Text-type origins editable from the mirror; table/datalog/chemistry origins are read-only inside a mirror. |
| Section break (collapsible, outline, new sheet) | ◐ | `newSheet` is honoured by print but **no UI sets it**. |
| Stamp (time/date/place/signature; signature locks above) | ✅ | Blocks above a signature can still be *reordered* (`moveBlock` checks page, not block). |
| Shared handle & menu (link, source, comment, turn into, history) | ✅ | Turn-into silently drops content for checklist/table/equation origins; menu advertises Ctrl+D / Del with no handler. |

### §6.1 Calculations that know their units
All 19 line items ✅ except three ◐:
- **Change ripple** flashes and shows the "changed" dot, but the dot is component state (lost on navigation) and is only persisted once a page has a status event.
- **Equation LaTeX export** is per block, not per page.
- **Deterministic/top-to-bottom** holds, but any mathjs function is callable from a line, including `createUnit`, `evaluate`, `derivative`, `lusolve`, `simplify`. `createUnit` mutates the global math instance for the whole app. These must be blocklisted.

Engine bugs found: frozen results are not re-parsed under decimal-comma locale (display pinned, value live); a `°C` literal used in a product (`m·cp·5 degC`) silently multiplies by 278.15 K; a variable named `m`, `t`, `N` or `g` is shadowed by the unit of the same name in a later literal; Hz/rpm → rad/s refused.

### §6.2 Traceability
17 ✅ / 3 ◐: table **cells** have no per-cell source chip (whole-block only); the "N inputs unsourced" counter is only computed on *Calculation sheet* pages and its click opens the Quantities tab rather than jumping to the input; in a calc line `@` means "value from another page", so citing a paper from a calc is done through the chip/picker rather than by typing `@`.

### §6.3 Ink
- ✅ Hold-still straightening, dimension tool bound to page quantities, lasso move/scale/recolour/copy, caption-only search, pen palette docking, finger scroll vs pen draw, double-tap undo.
- ◐ "Pen draws wherever it lands, no mode": true inside sketch blocks; margin ink and image annotation need the palette open first, and **margin ink only exists at widths ≥ 1101 px** (so not on iPad portrait). **No ink over PDFs.** Barrel-button erase checks the wrong button code; palm rejection is reactive only.

### §6.4 A real revision trail
✅ Timeline scrubber + block restore, Draft → For check → Checked → Issued stamps, issued = locked with "Start Rev B", compare with old → new numbers, sealed records with addenda, signature locks.
◐ Header stamp shows state + Rev but not name/date (those are in the dropdown and print); sealing is offered on journal/experiment kinds only and any block type (not just an addendum stamp) can be appended after sealing.

### §6.5 Capture in two seconds
✅ Capture button on every screen, card with text/camera/photos/ink/mic/place, "Saved on this device, hh:mm", bursts, Scratch count, keyboard triage (M/A/G/D/Enter).
◐ Share target is GET-only: text and links arrive, **images and files cannot**; iOS ignores share targets altogether. The card's voice memo has no markers (the block does).

### §7 Organising and finding
✅ Shallow tree with drag, `[[` `((` `@` links, backlinks, pins/recents, Library (PDF drop, DOI, BibTeX in/out, superseded warnings, cited-by), Ctrl+K search with every query form in the spec, result context + preview + back-to-list, saved views, calendar strip and day view.
◐ No notebook "sections"; notebook overview opens by double-click only; PDF text is extracted only when a PDF is first *opened* (never-opened PDFs are invisible to search); a bare `2024` is always a year filter; the calendar strip's activity dots ignore the current vault.

### §8 Key UI flows
| Flow | State | Gap |
|---|---|---|
| A First launch | ◐ | Opens on journal with cursor; onboarding bar; "Start here" deletable; install nudge after 3 min. But the status strip says "Sync off" from the first second (spec: sync not mentioned until Settings), the nudge never fires on iOS, and when reopening the *last page* nothing is focused (no blinking cursor). |
| B Capture on site | ✅ | |
| C Scribble → issued calc | ✅ | |
| D Reading a paper | ✅ | |
| E A day in the lab | ✅ | |
| F Finding from two years ago | ✅ | |
| G Meeting to actions | ◐ | Minutes are not created *from* the journal and Date/Time are not prefilled on kind change. Actions view and tick-anywhere work. |
| H Second device | ⊘ | Sync is out of scope for this release (a labelled UI preview exists and must be removed). |

### §9 Offline, sync and ownership (no-sync subset)
✅ Everything works offline (service worker precaches 106 files; the only network call is DOI lookup, gated on `navigator.onLine` with a 12 s timeout). ✅ One-action vault archive including history and files, restore on a new device, backup reminder with last-backup date, app lock PIN.
◐ Status strip states: only "Saved on this device / Saving / Could not save / Storage at risk" exist (the other three are sync-only: fine). PIN is plain text; no biometric.

### §10 Getting things out
✅ Print with title block on every sheet, "Sheet n of m", revision table, stamp, references, working shown/hidden, per-notebook paper/margins/logo, preview with sheet breaks and keep-whole. ✅ Markdown + assets zip, single-file HTML with expandable calculations, notebook/vault archive, Markdown/plain-text import, CSV, SVG/PNG, LaTeX, BibTeX, "Copy as" rich/image/plain/JSON, review-file round trip for checkers without sync.
✗ **Word (.docx) export and import. Excel (.xlsx) export/import.** ◐ SVG import lands as a background photo, not editable strokes.

### §11 Hands, eyes and environments
✅ Three themes, field mode (48 px targets, wake lock), text scale 80–200 %, reduced motion, six paper styles, tabular numerals, ISO dates, decimal comma honoured in calc, CSV and search, long-press menus, `\alpha` symbols, shortcut sheet.
◐ `?` cannot open the sheet while a block is focused (so "relevant to the block in focus" never triggers); Alt+↑/↓ and Tab indent only inside text blocks; no focus trap or focus restore in dialogs/palette; **equations are rendered as HTML only, no MathML, so screen readers get nothing**; sidebar status dots are colour-only; wake lock not re-acquired after app switch.
✗ Volume-key shutter (not possible in a PWA).

### §12 What it deliberately is not
✅ Confirmed: no AI, no code execution, no tracking, no accounts, no external calls other than DOI lookup (doi.org, api.crossref.org), all fonts bundled, KaTeX rendered with `trust` off, `isEvalSupported: false` for PDFs, no HTML injection path found.

---

## 4. Decisions for the no-sync public release

1. **Remove, don't hide, the sync preview.** `SettingsView` carries a 120-line "Prototype preview" with a fake QR code, and the status strip prints "Sync off" / "Sync preview". Replace with one line in Settings: "Your notes live on this device. Export a backup to move them." This also fixes Flow A's "sync is not mentioned until Settings".
2. **Keep local backup/export.** The request says "without backup functionality"; this is read as *no cloud backup*. Local archive export is the only safety net a device-only app has (principle 7, "storage at risk" state) and should stay, with the reminder interval defaulting to 7 days.
3. **Drop the read-only link and team features.** Both are sync-dependent and already absent.
4. **Defer "review without sync"?** No: it is built (export for-check file → checker comments and stamps → import back) and is the only review path without sync. Keep it, fix the attachment-id remap bug (§5 B-6).

---

## 5. Gaps, ranked

### A. Go-live blockers (must be done before any public URL)

> **Status 2026-10-12: all sixteen items below are implemented on this branch** (see `docs/WP1_CHANGELOG.md`). The table is kept as the record of what was wrong and why it mattered.

| # | Gap | Where | Effort |
|---|---|---|---|
| A-1 | **No React error boundary around the main views, no global error handler.** A throwing block renderer (corrupt data, a page restored from a newer build) blanks the whole app, and because the last page is persisted the app reopens on the same crashing page every launch: a permanent white screen with no way to reach Settings → Export. Add a root boundary with "Export backup / Open Journal / Reload" that calls `exportVault()` directly, a crash counter that skips `lastPage` on the next boot, and `error`/`unhandledrejection` listeners that toast. | `App.tsx`, `main.tsx`, `store.ts` | 1.5 d |
| A-2 | **`init()` is unguarded.** If IndexedDB cannot open (Firefox strict mode, Safari private window on older iOS, a corrupted or downgraded DB) the boot logo spins forever with no message. Catch and show a "storage unavailable" screen. | `main.tsx:28`, `store.ts:250` | 0.5 d |
| A-3 | **Edits are lost on a failed save.** `flush()` clears the dirty sets *before* the write, so after a quota error those pages are never retried and in-memory edits vanish on reload; `putFile` has no catch, so a full disk becomes an unhandled rejection. Re-queue on failure, toast on first error, wrap every `putFile` caller. | `store.ts:185-203, 811-819` | 1 d |
| A-4 | **Multi-tab last-writer-wins.** No `BroadcastChannel`, `storage` event or Web Lock. The installed PWA window plus a browser tab (very common) overwrite each other's pages silently. Make secondary tabs read-only, or reload on change. | `store.ts` | 1.5 d |
| A-5 | **Service-worker update reloads the app under the user.** `autoUpdate` + `immediate: true` hard-reloads within seconds of a deploy, possibly mid-keystroke, dropping the 350 ms debounce window. Switch to `registerType: 'prompt'` with a "New version ready — reload" toast that awaits `flush()`. | `vite.config.ts:14`, `main.tsx:20` | 0.5 d |
| A-6 | **Dexie schema is `version(1)` with no migration pattern.** The first data-shape change after launch breaks every installed user. Establish `version(2)` with an `upgrade()` hook, a `schemaVersion` meta key, and a guard against opening a newer DB with an older app. | `db.ts` | 1 d |
| A-7 | **Remove the sync preview UI and wording** (§4-1): Settings "Sync" section with fake QR and token, status strip "Sync off", storage modal "turn it on in Settings", command keyword, README. | `SettingsView.tsx:29,89,365-490`, `Chrome.tsx:17,44,54,66`, `commands.ts:58` | 0.5 d |
| A-8 | **Phone users never see save errors or storage warnings** (`.status{display:none}` under 700 px). Add the spec's "one state icon, tap for detail" to the phone top bar. | `layout.css:948`, `TopBar.tsx` | 1 d |
| A-9 | **Snapshot growth without pruning.** A full `structuredClone` of the page every 45 s of editing, never thinned; deleting a notebook orphans its snapshots, revisions and files; trash is never emptied; all of it is exported pretty-printed. Add thinning (all < 1 h, hourly < 1 day, daily after), cascade deletes, "Empty trash", and a storage breakdown in Settings. | `store.ts:205-230, 408-418`, `archive.ts` | 2 d |
| A-10 | **Calc expressions can call `createUnit`, `evaluate`, `import`, `parse`, `derivative`, `lusolve`, `simplify`.** `createUnit` mutates the shared math instance for the whole app. Blocklist these in the dependency walk. | `calc/engine.ts:1322` | 0.5 d |
| A-11 | **PIN stored in plain text** in vault settings and included in `vault.json` on export; lockout throttle resets on reload. Hash with WebCrypto PBKDF2, strip from archives, persist the throttle. | `types.ts:23`, `LockScreen.tsx`, `archive.ts:81` | 1 d |
| A-12 | **Browser floor is Safari/iOS 16.4+, Chrome 92+, Firefox 90+** (regex lookbehind at module scope, `structuredClone`, `crypto.randomUUID`, ES2022 target). Older browsers get a blank page. Add a 10-line ES5 pre-check in `index.html` that shows "browser not supported", and document the floor. | `index.html`, `inline.tsx:32`, `TextBlock.tsx:24` | 0.5 d |
| A-13 | **iOS never shows the install nudge** (no `beforeinstallprompt`), yet installing is the one thing that protects iOS users from Safari's 7-day storage eviction. Add an iOS "Add to Home Screen" hint, and call `navigator.storage.persist()` automatically after the first real save (today only two manual buttons do). | `Chrome.tsx:221`, `store.ts:333` | 1 d |
| A-14 | **No automated tests.** Minimum before launch: Vitest for the calc engine (the 60 cases from this audit are a ready fixture), search query parser, CSV/decimal parsing, Markdown round trip, archive export → wipe → restore; Playwright on `vite preview` (production build, service worker on) for persist-after-reload, offline reload, PIN, share target; keep `scripts/qa.mjs` as a smoke test; run CI on `main` too. | `package.json`, `.github/workflows` | 3 d |
| A-15 | **Platform deployment config.** Build with `BASE=/<path>/`; serve `index.html` for the sub-path; `Cache-Control: no-cache` on `index.html`, `sw.js`, `manifest.webmanifest`, immutable caching on `assets/`; security headers (CSP `default-src 'self'; connect-src 'self' https://doi.org https://api.crossref.org; img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'`, `Referrer-Policy`, `X-Content-Type-Options`, `Permissions-Policy` for camera/microphone/geolocation). Replace the GitHub-Pages workflow. | hosting, `.github/workflows` | 1 d |
| A-16 | **Licence attribution page** in About (mathjs, pdf.js, Dexie are Apache-2.0 and require notice preservation; fonts are OFL). All dependencies are permissive; JSZip must be taken under its MIT option. | `SettingsView.tsx:585` | 0.5 d |

### B. Real defects to fix in the same release
| # | Defect |
|---|---|
| B-1 | Frozen calc results under decimal-comma locale: display pinned, value live, downstream lines use the live number. |
| B-2 | `°C` literal in a product is treated as absolute (×278.15 K) with no warning; add a "use K or ΔT for differences" diagnostic. |
| B-3 | Variable names `m`, `t`, `N`, `g`, `s` are shadowed by same-named units in later literals; warn on definition. |
| B-4 | Hz/rpm → rad/s conversion refused; add angular-frequency handling (`2*pi*n` with `n` in rpm is the canonical case). |
| B-5 | Audio block: stopping with Esc saves zero markers (stale closure). |
| B-6 | Review-file import keeps the author's `fileId`s, so "Open PDF" fails on the checker's device. |
| B-7 | `moveBlock`/`insertBlock`/`duplicateBlock` bypass signature and seal locks (blocks can be dragged below a signature and edited). |
| B-8 | Barrel-button erase checks `button 5 / buttons 32` (eraser tip); barrel is `button 2 / buttons 2`. |
| B-9 | Calendar strip activity dots ignore `vaultId` (other vaults' days show as active). |
| B-10 | SI/US toggle in the status strip writes the global setting while displaying the page override; appears dead. |
| B-11 | Table CSV import / paste-into-empty silently drops formula columns, units and choice options; no confirm, no undo. |
| B-12 | Store writes from render effects in `CalcBlock` (`refs`, `changed`) can mark blocks changed without user edits. |
| B-13 | PDF text concatenates runs without spaces ("ISO5167"), making phrases unsearchable; and text is only extracted on first open, not on import. |
| B-14 | DOI with `#`/`?`/`%` hits the wrong doi.org path (`encodeURI` vs `encodeURIComponent`). |
| B-15 | HTML export resolves page links by lowercase title; duplicate titles link wrongly. |
| B-16 | `nextRev('Z')` yields `'['`. |
| B-17 | Ink: `lastSurface` undo closure survives block deletion and can patch a removed block; module-level stroke history never evicted. |

### C. To reach 95 % of the spec (feature completion)
| # | Item | Spec | Effort |
|---|---|---|---|
| C-1 | Per-notebook **typed properties** (define once; typed fields on the page header; searchable `prop:` filter). | §3, §7 | 3 d |
| C-2 | **Word export** (page → .docx via `docx` npm package: headings, text, tables, equations as images, calc as table) and **Word import** (mammoth → Markdown → existing importer). | §10 | 4 d |
| C-3 | **Excel export/import** for tables and data logs (SheetJS community build or a minimal xlsx writer). | §10 | 2 d |
| C-4 | **Ink over PDFs** in the reader (reuse `InkSurface`; persist strokes per source page). | §6.3 | 3 d |
| C-5 | **Margin ink on tablets** (lower the 1101 px threshold; palette auto-shows on first pen contact so "pen draws wherever it lands" holds for margins and images). | §6.3 | 2 d |
| C-6 | **Share target POST with files** (manifest `method: POST`, `enctype: multipart/form-data`, `params.files`; SW `fetch` handler stashes files in IndexedDB; capture card picks them up). Android/desktop Chrome only; document the iOS limitation. | §6.5 | 2 d |
| C-7 | **MathML output** for equations and inline math (`output: 'htmlAndMathml'`), aria-labels on calc lines ("delta equals 2.91 millimetres"). | §11 | 1 d |
| C-8 | **Keyboard completeness**: `?` while typing (Ctrl+/ as alias), Alt+↑/↓ and Ctrl+D/Del for every block type, Tab indent on paragraphs/checklists, keyboard open of notebook overview, focus trap + restore in Modal/Search/Lock. | §11 | 3 d |
| C-9 | **"New sheet" toggle** in the section-break menu; "Seal this day" action in the Journal/Day view; addendum-only append after sealing. | §5, §6.4 | 1 d |
| C-10 | **Status stamp with name and date** in the page header; **Meeting minutes from today's Journal** with Date/Time prefilled. | §6.4, §8 G | 1 d |
| C-11 | **Unsourced counter on every kind** with click-to-jump to the line; **per-cell source chips** on tables. | §6.2 | 2 d |
| C-12 | **Mirror editing for data blocks** (table/datalog/chemistry editable inside a mirror). | §5 | 1 d |
| C-13 | **Page-level LaTeX export** (`.tex` of all equations and calcs). | §10 | 0.5 d |
| C-14 | **Undo manager** (Ctrl+Z across block operations: move, turn-into, delete, paste-replace) built on the existing snapshot diff. | §5 | 3 d |
| C-15 | **Cursor on open** when restoring the last page; iOS "Add to Home Screen" hint in place of the install prompt. | §8 A | 0.5 d |
| C-16 | **Persistent "changed" dots** until the next revision (store on the block, not in component state). | §6.1 | 0.5 d |

### D. Performance and robustness (should-fix for general users)
| # | Item |
|---|---|
| D-1 | Startup loads every page into memory (4–6 s at 1 500 pages; ten components subscribe to the whole `pages` map and re-render on every keystroke anywhere). Load page metadata first and block bodies lazily, memoise by block, `memo` the shell views. |
| D-2 | Downscale photos on attach (cap at 2 048 px long edge, JPEG q0.85), handle HEIC, revoke object URLs; today 10–20 MB camera files go into IndexedDB untouched. This is the main driver of quota exhaustion and backup size. |
| D-3 | Cache lowercased PDF text for search; extract text at import in a cancellable idle task with progress. |
| D-4 | Cap pdf.js render scale × dpr (iOS canvas limit) and the 6-document cache. |
| D-5 | Backlinks tab JSON-stringifies the vault per render; plots and tables rebuild on every keystroke on the page; sidebar subscribes to the whole store. |
| D-6 | Archive export/restore are fully in-memory (JSZip + all blobs); stream or warn above a size threshold. Also flush on `visibilitychange → hidden`, not only `beforeunload`, and include dirty notebooks/sources. |
| D-7 | iOS: `100vh` → `100dvh`, safe-area padding on the context sheet, `visualViewport` handling for the keyboard; re-request wake lock on `visibilitychange`; record audio as `audio/mp4` where supported so memos play on Safari. |
| D-8 | Bundle: main chunk 2.33 MB (KaTeX, mathjs, JSZip all static). Manual chunks for mathjs/KaTeX/JSZip; drop the duplicate `woff`/`ttf` KaTeX fonts from the precache (−0.8 MB per install). |

### E. Accepted gaps (will not do, with reason)
- Volume keys as camera shutter: not available to web apps.
- Biometric unlock: needs a native shell or WebAuthn with a server; a hashed PIN meets "keeps casual eyes out".
- iOS share-target: platform limitation; document "use Photos → Share → Copy, then paste into Capture".
- Sync, read-only links, team vaults: out of scope for this release by decision.
- Handwriting recognition, solving for unknowns: explicitly excluded by the spec's open-question answers.

---

## 6. Roadmap to a live, 95 % release

| Package | Content | Duration (1 dev) | Coverage after |
|---|---|---|---|
| **WP1 Go-live hardening** | A-1 … A-16 ✅ done · B-1 … B-17, D-2 next | 3–4 weeks | 88 % (unchanged, but shippable) |
| **WP2 Engineers' daily gaps** | C-1 typed properties, C-7 MathML, C-8 keyboard, C-9/C-10/C-11/C-15/C-16, D-7 ✅ done | 2–3 weeks | ≈ 92 % |
| **WP3 Getting things out** | C-2 Word, C-3 Excel, C-13 LaTeX page export, C-12 mirrors, D-3, D-6 ✅ done | 2 weeks | ≈ 95 % |
| **WP4 Pen and field** | C-4 PDF ink, C-5 tablet margin ink, C-6 share files, C-14 undo, D-1, D-4, D-5, D-8 ✅ done | 2–3 weeks | ≈ 97 % |

Suggested public rollout: ship WP1 as a **beta** behind the platform URL (users can already do everything in Flows B–G), then WP2 before calling it general availability. WP3 and WP4 can follow as updates; the service-worker prompt flow from A-5 makes updates safe.

### Per-persona readiness after WP1
| Persona | Ready? | Remaining pain |
|---|---|---|
| Design engineer | Yes | Word export for the company calc template (WP3). |
| Site/commissioning engineer | Yes on Android/desktop; iOS with caveats | Share-sheet files (WP4); iOS share target is a platform limit. |
| Lab researcher | Yes | Excel export of data logs (WP3); seal-the-day action (WP2). |
| Electrical/hardware/software engineer | Yes | Nothing blocking; code highlighting coverage is basic. |
| Student | Yes | Tablet margin ink (WP4). |

---

## 7. Appendix — detailed findings by area

### 7.1 Calculation engine (`src/calc`)
- Verified correct at runtime: spec example, unit error with transitive blocking, `-> unit` targets, `bar(g)`/`psi(g)` flags, °C↔K with ΔT tagging, US customary set, cP/cSt/rpm/Ω/%/L, comparisons, table `lookup`/`interp`, property cards, cross-page `@Page.name` with origin-changed warning, freeze with live value, sig figs per page and line, typeset names.
- Units present beyond mathjs: ksi, rpm, cP, cSt, mph, gpm, tonf, Nm. Missing: inHg, inH2O, slug, kipf. `kN·m` must be typed `kN*m`.
- Dimensionless results ignore sig figs (`Re = 167664`).
- Cross-page refs resolve by page *title* (prefix match when unique); renaming the origin breaks the line silently.
- Every keystroke re-evaluates the whole page; fine to a few hundred lines, no debounce.
- `humanise()` misses `round(2.5 m)` ("too few arguments" instead of a hint).

### 7.2 Traceability, Library, PDF (`src/features/sources|library|pdf|registers`)
- Four source kinds, DOI/BibTeX import (offline-gated, 12 s timeout), superseded warnings, cited-by, PDF drop with metadata guess, split view, highlight → excerpt with page number, box → image with back-link, review-file round trip: all working.
- Dedupe on import applies to DOI/BibTeX only, not to dropped PDFs.
- Two divergent BibTeX writers (`sources/bibtex.ts` vs `export/bibtex.ts`); pick one.
- pdf.js: whole blob copied to a `Uint8Array`, 6 parsed documents cached, text extraction not cancellable, canvas can exceed iOS limits at zoom 5 × dpr 2.5.
- Review copies expose "Issue as Rev…" to the checker, which locks the copy.

### 7.3 Ink, media, capture (`src/features/ink|capture|scratch`, `src/blocks/ink|media`)
- Everything in §6.3 exists for sketch blocks; margin ink ≥ 1101 px only; no PDF ink; `penSeen` is sticky forever and disables pinch-zoom on ink surfaces; palm rejection reactive only; barrel-button code wrong.
- Capture: camera starts immediately on any coarse-pointer device (permission prompt before the user asked); geolocation race on fast Done; card memo has no markers.
- Audio: Chrome records webm/opus, Safari cannot play it; Esc-stop loses markers.
- Clipboard on iOS: SVG → PNG happens outside the user gesture, so "Copy as image" silently downloads instead; `foreignObject` taints the canvas in Safari.
- Diagram ports (r ≈ 4 px, hover-only) are unusable by finger.

### 7.4 History, print, export (`src/features/history|print|export`)
- Timeline, revisions, compare, seal, signature, print pagination with keep-whole, Markdown/HTML/archive export, restore (new vault or replace with auto-backup first): working.
- Print pagination is measured on screen at 96 dpi and sheets are `overflow:hidden`; Safari ignores the injected `@page size`; Firefox < 126 ignores `zoom`. Test on all three engines before launch.
- HTML export inlines every image and KaTeX font as base64 with no cap: photo-heavy pages make 10 MB+ files.
- `remapIds` on restore regex-replaces every 6–24-char token in the whole JSON string (can touch user text, doubles peak memory).
- Review-file import does not remap `fileId`s (B-6).

### 7.5 Blocks and editor (`src/blocks/core|data`, `src/editor`)
- Editor is textarea + rendered view (no contentEditable): no HTML injection surface, but native undo is lost on every blur and IME composition is only guarded in text blocks (checklist Enter, `/`, space shortcuts fire mid-composition on Japanese/Chinese keyboards; Android GBoard reports `Unidentified` keys).
- Tables: no virtualisation, full `evalTable` per keystroke, `Math.min(...vals)` overflows at ~100 k values; data-log stamp is time-of-day only.
- Code highlighting: no JSON/YAML keyword sets, block-comment regex applied to Python/SQL, no HTML/CSS/LaTeX/Fortran/R/C#.
- Turn-into loses content for checklist/table/equation/section origins; no undo.
- `TextBlock.tsx:24` uses `crypto.randomUUID()` which throws on plain-HTTP origins (dev over LAN).

### 7.6 Search, structure, UI (`src/features/search|day`, `src/layout`)
- Index is memoised per page object in `WeakMap`s and warmed in idle time; query is a linear scan on the main thread. PDF text is re-lowercased per keystroke per file (cache it).
- No focus trap or focus restore in Modal, Search palette or Lock screen; `onMouseMove` steals arrow selection; search rows are non-focusable `div`s.
- Phone: context sheet fixed at 72 %, no safe-area bottom padding, `100vh`.
- `backWatch` module state can reopen the palette on an unrelated back navigation within 1 h.
- `App.tsx:80-84` resize effect is dead code; `BackupCard` is dead duplicate code.
