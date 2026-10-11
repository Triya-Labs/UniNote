// Minimal BibTeX writer for the Library (used in vault archives).
import type { Source } from '../../types';

const esc = (s: string) => s.replace(/([{}%&#_$])/g, '\\$1');

function key(s: Source, used: Set<string>) {
  const words = s.title.match(/[A-Za-z]{4,}/g) ?? [];
  const lead = s.authors ?? s.publisher ?? s.identifier;
  const sur = (lead ? lead.split(/[,;& ]/)[0] : words[0] ?? '').replace(/[^A-Za-z0-9]/g, '') || 'src';
  const word = ((lead ? words[0] : words[1]) ?? '').toLowerCase();
  let k = `${sur.toLowerCase()}${s.year ?? ''}${word}`;
  let n = 1;
  while (used.has(k)) k = `${sur.toLowerCase()}${s.year ?? ''}${word}${String.fromCharCode(96 + ++n)}`;
  used.add(k);
  return k;
}

export function sourcesToBibtex(sources: Source[]): string {
  const used = new Set<string>();
  const out: string[] = [`% Library exported from UniNote on ${new Date().toISOString().slice(0, 10)}`, ''];
  for (const s of sources) {
    if (s.bibtex && /^\s*@/.test(s.bibtex)) { out.push(s.bibtex.trim(), ''); continue; }
    const type = s.kind !== 'document' ? 'misc' : s.docType === 'book' ? 'book' : s.docType === 'paper' ? 'article' : s.docType === 'standard' ? 'techreport' : 'misc';
    const f: [string, string | undefined][] = [
      ['title', s.title],
      ['author', s.authors?.split(/;\s*/).join(' and ')],
      ['year', s.year],
      [type === 'article' ? 'journal' : type === 'techreport' ? 'institution' : 'publisher', s.publisher],
      ['number', s.identifier],
      ['doi', s.doi],
      ['url', s.url],
      ['abstract', s.summary],
      ['note', s.kind === 'measurement' ? `Measurement${s.instrument ? ' with ' + s.instrument : ''}${s.measuredBy ? ', by ' + s.measuredBy : ''}` : s.kind === 'assumption' ? 'Assumption' : s.superseded ? 'Superseded' : undefined]
    ];
    out.push(`@${type}{${key(s, used)},`);
    for (const [k, v] of f) if (v) out.push(`  ${k} = {${esc(v)}},`);
    out.push('}', '');
  }
  return out.join('\n');
}
