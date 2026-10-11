import { Sigma, Calculator } from 'lucide-react';
import type { BlockDef } from '../../editor/types';
import type { Block, CalcData, EquationData, Page } from '../../types';
import { EquationBlock } from './EquationBlock';
import { CalcBlock } from './CalcBlock';
import { evaluatePage, nameText, splitLine, type CalcLine } from '../../calc/engine';
import { findBlock } from '../../store';

const textCache = new WeakMap<object, string>();

/** Search text for a calc block: names, typeset symbols, expressions and current results. */
function calcText(d: CalcData, block: Block<CalcData>): string {
  const hit = textCache.get(d);
  if (hit != null) return hit;
  let lines: CalcLine[] | undefined;
  try {
    const f = findBlock(block.id);
    if (f) lines = evaluatePage(f.page).blocks.get(block.id);
  } catch { /* store not ready */ }
  const src = String(d.source ?? '').split('\n');
  const out = src.map((raw, i) => {
    const l = lines?.[i];
    const sp = splitLine(raw);
    const m = /^\s*([A-Za-z_Ͱ-Ͽ][\wͰ-Ͽ]*)\s*=(?!=)/.exec(sp.body);
    const name = l?.name ?? m?.[1];
    const sym = name ? nameText(name) : '';
    const parts = [raw.trim()];
    if (sym && sym !== name) parts.push(sym);
    if (l?.display && !l.error && !l.blockedBy) parts.push(l.display);
    return parts.join(' ');
  });
  const s = out.join('\n');
  textCache.set(d, s);
  return s;
}

function calcMarkdown(d: CalcData, block: Block<CalcData>, page: Page): string {
  let lines: CalcLine[] | undefined;
  try { lines = evaluatePage(page).blocks.get(block.id); } catch { /* ignore */ }
  const working = d.working ?? !!page.showWorking;
  const src = String(d.source ?? '').split('\n');
  const width = Math.min(48, Math.max(0, ...src.map((r) => splitLine(r).code.trimEnd().length)));
  const rows: string[] = [];
  src.forEach((raw, i) => {
    const l = lines?.[i];
    const code = splitLine(raw).code.trimEnd();
    if (!l || l.kind === 'blank' || l.kind === 'comment') { rows.push(raw); return; }
    let res = '';
    if (l.error) res = `⚠ ${l.error}`;
    else if (l.blockedBy) res = `(depends on an error in ${l.blockedBy})`;
    else if (l.kind === 'check' && l.check) res = `${l.check.ok ? '✓ OK' : '✗ NOT OK'}  (${l.check.lhs} ${l.check.op} ${l.check.rhs})`;
    else res = (l.display ?? '') + (l.frozen != null ? '  [frozen]' : '');
    const comment = l.comment ? `   # ${l.comment}` : '';
    rows.push(`${code.padEnd(width)}  →  ${res}${comment}`);
    if (working && !l.isInput && l.substText && !l.error && !l.blockedBy && l.kind !== 'check') {
      rows.push(`${' '.repeat(Math.max(2, (l.name?.length ?? 0) + 1))}= ${l.substText}`);
    }
  });
  return '```calc\n' + rows.join('\n') + '\n```';
}

function eqNumber(block: Block<EquationData>, page: Page): number | null {
  if (!block.data.numbered) return null;
  const n = page.blocks.filter((b) => b.type === 'equation' && b.data.numbered).findIndex((b) => b.id === block.id);
  return n >= 0 ? n + 1 : null;
}

export const mathDefs: BlockDef[] = [
  {
    type: 'equation', label: 'Equation', description: 'Typeset, auto-numbered formula', icon: Sigma, group: 'Numbers & math',
    keywords: ['math', 'latex', 'formula', 'eq', '$$'],
    Component: EquationBlock,
    toText: (d: EquationData) => [d.label, d.latex, String(d.latex ?? '').replace(/\\([A-Za-z]+)/g, ' $1 ').replace(/[{}^_]/g, ' ')].filter(Boolean).join(' '),
    toMarkdown: (d: EquationData, b: Block<EquationData>, page: Page) => {
      const n = eqNumber(b, page);
      return `$$\n${d.latex ?? ''}\n$$${n ? ` (${n})` : ''}${d.label ? ` {#${d.label}}` : ''}`;
    }
  } as BlockDef<EquationData>,
  {
    type: 'calc', label: 'Calculation', description: 'Live lines with units, checked', icon: Calculator, group: 'Numbers & math',
    keywords: ['calc', 'compute', 'units', '=', 'math', 'check'],
    Component: CalcBlock,
    toText: calcText,
    toMarkdown: calcMarkdown
  } as BlockDef<CalcData>
];
