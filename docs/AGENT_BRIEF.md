# Brief for feature agents (shared rules)

You are one of several agents building **UniNote**, an offline-first PWA notebook for engineers, in parallel.
Repo: `/home/user/UniNote` (Vite + React 19 + TypeScript 7 + zustand 5 + Dexie). Product spec:
`/root/.claude/uploads/c2de6e09-4953-5276-97da-5d5bfefbda42/7d961bd4-UniNote_spec.md` — read the sections named in your task.
Decisions already made by the product owner: name is UniNote; calculations only evaluate top to bottom (no solving);
ink is found only through captions; "sealed" is a helpful habit (not legal evidence); ship only non-licensed reference
data (physical constants etc.); review without sync via exported files is allowed; no collaborative/team features; sync is a UI stub only.

## Read first
- `src/types.ts` — every persisted shape (Page, Block, per-block data interfaces, Source, Snapshot, Revision, FileRec…)
- `src/store.ts` — the zustand store and ALL mutations (createPage, updateBlock, patchBlock, insertBlock, putFile, fileUrl,
  addSource, setUI, navigate, openPage, toast, getSnapshots, getRevisions, restoreBlocks, canEditBlock, settings(), useSettings()…).
  Never write to Dexie directly for pages/sources; use store actions (files via putFile/getFile/updateFile are fine).
- `src/editor/types.ts` — BlockProps / BlockDef contract. `src/editor/registry.ts`, `src/editor/BlockList.tsx`.
- `src/blocks/core/*` — reference implementations of blocks (TextBlock, ChecklistBlock, misc.tsx).
- `src/editor/RichText.tsx` (inline-markdown text field: use it for captions/labels that should support links/math),
  `src/editor/inline.tsx` (`Inline`, `Math`, `renderMath`, `inlineToText`).
- UI primitives: `src/ui/Popover.tsx` (Popover, Menu, useMenu), `src/ui/Modal.tsx`, `src/ui/Dialogs.tsx` (ask, confirmDialog).
- Styles: `src/styles/tokens.css` (CSS variables — use ONLY these for colours), `base.css` (classes: btn [primary|outline|sm|icon|danger],
  chip [accent|amber|red|green|violet|hollow], badge, input, select, textarea, field/label, seg, switch, kbd, pop, menu-item, menu-label,
  menu-sep, modal*, tabs/tab, empty, card, row/col/spacer/muted/small/xs/mono/serif/tnum), `layout.css`, `editor.css`.
- Calc API for everyone: `src/calc/api.ts` (math, parseQuantity, evalExpression, toNumber, formatValue, fmtNum, prettyUnit,
  normaliseUnits, pageQuantities, countUnsourced). Signatures are stable.

## Rules
1. Only create/edit files you own (listed in your task). Everything else is read-only. If you need a change elsewhere,
   describe it precisely in your final report and the lead will integrate it. Exception: you may ADD optional fields to the
   data interfaces of the blocks you own in `src/types.ts` (edit only those interfaces; another agent may edit the file
   concurrently, so make small targeted Edits and re-read on conflict).
2. Keep every exported name that already exists in your owned stub files (other code imports them). You may add exports.
3. Do NOT `git commit`, do NOT install npm packages or edit package.json. Available deps: react, zustand, dexie, mathjs,
   katex (incl. `katex/contrib/mhchem`), pdfjs-dist@4, jszip, lucide-react.
4. Other agents are editing other files at the same time, so `npx tsc --noEmit -p .` may show errors in files you don't own —
   ignore those, but leave zero errors in yours. Run it before finishing.
5. Put your CSS in your own file(s) and import it from your module (e.g. `import './ink.css'`). Use tokens only; check the
   dark and sunlight themes (`document.documentElement.dataset.theme = 'dark'`). Field mode (`[data-field='true']`) enlarges targets.
6. Visual quality bar: calm engineering paper, beautiful and fluid — subtle shadows, 120–320 ms eased transitions
   (`var(--dur)`, `var(--ease)`, `var(--ease-out)`, `var(--spring)`), tabular numerals for numbers, no clutter
   (toolbars appear on hover/focus/selection). Responsive down to a 360 px phone. Keyboard, pen and touch all first-class.
   Every status has an icon + word, not only colour.
7. Block components implement BlockProps: persist via `update(patch)`; respect `editable` (read-only rendering when false);
   when `focus != null` take keyboard focus then call `clearFocus()`; when `ctx.embedded` or `ctx.print` render statically.
   Fill in `toText` (for search) and `toMarkdown` (export) in your BlockDefs.
8. Deterministic only: no AI, no guessing, no network except where the spec allows (DOI fetch).
9. Testing in a real browser: start your own dev server on YOUR port: `cd /home/user/UniNote && (npx vite --port <PORT> --strictPort > /tmp/claude-0/vite-<PORT>.log 2>&1 &)`,
   then `node scripts/shot.mjs http://localhost:<PORT>/ <out.png> [width] [height] '[{"click":"text=Beam B3"},{"wait":500},{"type":"abc"},{"press":"Enter"},{"eval":"document.title"},{"shot":"/path/mid.png"}]'`
   (fresh profile each run → seed data from `src/seed.ts`). Save screenshots under `/tmp/claude-0/shots-<PORT>/` and Read them to check visually.
   Kill your server when done (`pkill -f "vite --port <PORT>"`). Never touch port 5173 (the lead's).
10. Final report (your last message): what you built, files, public exports, anything the lead must integrate, known gaps. Keep it concise.
