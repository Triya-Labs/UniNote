// Cross-page references in calculations: finding "@Page title.name" in a line.
import type { Page, PropertyCardData } from '../types';
import { formerTitles } from '../util/titles';

const IDENT_START = /[A-Za-z_Ͱ-Ͽ]/;
export interface RefHit {
  start: number;
  end: number;
  page?: Page;
  title: string;
  name: string;
  prop?: string;
  error?: string;
}

const IDENT_AT = /^([A-Za-z_Ͱ-Ͽ][A-Za-z0-9_Ͱ-Ͽ]*)(?:\.([A-Za-z_Ͱ-Ͽ][A-Za-z0-9_Ͱ-Ͽ]*))?/;

/** Find "@Page title.name" (and "@Page title.card.prop") references. Longest exact title wins, then a unique prefix. */
export function findRefs(text: string, pages: Page[]): RefHit[] {
  const out: RefHit[] = [];
  let q: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c !== '@') continue;
    const s = text.slice(i + 1);
    const dots: number[] = [];
    for (let k = 1; k < s.length; k++) if (s[k] === '.' && IDENT_START.test(s[k + 1] ?? '')) dots.push(k);
    let hit: { k: number; page: Page } | null = null;
    for (const k of [...dots].reverse()) {
      const t = s.slice(0, k).trim().toLowerCase();
      const p = pages.find((pg) => pg.title.trim().toLowerCase() === t);
      if (p) { hit = { k, page: p }; break; }
    }
    if (!hit) {
      for (const k of [...dots].reverse()) {
        const t = s.slice(0, k).trim().toLowerCase();
        if (t.length < 2) continue;
        let ps = pages.filter((pg) => pg.title.trim().toLowerCase().startsWith(t));
        if (!ps.length) ps = pages.filter((pg) => formerTitles(pg).some((x) => x.trim().toLowerCase().startsWith(t)));
        if (ps.length === 1) { hit = { k, page: ps[0] }; break; }
      }
    }
    if (!hit) {
      const k = dots[0];
      if (k == null) continue;
      const m = IDENT_AT.exec(s.slice(k + 1));
      const title = s.slice(0, k).trim();
      out.push({ start: i, end: i + 1 + k + 1 + (m ? m[1].length : 0), title, name: m?.[1] ?? '', error: `no page titled “${title}”` });
      i += k;
      continue;
    }
    const m = IDENT_AT.exec(s.slice(hit.k + 1))!;
    const title = hit.page.title;
    let name = m[1], prop: string | undefined, len = m[1].length;
    if (m[2] && hit.page.blocks.some((b) => b.type === 'property' && (b.data as PropertyCardData).name === m[1])) { prop = m[2]; len = m[0].length; }
    out.push({ start: i, end: i + 1 + hit.k + 1 + len, page: hit.page, title, name, prop });
    i = i + hit.k + len;
  }
  return out;
}
