// Parts of a printed engineering sheet: title block, revision table, status stamp, reference list.
import { Lock, CheckCircle2, SearchCheck, PencilLine } from 'lucide-react';
import type { Notebook, Page, Revision, StatusState } from '../../types';
import { statusLabel } from '../../store';
import { isoDate } from '../../util/dates';
import { citationText, type RefEntry } from './references';

export interface RevRow {
  rev: string;
  date: string;
  by: string;
  checked: string;
  status: StatusState;
  description: string;
}

/** One row per revision letter, from issued revisions and the status log. */
export function revisionRows(page: Page, revisions: Revision[]): RevRow[] {
  const letters = new Set<string>();
  for (const r of revisions) letters.add(r.rev);
  for (const e of page.statusLog) letters.add(e.rev);
  letters.add(page.rev);
  const rows: RevRow[] = [];
  for (const rev of [...letters].sort()) {
    const evs = page.statusLog.filter((e) => e.rev === rev);
    const issued = revisions.filter((r) => r.rev === rev).at(-1);
    const last = evs.at(-1);
    const checked = [...evs].reverse().find((e) => e.state === 'checked');
    const status: StatusState = rev === page.rev ? page.status : issued ? 'issued' : last?.state ?? 'draft';
    const at = issued?.at ?? last?.at ?? (rev === page.rev ? page.updatedAt : page.createdAt);
    const by = issued?.by ?? evs.find((e) => e.state === 'issued')?.by ?? page.header.By ?? evs[0]?.by ?? '';
    const notes = [issued?.note, ...evs.map((e) => e.note)].filter((n): n is string => !!n && !/^Started Rev/.test(n));
    const description = notes.at(-1) ?? (rev === 'A' ? (status === 'issued' ? 'First issue' : 'Preliminary') : evs.find((e) => /^Started Rev/.test(e.note ?? '')) ? `Revised (from Rev ${String.fromCharCode(rev.charCodeAt(0) - 1)})` : 'Revision');
    rows.push({ rev, date: isoDate(at), by, checked: checked?.by ?? '', status, description });
  }
  return rows;
}

const STATUS_ICON = { draft: PencilLine, check: SearchCheck, checked: CheckCircle2, issued: Lock } as const;

export function StatusStamp({ page, big = false }: { page: Page; big?: boolean }) {
  const Icon = STATUS_ICON[page.status];
  const ev = [...page.statusLog].reverse().find((e) => e.state === page.status && e.rev === page.rev);
  return (
    <span className={`ps-stamp st-${page.status}` + (big ? ' big' : '')}>
      <Icon size={big ? 14 : 10} strokeWidth={2.4} />
      <span className="ps-stamp-word">{page.status === 'check' ? 'For check' : statusLabel(page.status)}</span>
      <span className="ps-stamp-rev">Rev {page.rev}</span>
      {big && ev && <span className="ps-stamp-meta">{ev.by} · {isoDate(ev.at)}</span>}
    </span>
  );
}

const pick = (h: Record<string, string>, ...keys: string[]) => {
  for (const k of keys) {
    const hit = Object.keys(h).find((x) => x.toLowerCase() === k.toLowerCase());
    if (hit && h[hit]) return h[hit];
  }
  return '';
};

/** Formal engineering title block, repeated on every sheet. */
export function TitleBlock({ page, notebook, sheet, sheets, logo }: { page: Page; notebook?: Notebook; sheet: number; sheets: number; logo?: string }) {
  const h = page.header;
  const checked = [...page.statusLog].reverse().find((e) => e.state === 'checked' && e.rev === page.rev);
  const cell = (label: string, value: string, cls = '') => (
    <div className={'tbk-cell ' + cls}>
      <span className="tbk-label">{label}</span>
      <span className="tbk-value">{value || '—'}</span>
    </div>
  );
  return (
    <div className="tbk">
      <div className="tbk-logo">
        {logo ? <img src={logo} alt="" /> : <span className="tbk-nb">{notebook?.icon} </span>}
        <span className="tbk-nbname">{notebook?.title ?? ''}</span>
      </div>
      {cell('Project', pick(h, 'Project', 'Job', 'Location') || notebook?.title || '', 'tbk-project')}
      {cell('Calc no.', pick(h, 'Calc no.', 'Experiment no.', 'Doc no.', 'Equipment no.'))}
      {cell('Rev', page.rev, 'tbk-rev')}
      <div className="tbk-cell tbk-sheet">
        <span className="tbk-label">Sheet</span>
        <span className="tbk-value"><b>{sheet}</b> of {sheets}</span>
      </div>
      {cell('Subject', pick(h, 'Subject', 'Objective', 'Equipment no.', 'Sample ID'), 'tbk-subject')}
      {cell('By', pick(h, 'By', 'Operator', 'Inspector', 'Author'))}
      {cell('Checked', checked?.by ?? '')}
      {cell('Date', pick(h, 'Date') || isoDate(page.updatedAt))}
      <div className="tbk-cell tbk-title">
        <span className="tbk-label">Title</span>
        <span className="tbk-value">{page.title || 'Untitled'}</span>
      </div>
      <div className="tbk-cell tbk-status">
        <span className="tbk-label">Status</span>
        <StatusStamp page={page} />
      </div>
    </div>
  );
}

export function RevisionTable({ rows }: { rows: RevRow[] }) {
  return (
    <table className="ps-revtable">
      <caption>Revisions</caption>
      <thead>
        <tr><th>Rev</th><th>Date</th><th>By</th><th>Checked</th><th>Status</th><th>Description</th></tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.rev}>
            <td className="ps-rev">{r.rev}</td>
            <td className="tnum">{r.date}</td>
            <td>{r.by || '—'}</td>
            <td>{r.checked || '—'}</td>
            <td><span className={'ps-st st-' + r.status}>{r.status === 'check' ? 'For check' : statusLabel(r.status)}</span></td>
            <td>{r.description}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ReferenceList({ refs, title = 'References' }: { refs: RefEntry[]; title?: string }) {
  if (!refs.length) return null;
  return (
    <section className="ps-refs">
      <h2>{title}</h2>
      <ol>
        {refs.map((r) => (
          <li key={r.sourceId}>
            <span className="ps-ref-n">[{r.n}]</span>
            <span className="ps-ref-text">
              {citationText(r.source)}
              {r.locators.length > 0 && <span className="ps-ref-loc"> — {r.locators.join('; ')}</span>}
              {r.where.length > 0 && <span className="ps-ref-where"> Cited for: {r.where.join(', ')}</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
