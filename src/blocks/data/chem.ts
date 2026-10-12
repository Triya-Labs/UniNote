// Plain-typed chemistry: atom counting for a deterministic "balanced?" check, and Unicode rendering for text/search.

const ARROWS = /\s*(<=>|<->|<-->|->|→|⇌|⟶|=)\s*(?:\[[^\]]*\]\s*)*/;

export interface Species { coef: number; atoms: Record<string, number>; charge: number }
export interface Balance {
  ok: boolean;
  diffs: { el: string; left: number; right: number }[];
  charge?: { left: number; right: number };
}

/** Parse "Fe2(SO4)3", "CuSO4*5H2O", "SO4^2-", "Na+", "e-" into atom counts and charge. Null if unparseable. */
export function parseSpecies(raw: string): Species | null {
  let s = raw.trim().replace(/\s+(v|\^)$/, '').replace(/\((aq|s|l|g|cr|sln)\)\s*$/i, '').trim();
  if (!s) return null;
  // coefficient
  let coef = 1;
  const cm = /^(\d+(?:\.\d+)?|\d+\/\d+)\s*/.exec(s);
  if (cm && /[A-Z(\[]/.test(s.slice(cm[0].length, cm[0].length + 1))) {
    coef = cm[1].includes('/') ? Number(cm[1].split('/')[0]) / Number(cm[1].split('/')[1]) : Number(cm[1]);
    s = s.slice(cm[0].length);
  }
  if (s === 'e-' || s === 'e^-' || s === 'e^{-}') return { coef, atoms: {}, charge: -1 };
  // charge: ^2-, ^{3+}, ^-, trailing + / - / 2+
  let charge = 0;
  const ch = /\^\{?(\d*)([+-])\}?$/.exec(s) ?? /(?<=[A-Za-z)\]])(\d*)([+-])$/.exec(s);
  if (ch) {
    charge = (ch[2] === '-' ? -1 : 1) * (ch[1] ? Number(ch[1]) : 1);
    s = s.slice(0, ch.index);
  }
  // hydrates: CuSO4*5H2O, CuSO4·5H2O, CuSO4.5H2O
  const parts = s.split(/[*·•]|\.(?=\d*[A-Z])/);
  const atoms: Record<string, number> = {};
  for (const p0 of parts) {
    let p = p0;
    let mult = 1;
    const hm = /^(\d+)/.exec(p);
    if (hm) { mult = Number(hm[1]); p = p.slice(hm[1].length); }
    const r = countGroup(p);
    if (!r) return null;
    for (const [k, v] of Object.entries(r)) atoms[k] = (atoms[k] ?? 0) + v * mult;
  }
  if (!Object.keys(atoms).length) return null;
  return { coef, atoms, charge };
}

function countGroup(s: string): Record<string, number> | null {
  const stack: Record<string, number>[] = [{}];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '(' || c === '[') { stack.push({}); i++; continue; }
    if (c === ')' || c === ']') {
      if (stack.length < 2) return null;
      i++;
      const m = /^\d+/.exec(s.slice(i));
      const n = m ? Number(m[0]) : 1;
      if (m) i += m[0].length;
      const top = stack.pop()!;
      const cur = stack[stack.length - 1];
      for (const [k, v] of Object.entries(top)) cur[k] = (cur[k] ?? 0) + v * n;
      continue;
    }
    const em = /^([A-Z][a-z]?)(\d*)/.exec(s.slice(i));
    if (!em) return null;
    const cur = stack[stack.length - 1];
    cur[em[1]] = (cur[em[1]] ?? 0) + (em[2] ? Number(em[2]) : 1);
    i += em[0].length;
  }
  return stack.length === 1 ? stack[0] : null;
}

/** Split a side "2H2 + O2" on " + " (a plus with spaces), keeping charges like Na+ intact. */
function splitSide(side: string): string[] {
  return side.split(/\s+\+\s+/).map((x) => x.trim()).filter(Boolean);
}

/** Check one reaction line. Null when the line is not a single reaction we can read. */
export function checkBalance(line: string): Balance | null {
  const t = line.trim();
  const m = ARROWS.exec(t);
  if (!m) return null;
  const left = t.slice(0, m.index), right = t.slice(m.index + m[0].length);
  if (ARROWS.test(right)) return null;
  const L = splitSide(left).map(parseSpecies), R = splitSide(right).map(parseSpecies);
  if (!L.length || !R.length || L.some((x) => !x) || R.some((x) => !x)) return null;
  const tally = (side: (Species | null)[]) => {
    const a: Record<string, number> = {};
    let q = 0;
    for (const sp of side as Species[]) {
      for (const [k, v] of Object.entries(sp.atoms)) a[k] = (a[k] ?? 0) + v * sp.coef;
      q += sp.charge * sp.coef;
    }
    return { a, q };
  };
  const l = tally(L), r = tally(R);
  const els = [...new Set([...Object.keys(l.a), ...Object.keys(r.a)])].sort();
  const near = (x: number, y: number) => Math.abs(x - y) < 1e-9;
  const diffs = els.filter((e) => !near(l.a[e] ?? 0, r.a[e] ?? 0)).map((e) => ({ el: e, left: l.a[e] ?? 0, right: r.a[e] ?? 0 }));
  const chargeOk = near(l.q, r.q);
  return { ok: !diffs.length && chargeOk, diffs, charge: chargeOk ? undefined : { left: l.q, right: r.q } };
}

const SUB: Record<string, string> = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉' };
const SUP: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻' };

/** "2H2 + O2 -> 2H2O" → "2H₂ + O₂ → 2H₂O"; "SO4^2-" → "SO₄²⁻". */
export function chemToUnicode(s: string): string {
  return s
    .replace(/\^\{?(\d*[+-])\}?/g, (_m, c: string) => c.split('').map((x) => SUP[x] ?? x).join(''))
    .replace(/([A-Za-z)\]])(\d+)/g, (_m, a: string, n: string) => a + n.split('').map((x) => SUB[x]).join(''))
    .replace(/<=>|<-->/g, '⇌')
    .replace(/<->/g, '↔')
    .replace(/->/g, '→')
    .replace(/<-/g, '←');
}
