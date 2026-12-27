# UniNote

**Universal engineering notebook** — an offline-first PWA where a sentence, a sketch, an equation and a number with its unit sit together in one line of thought. No account, no tracking, no network needed; everything stays on the device in open, exportable formats.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static, installable PWA in dist/
npm run preview    # serve the production build (service worker active)
```

The app opens on today's Journal with a sample **Start here** notebook and a **Pump skid 2025** project showing every block type.

## What's in the prototype

| Area | Highlights |
| --- | --- |
| Notebook | Vaults → notebooks → pages → blocks; Journal (one page per day, calendar strip), Scratch inbox, pins & recents, shallow page tree with drag-to-rearrange, 8 page kinds + save-your-own, split view |
| Editor | 20 block types via `/` or the margin `+`; markdown shortcuts; `[[page]]`, `((block))`, `@source`, `{{quantity}}`, `$math$`, `\alpha` symbols; drag handles, long-press menus, turn-into, mirrors |
| Calculation | Units checked (`cannot add kN/m to m`), results in any unit, SI ⇄ US, show the working, typeset names, visible ripple, cross-page values `@Page.name`, freeze, table `lookup`/`interp`, property cards, gauge/absolute pressure, ΔT, significant figures |
| Traceability | Source chips everywhere, unsourced-input counter, Library (PDF drop, DOI, BibTeX in/out, superseded warnings, cited-by), PDF reader with excerpts and figure clips, self-building registers |
| Ink | Pen palette, pressure ink, hold-still straightening, lasso, dimension lines bound to quantities, margin ink (desktop and tablet), ink over PDFs, a stylus that draws without a mode, sketch papers, diagram stencils (flowchart, block, free-body, circuit, P&ID, truss), photo annotation and measuring |
| Record | Status stamps Draft → For check → Checked → Issued, locked revisions, Rev B, compare with old → new numbers, timeline scrubber + restore, sealed journal days with addenda, signature stamps, print layout with title block & "Sheet n of m" |
| Data | Typed tables with formulas and totals, Excel/CSV paste (decimal-comma aware), data logs that stamp time, live plots (log scales), chemistry with balance check |
| Capture & find | Two-second capture (camera burst, text, ink, voice memo, place), share target with files, block-level undo/redo, keyboard triage of Scratch, Ctrl+K search with the full query language (`> 10 bar`, `is:assumption open`, `has:plot in:Pump skid 2025`, `kind:calc status:issued`, `@ISO 5167`) and command bar, saved views, day view |
| Out | Markdown (+assets zip), single self-contained HTML, Word (.docx) in and out, Excel (.xlsx) in and out for tables, LaTeX (.tex), print/PDF, notebook & vault archives, restore, Markdown import, review files for checkers (export → comment → import back) |
| Environment | Paper / dark / sunlight themes, field mode, text scale 80–200 %, reduced motion, app lock PIN, phone bottom bar, installable, works fully offline |

This release is local-only: there is no sync and no cloud backup. Notes stay on the device; the archive export is the backup.

## Stack

Vite · React 19 · TypeScript · zustand · Dexie (IndexedDB) · mathjs (units) · KaTeX (+mhchem) · pdf.js · JSZip · vite-plugin-pwa (Workbox). Code lives in `src/`: `store.ts` (state & persistence), `editor/` (block list, rich text, slash menu), `blocks/*` (block types), `calc/` (engine), `features/*` (search, capture, library, pdf, history, print, export, ink, settings…).

## Deploy

Pushing a `v*` tag deploys to https://uninote.openengtools.com on Cloudflare (`.github/workflows/deploy.yml`; setup in `docs/DEPLOY.md`).

`.github/workflows/pages.yml` builds with `BASE=/<repo>/` and publishes to GitHub Pages on every push to `main` (enable Pages → "GitHub Actions" in the repo settings once).
