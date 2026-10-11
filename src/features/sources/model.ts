// Source presentation helpers: icons, labels and formatted citations. Pure functions, no React state.
import {
  BookMarked, BookOpen, DraftingCompass, FileSymlink, FileText, Gauge, Globe, Landmark, Lightbulb, Sheet, type LucideIcon
} from 'lucide-react';
import type { DocType, Source, SourceKind } from '../../types';
import { useStore } from '../../store';

export const KIND_META: Record<SourceKind, { label: string; plural: string; icon: LucideIcon; hint: string }> = {
  document: { label: 'Document', plural: 'Documents', icon: BookMarked, hint: 'Standard, paper, datasheet, drawing, book' },
  measurement: { label: 'Measurement', plural: 'Measurements', icon: Gauge, hint: 'Instrument, date and person' },
  page: { label: 'Page', plural: 'Pages', icon: FileSymlink, hint: 'Another page in this vault' },
  assumption: { label: 'Assumption', plural: 'Assumptions', icon: Lightbulb, hint: 'An explicit, stated assumption' }
};

export const DOC_META: Record<DocType, { label: string; plural: string; icon: LucideIcon; tone: string }> = {
  standard: { label: 'Standard', plural: 'Standards', icon: Landmark, tone: 'accent' },
  paper: { label: 'Paper', plural: 'Papers', icon: FileText, tone: 'violet' },
  datasheet: { label: 'Datasheet', plural: 'Datasheets', icon: Sheet, tone: 'teal' },
  drawing: { label: 'Drawing', plural: 'Drawings', icon: DraftingCompass, tone: 'teal' },
  book: { label: 'Book', plural: 'Books', icon: BookOpen, tone: 'violet' },
  web: { label: 'Web page', plural: 'Web pages', icon: Globe, tone: 'accent' },
  other: { label: 'Document', plural: 'Other documents', icon: BookMarked, tone: 'accent' }
};

export const DOC_TYPES = Object.keys(DOC_META) as DocType[];
export const SOURCE_KINDS = Object.keys(KIND_META) as SourceKind[];

/** Colour family for a source (token suffix: accent, violet, teal, amber, green). */
export function sourceTone(s?: Source): string {
  if (!s) return 'red';
  if (s.superseded) return 'amber';
  if (s.kind === 'measurement') return 'green';
  if (s.kind === 'assumption') return 'amber';
  if (s.kind === 'page') return 'accent';
  return DOC_META[s.docType ?? 'other']?.tone ?? 'accent';
}

export function sourceIcon(s?: Source): LucideIcon {
  if (!s) return BookMarked;
  if (s.kind === 'document') return DOC_META[s.docType ?? 'other']?.icon ?? BookMarked;
  return KIND_META[s.kind]?.icon ?? BookMarked;
}

/** "Standard", "Measurement", "Paper"… */
export function typeLabel(s: Source): string {
  if (s.kind === 'document') return DOC_META[s.docType ?? 'other']?.label ?? 'Document';
  return KIND_META[s.kind].label;
}

/** First author's family name: "Brennen, C. E." → "Brennen"; "Christopher Brennen" → "Brennen". */
export function firstAuthorSurname(authors?: string): string {
  if (!authors) return '';
  const first = splitAuthors(authors)[0] ?? '';
  if (first.includes(',')) return first.split(',')[0].trim();
  const parts = first.trim().split(/\s+/);
  return parts[parts.length - 1] ?? '';
}

/** Authors are stored as "Family, Given; Family, Given" (also accepts " and "). */
export function splitAuthors(authors?: string): string[] {
  if (!authors) return [];
  return authors.split(/\s*;\s*|\s+and\s+/i).map((a) => a.trim()).filter(Boolean);
}

export function etAl(authors?: string): string {
  const list = splitAuthors(authors);
  if (!list.length) return '';
  const sur = list.map((a) => (a.includes(',') ? a.split(',')[0].trim() : a.split(/\s+/).at(-1)!));
  if (sur.length === 1) return sur[0];
  if (sur.length === 2) return `${sur[0]} & ${sur[1]}`;
  return `${sur[0]} et al.`;
}

const clip = (s: string, n = 30) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

/** Short label for chips: identifier, "Brennen 1994", the page title or a clipped title. */
export function shortLabel(s?: Source, pageTitle?: string): string {
  if (!s) return 'Missing source';
  if (s.identifier) return s.identifier;
  if (s.kind === 'page') return clip(pageTitle ?? s.title, 32);
  if (s.kind === 'assumption') return 'Assumed';
  if (s.kind === 'measurement' && s.instrument && s.title === `Measured with ${s.instrument}`) return clip(s.instrument);
  if (s.kind === 'document' && s.authors && s.year) return `${etAl(s.authors)} ${s.year}`;
  return clip(s.title || 'Untitled source');
}

/** Full citation as one line of text (author-date style). */
export function fullCitation(s: Source, pageTitle?: string): string {
  if (s.kind === 'measurement') {
    const bits = [s.title, s.instrument, s.measuredBy && `by ${s.measuredBy}`, s.measuredAt && new Date(s.measuredAt).toLocaleDateString()];
    return bits.filter(Boolean).join(', ') + '.';
  }
  if (s.kind === 'assumption') return `Assumption: ${s.title}${/[.!?]$/.test(s.title) ? '' : '.'}`;
  if (s.kind === 'page') return `See page “${pageTitle ?? s.title}”.`;
  const parts: string[] = [];
  if (s.authors) parts.push(`${s.authors.replace(/\s*;\s*/g, '; ')}${s.year ? ` (${s.year})` : ''}.`);
  if (s.identifier) parts.push(`${s.identifier}.`);
  parts.push(`${s.title}${/[.!?]$/.test(s.title) ? '' : '.'}`);
  if (s.container) {
    let c = s.container;
    if (s.volume) c += ` ${s.volume}`;
    if (s.issue) c += `(${s.issue})`;
    if (s.pageRange) c += `, ${s.pageRange}`;
    parts.push(c + '.');
  }
  if (s.publisher) parts.push(`${s.publisher}${!s.authors && s.year ? `, ${s.year}` : ''}.`);
  else if (!s.authors && s.year) parts.push(`${s.year}.`);
  if (s.doi) parts.push(`doi:${s.doi}`);
  else if (s.url) parts.push(s.url);
  return parts.join(' ');
}

/** Turn a locator like "p. 21", "pp. 21–23", "page 4" or "21" into a page number. */
export function locatorPage(locator?: string): number | undefined {
  if (!locator) return undefined;
  const m = locator.match(/\bp(?:p|ages?|g)?\.?\s*(\d+)/i) ?? locator.match(/^\s*(\d+)\s*$/);
  return m ? Math.max(1, parseInt(m[1], 10)) : undefined;
}

/** Live title of a page-kind source's page. */
export function usePageTitle(s?: Source): string | undefined {
  return useStore((st) => (s?.kind === 'page' && s.pageId ? st.pages[s.pageId]?.title : undefined));
}

/** Text used to match a source in search boxes. */
export function sourceHaystack(s: Source): string {
  return [s.title, s.identifier, s.authors, s.year, s.publisher, s.doi, s.container, s.instrument, s.summary, typeLabel(s)].filter(Boolean).join(' ').toLowerCase();
}
