import type { Block, PageKind } from './types';
import { makeBlock, txt, h } from './blocks/defaults';
import { uid } from './util/id';
import {
  FileText, Calculator, FlaskConical, HardHat, BookOpen, Users, Scale, ListChecks, CalendarDays, Zap, ClipboardList, Stamp,
  type LucideIcon
} from 'lucide-react';

export interface KindDef {
  id: PageKind;
  name: string;
  icon: LucideIcon;
  blurb: string;
  header: string[]; // header field labels
  blocks: () => Block[];
  printTitleBlock?: boolean;
}

const section = (title: string) => makeBlock('section', { title });
const callout = (type: string, text = '') => makeBlock('callout', { type, text });

export const KINDS: KindDef[] = [
  {
    id: 'free', name: 'Free note', icon: FileText, blurb: 'An empty page', header: [],
    blocks: () => [txt('')]
  },
  {
    id: 'calc', name: 'Calculation sheet', icon: Calculator, blurb: 'Title block, inputs, calculation, results, references',
    header: ['Project', 'Subject', 'Calc no.', 'By', 'Date'], printTitleBlock: true,
    blocks: () => [
      section('Inputs'),
      makeBlock('calc', { source: '' }),
      section('Calculation'),
      txt(''),
      section('Results'),
      txt(''),
      section('References'),
      txt('')
    ]
  },
  {
    id: 'experiment', name: 'Experiment record', icon: FlaskConical, blurb: 'Objective, setup, data log, observations, conclusion',
    header: ['Experiment no.', 'Sample ID', 'Operator', 'Date'],
    blocks: () => [
      section('Objective'), txt(''),
      section('Setup'), txt(''),
      section('Data log'), makeBlock('datalog'),
      section('Observations'), txt(''),
      section('Conclusion'), txt('')
    ]
  },
  {
    id: 'site', name: 'Site / inspection note', icon: HardHat, blurb: 'Location, photos, readings, punch items',
    header: ['Location', 'Equipment no.', 'Inspector', 'Date'],
    blocks: () => [
      makeBlock('stamp', { kind: 'time', at: Date.now() }),
      section('Location'), txt(''),
      section('Photos'), makeBlock('image'),
      section('Readings'), makeBlock('datalog'),
      section('Punch items'), makeBlock('checklist')
    ]
  },
  {
    id: 'literature', name: 'Literature note', icon: BookOpen, blurb: 'Citation, summary, excerpts, my questions',
    header: ['Citation', 'Year'],
    blocks: () => [
      section('Summary'), txt(''),
      section('Excerpts'), makeBlock('quote'),
      section('My questions'), callout('question')
    ]
  },
  {
    id: 'meeting', name: 'Meeting minutes', icon: Users, blurb: 'Attendees, decisions, actions',
    header: ['Date', 'Time', 'Attendees', 'Location'],
    blocks: () => [
      section('Agenda'), txt('', 'bullet'),
      section('Decisions'), callout('decision'),
      section('Actions'), makeBlock('checklist', { items: [{ id: uid(), text: '', done: false, owner: '', due: '' }] })
    ]
  },
  {
    id: 'decision', name: 'Decision record', icon: Scale, blurb: 'Context, options, decision, consequences',
    header: ['ID', 'Deciders', 'Date'],
    blocks: () => [
      section('Context'), txt(''),
      section('Options'), txt('', 'numbered'),
      section('Decision'), callout('decision'),
      section('Consequences'), txt('', 'bullet')
    ]
  },
  {
    id: 'procedure', name: 'Procedure / checklist', icon: ListChecks, blurb: 'Numbered steps with tick boxes and sign-off',
    header: ['Procedure no.', 'Equipment', 'Performed by', 'Date'],
    blocks: () => [
      section('Preconditions'), makeBlock('checklist'),
      section('Steps'), makeBlock('checklist', { items: [1, 2, 3].map((n) => ({ id: uid(), text: `Step ${n}`, done: false })) }),
      section('Sign-off'), makeBlock('stamp', { kind: 'signature', at: Date.now() })
    ]
  }
];

export const SYSTEM_KINDS: Record<string, { name: string; icon: LucideIcon }> = {
  journal: { name: 'Journal day', icon: CalendarDays },
  capture: { name: 'Capture', icon: Zap },
  register: { name: 'Register', icon: ClipboardList }
};

export function kindDef(kind: PageKind): KindDef | undefined {
  return KINDS.find((k) => k.id === kind);
}

export function kindName(kind: PageKind): string {
  return kindDef(kind)?.name ?? SYSTEM_KINDS[kind]?.name ?? (kind.startsWith('custom:') ? 'Custom' : 'Note');
}

export function kindIcon(kind: PageKind): LucideIcon {
  return kindDef(kind)?.icon ?? SYSTEM_KINDS[kind]?.icon ?? (kind.startsWith('custom:') ? Stamp : FileText);
}
