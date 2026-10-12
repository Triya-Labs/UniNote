import {
  Type, Heading1, Heading2, Heading3, List, ListOrdered, ListChecks, Lightbulb, Info, HelpCircle, Gavel, AlertTriangle,
  SearchCheck, Code2, Quote, SeparatorHorizontal, Clock, CalendarDays, MapPin, PenLine, Copy, FilePlus2
} from 'lucide-react';
import type { BlockDef } from '../../editor/types';
import { TextBlock, textToMarkdown } from './TextBlock';
import { ChecklistBlock, checklistToText, checklistToMarkdown } from './ChecklistBlock';
import { CalloutBlock, CodeBlock, QuoteBlock, SectionBlock, StampBlock, MirrorBlock, CALLOUTS } from './misc';
import { inlineToText } from '../../editor/inline';
import { isoDateTime } from '../../util/dates';

export const coreDefs: BlockDef[] = [
  {
    type: 'text', label: 'Text', description: 'Plain paragraph with inline math and links', icon: Type, group: 'Writing',
    keywords: ['paragraph', 'p', 'plain'], Component: TextBlock,
    presets: [
      { label: 'Heading 1', icon: Heading1, keywords: ['h1', 'title'], data: { variant: 'h1' } },
      { label: 'Heading 2', icon: Heading2, keywords: ['h2', 'subtitle'], data: { variant: 'h2' } },
      { label: 'Heading 3', icon: Heading3, keywords: ['h3'], data: { variant: 'h3' } },
      { label: 'Bulleted list', icon: List, keywords: ['ul', 'bullet', 'list'], data: { variant: 'bullet' } },
      { label: 'Numbered list', icon: ListOrdered, keywords: ['ol', 'numbered', 'list'], data: { variant: 'numbered' } }
    ],
    toText: (d) => inlineToText(d.text),
    toMarkdown: (d) => textToMarkdown(d)
  },
  {
    type: 'checklist', label: 'Checklist', description: 'Tick-box items with owner and due date', icon: ListChecks, group: 'Writing',
    keywords: ['todo', 'task', 'action', 'checkbox'], Component: ChecklistBlock,
    toText: (d) => checklistToText(d), toMarkdown: (d) => checklistToMarkdown(d)
  },
  {
    type: 'callout', label: 'Callout', description: 'Assumption, question, decision, warning, to verify', icon: Lightbulb, group: 'Writing',
    keywords: ['note', 'admonition', 'highlight', 'register'], Component: CalloutBlock,
    presets: [
      { label: 'Assumption', icon: Info, keywords: ['assume'], data: { type: 'assumption' } },
      { label: 'Open question', icon: HelpCircle, keywords: ['question', 'ask'], data: { type: 'question' } },
      { label: 'Decision', icon: Gavel, keywords: ['decide', 'adr'], data: { type: 'decision' } },
      { label: 'Warning', icon: AlertTriangle, keywords: ['caution', 'danger'], data: { type: 'warning' } },
      { label: 'To verify', icon: SearchCheck, keywords: ['check', 'verify', 'tbc'], data: { type: 'verify' } }
    ],
    toText: (d) => `${CALLOUTS[d.type as keyof typeof CALLOUTS]?.label}: ${inlineToText(d.text)}`,
    toMarkdown: (d) => `> **${CALLOUTS[d.type as keyof typeof CALLOUTS]?.label}${d.resolved ? ' (closed)' : ''}:** ${d.text}`
  },
  {
    type: 'code', label: 'Code', description: 'Monospaced source with syntax colouring', icon: Code2, group: 'Writing',
    keywords: ['snippet', 'source', 'program'], Component: CodeBlock,
    toText: (d) => d.code, toMarkdown: (d) => '```' + d.language + '\n' + d.code + '\n```'
  },
  {
    type: 'quote', label: 'Quote / excerpt', description: 'Text taken from a source', icon: Quote, group: 'Writing',
    keywords: ['excerpt', 'citation', 'blockquote'], Component: QuoteBlock,
    toText: (d) => inlineToText(d.text), toMarkdown: (d) => '> ' + d.text.replace(/\n/g, '\n> ') + (d.locator ? `\n> — ${d.locator}` : '')
  },
  {
    type: 'section', label: 'Section break', description: 'Titled, collapsible divider', icon: SeparatorHorizontal, group: 'Structure',
    keywords: ['divider', 'hr', 'heading', 'sheet'], Component: SectionBlock,
    toText: (d) => d.title, toMarkdown: (d) => `---\n\n## ${d.title}`
  },
  {
    type: 'stamp', label: 'Stamp', description: 'Time, date, place or signature', icon: Clock, group: 'Structure',
    keywords: ['time', 'now', 'date', 'signature', 'sign', 'location'], Component: StampBlock,
    presets: [
      { label: 'Date stamp', icon: CalendarDays, keywords: ['today'], data: { kind: 'date' } },
      { label: 'Place stamp', icon: MapPin, keywords: ['gps', 'location', 'where'], data: { kind: 'place' } },
      { label: 'Signature', icon: PenLine, keywords: ['sign', 'lock'], data: { kind: 'signature' } },
      { label: 'Addendum', icon: FilePlus2, keywords: ['append', 'addendum'], data: { kind: 'addendum' } }
    ],
    toText: (d) => `${d.kind} ${isoDateTime(d.at)} ${d.by ?? ''} ${d.text ?? ''}`,
    toMarkdown: (d) => `*${d.kind === 'signature' ? `Signed: ${d.by ?? '—'}` : d.kind} — ${isoDateTime(d.at)}*${d.text ? '\n\n' + d.text : ''}`
  },
  {
    type: 'mirror', label: 'Mirror', description: 'Live view of a block from another page', icon: Copy, group: 'Structure',
    keywords: ['transclude', 'embed', 'sync', 'reference'], Component: MirrorBlock,
    toText: () => '', toMarkdown: (d) => `<!-- mirror of ${d.blockId} -->`
  }
];
