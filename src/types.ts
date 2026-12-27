// Core data model for UniNote. Everything persisted lives in these shapes.
// Containers: Vault > Notebook > Page > Block. Cross-cutting: Quantity, Source, Link, Tag.

export type ID = string;

export type UnitSystem = 'SI' | 'US';
export type PaperStyle = 'blank' | 'ruled' | 'grid' | 'engineering' | 'isometric' | 'dot';
export type ThemeName = 'paper' | 'dark' | 'sunlight';

/** What the vault is for; sets the sample notes and which page kinds come first. */
export type UseCase = 'student' | 'engineer' | 'researcher' | 'professional';

export interface VaultSettings {
  units: UnitSystem;
  paper: PaperStyle;
  theme: ThemeName;
  fieldMode: boolean;
  reduceMotion: boolean;
  textScale: number; // 0.8 – 2.0
  decimal: '.' | ',';
  author: string; // name used on stamps, ticks and history
  sigFigs: number;
  backupIntervalDays: number;
  lastBackupAt?: number;
  onboarded: boolean;
  lockPin?: string; // optional app lock (prototype: stored as-is)
  dock: 'left' | 'right'; // pen palette dock side
  useCase?: UseCase;
  dueBadge?: boolean; // count of due actions on the app icon (default on)
}

export interface Vault {
  id: ID;
  name: string;
  createdAt: number;
  settings: VaultSettings;
}

export type SystemNotebook = 'scratch' | 'journal';

export interface PropertyDef {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'choice';
  options?: string[];
}

export interface Notebook {
  id: ID;
  vaultId: ID;
  title: string;
  icon: string; // emoji or short glyph
  color: string; // css colour token name e.g. 'blue'
  order: number;
  createdAt: number;
  updatedAt: number;
  system?: SystemNotebook;
  properties?: PropertyDef[];
  print?: { paper: 'A4' | 'Letter' | 'A3'; margins: number; logo?: string };
  trashed?: boolean;
  sample?: number; // part of the sample notes; the time they were added
}

export type PageKind =
  | 'free'
  | 'calc'
  | 'experiment'
  | 'site'
  | 'literature'
  | 'meeting'
  | 'decision'
  | 'procedure'
  | 'lecture'
  | 'problem'
  | 'lab'
  | 'formula'
  | 'journal'
  | 'capture'
  | 'register'
  | `custom:${string}`;

export type StatusState = 'draft' | 'check' | 'checked' | 'issued';

export interface StatusEvent {
  state: StatusState;
  by: string;
  at: number;
  rev: string;
  note?: string;
}

export interface Comment {
  id: ID;
  blockId?: ID; // margin comment anchor, undefined = page level
  text: string;
  author: string;
  at: number;
  resolved?: boolean;
  replies?: { id: ID; text: string; author: string; at: number }[];
}

export interface Page {
  id: ID;
  vaultId: ID;
  notebookId: ID;
  parentId: ID | null;
  order: number;
  title: string;
  kind: PageKind;
  icon?: string;
  createdAt: number;
  updatedAt: number;
  blocks: Block[];
  header: Record<string, string>; // header fields of its kind (project, subject, by, date …)
  props: Record<string, string>; // notebook-defined typed properties
  tags: string[];
  status: StatusState;
  statusLog: StatusEvent[];
  rev: string; // 'A', 'B' …
  locked: boolean; // true when issued
  sealed?: { at: number; by: string }; // sealed journal day / record: append-only
  journalDate?: string; // ISO yyyy-mm-dd for journal pages
  pinned?: boolean;
  paper?: PaperStyle;
  sigFigs?: number;
  unitSystem?: UnitSystem; // page-level override
  showWorking?: boolean;
  comments: Comment[];
  capture?: { at: number; place?: { lat: number; lon: number } };
  trashed?: boolean;
  trashedAt?: number;
  trashedWith?: ID; // notebook whose deletion trashed this page; restoring that notebook brings it back
  trashedKids?: ID[]; // sub-pages moved up when this page was trashed; restoring it re-attaches them
  aliases?: string[]; // earlier titles, so links that could not be rewritten still resolve
  renamedFrom?: string; // title before a rename still being typed
  sample?: number; // part of the sample notes; equal to updatedAt until someone edits the page
}

// ---------------------------------------------------------------- Blocks

export type BlockType =
  | 'text'
  | 'checklist'
  | 'callout'
  | 'code'
  | 'quote'
  | 'equation'
  | 'calc'
  | 'table'
  | 'datalog'
  | 'plot'
  | 'property'
  | 'chemistry'
  | 'sketch'
  | 'diagram'
  | 'image'
  | 'file'
  | 'audio'
  | 'mirror'
  | 'section'
  | 'stamp';

export interface Block<T = any> {
  id: ID;
  type: BlockType;
  data: T;
  sources?: SourceRef[];
  createdAt: number;
  updatedAt: number;
  keepWhole?: boolean; // print: don't break across sheets
  wide?: boolean; // break out to full width
  margin?: InkStroke[]; // margin ink beside the block
  changed?: boolean; // amber "changed" dot until next revision
}

// Per-type data shapes. Block modules own their behaviour; these are the stored shapes.

export type TextVariant = 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'bullet' | 'numbered';
export interface TextData {
  text: string; // inline markdown: **b** *i* `code` $math$ [[Page]] ((blockId)) @[Source](id) #tag
  variant: TextVariant;
  indent?: number;
}

export interface ChecklistItem {
  id: ID;
  text: string;
  done: boolean;
  doneBy?: string;
  doneAt?: number;
  owner?: string;
  due?: string; // ISO date
  indent?: number; // 0–4, Tab / Shift+Tab
}
export interface ChecklistData {
  items: ChecklistItem[];
  signoff?: { by: string; at: number };
}

export type CalloutType = 'assumption' | 'question' | 'decision' | 'warning' | 'verify' | 'note';
export interface CalloutData {
  type: CalloutType;
  text: string;
  resolved?: boolean; // register status: open / closed
}

export interface CodeData {
  code: string;
  language: string;
}

export interface QuoteData {
  text: string;
  sourceId?: ID;
  locator?: string; // page or clause
}

export interface EquationData {
  latex: string;
  label?: string;
  numbered: boolean;
  /** Formula sheets: the equation this one was collected from. */
  origin?: { pageId: ID; blockId: ID; latex: string }; // latex as it was when collected
}

export interface CalcData {
  source: string; // multi-line "name = expr" text
  frozen?: Record<string, string>; // line name -> frozen formatted result
  units?: Record<string, string>; // line name -> preferred display unit
  sigFigs?: Record<string, number>; // per-line override
  lineSources?: Record<string, SourceRef[]>; // per-input sourcing
  /** Borrowed values (@Page.name) as first seen: key "<pageId>.<name>[.<prop>]" — warns when the origin changes. */
  refs?: Record<string, { pageId: ID; value: string; si?: number }>;
  /** Per-block "show the working" (overrides page.showWorking when set). */
  working?: boolean;
  /** Lines whose result moved because an input elsewhere changed (the amber "changed" dot); cleared when the page is issued. */
  ripple?: Record<string, true>;
}

export type ColumnType = 'text' | 'number' | 'date' | 'choice' | 'time' | 'formula';
export interface TableColumn {
  id: ID;
  name: string;
  type: ColumnType;
  unit?: string;
  options?: string[];
  formula?: string; // for type formula, e.g. "T_out - T_in"
  width?: number;
  total?: 'sum' | 'avg' | 'min' | 'max' | 'none'; // totals-row function for numeric columns
}
export interface TableData {
  title?: string;
  name?: string; // calc-referenceable name e.g. 'water'
  columns: TableColumn[];
  rows: { id: ID; cells: Record<ID, string> }[];
  totals?: boolean;
  /** Per-cell sources: row id → column id → refs ("says who?" for a single value). */
  cellSources?: Record<ID, Record<ID, SourceRef[]>>;
}

export interface DataLogData extends TableData {
  running?: boolean;
  startedAt?: number; // epoch ms when recording was last started
}

export interface PlotSeries {
  y: ID; // column id
  label?: string;
  color?: string;
}
export interface PlotData {
  mode: 'table' | 'function';
  tableBlockId?: ID;
  x?: ID; // column id
  series: PlotSeries[];
  fn?: string; // e.g. "sin(x)*x"
  domain?: [number, number];
  xLog?: boolean;
  yLog?: boolean;
  title?: string;
  xLabel?: string;
  yLabel?: string;
  chart: 'line' | 'scatter';
  timeAxis?: 'elapsed' | 'clock'; // time columns on x: minutes from first row, or clock labels
  height?: number;
}

export interface PropertyCardData {
  name: string; // calc identifier, e.g. 'steel'
  title: string;
  category: 'material' | 'fluid' | 'component' | 'other';
  props: { key: string; label?: string; value: string }[]; // value is a quantity string e.g. "250 MPa"
  note?: string; // e.g. "Reference values — verify for your design"
  reference?: string; // where reference values came from, e.g. "CODATA 2018"
}

export interface ChemistryData {
  text: string; // e.g. "2H2 + O2 -> 2H2O"
}

export interface InkPoint {
  x: number;
  y: number;
  p?: number; // pressure 0..1 (pen only; absent for mouse/touch)
}
/** One ink stroke or geometric mark. Coordinates are in the surface's design units (see each surface). */
export interface InkStroke {
  id: ID;
  tool: 'pen' | 'highlighter';
  /** Pen colour name ('ink' | 'blue' | 'red' | 'green' | 'amber' | 'violet' | 'teal' — theme-aware) or any CSS colour. */
  color: string;
  /** Line width in design units. For `text` / `callout` it is the font size. */
  width: number;
  /** Freehand: the sampled points. line/arrow/dimension/callout: [a, b]. rect/ellipse: two opposite corners of the
   *  unrotated box. text: [anchor]. */
  points: InkPoint[];
  shape?: 'line' | 'rect' | 'ellipse' | 'arrow' | 'dimension' | 'text' | 'callout';
  text?: string; // for text / dimension value / callout. Dimension values may be "{{name}}" (a page quantity) or "4.2 m"
  rot?: number; // rect / ellipse rotation about the box centre, radians
  measured?: boolean; // image measure: the value is computed live from ImageData.scale
}
export interface SketchData {
  strokes: InkStroke[];
  paper: 'blank' | 'grid' | 'isometric' | 'log' | 'polar' | 'dot';
  height: number;
  caption: string;
  bg?: string; // optional background image file id (sketch over photo)
  width?: number; // design width the strokes are drawn in (default 720); the drawing scales to the layout
  bgOpacity?: number; // 0..1, background photo opacity (default 0.85)
}

export interface DiagramNode {
  id: ID;
  kind: string; // stencil symbol id
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  rot?: number; // degrees, multiples of 90 (symbols such as resistors, valves, supports)
}
export interface DiagramEdge {
  id: ID;
  from: ID;
  to: ID;
  label?: string;
  arrow?: boolean;
  routing?: 'ortho' | 'straight'; // default: the diagram's routing
  fromPort?: 'n' | 'e' | 's' | 'w'; // default: nearest side
  toPort?: 'n' | 'e' | 's' | 'w';
  dashed?: boolean;
}
export interface DiagramData {
  stencil: 'flowchart' | 'block' | 'freebody' | 'circuit' | 'pid' | 'truss';
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  height: number;
  caption: string;
  width?: number; // design width (default 720)
  routing?: 'ortho' | 'straight'; // default 'ortho'
}

export interface ImageData {
  fileId?: ID;
  fileIds?: ID[]; // burst of photos (capture)
  caption: string;
  /** Annotations on the main photo (fileId, or fileIds[0]). Coordinates: the photo is 1000 units wide. */
  annotations: InkStroke[];
  /** Measuring: annotation units per real unit. */
  scale?: { pxPerUnit: number; unit: string; refLength?: number };
  /** Display width in percent of the column: 35 (S) | 55 (M) | 75 (L) | 100 (full). Default 100. */
  width?: number;
  /** Natural aspect ratio (height / width) per file id, cached for layout and annotation coordinates. */
  aspects?: Record<ID, number>;
  /** Burst photos: per-photo captions, annotations and scale for files other than the main one. */
  captions?: Record<ID, string>;
  marks?: Record<ID, InkStroke[]>;
  scales?: Record<ID, { pxPerUnit: number; unit: string; refLength?: number }>;
}

export interface FileData {
  fileId?: ID;
  name: string;
  size?: number;
  mime?: string;
  sourceId?: ID;
  addedAt?: number; // when the file was attached
}

export interface AudioData {
  fileId?: ID;
  duration?: number;
  markers: { t: number; label: string }[];
  caption: string;
  peaks?: number[]; // 0..1 level samples for the waveform (about 10 per second)
  recordedAt?: number;
  /** Blocks written while this was being recorded, with the second each was first touched. */
  links?: { blockId: ID; t: number }[];
}

export interface MirrorData {
  pageId?: ID;
  blockId?: ID;
}

export interface SectionData {
  title: string;
  collapsed?: boolean;
  newSheet?: boolean;
}

export interface StampData {
  kind: 'time' | 'date' | 'place' | 'signature' | 'addendum';
  at: number;
  by?: string;
  place?: { lat: number; lon: number; label?: string };
  text?: string;
}

// ---------------------------------------------------------------- Sources & Library

export type SourceKind = 'document' | 'measurement' | 'page' | 'assumption';
export type DocType = 'standard' | 'paper' | 'datasheet' | 'drawing' | 'book' | 'web' | 'other';

export interface Source {
  id: ID;
  vaultId: ID;
  kind: SourceKind;
  docType?: DocType;
  title: string;
  authors?: string;
  year?: string;
  publisher?: string;
  doi?: string;
  url?: string;
  identifier?: string; // e.g. "ISO 5167-2:2003"
  fileId?: ID; // attached PDF
  summary?: string;
  instrument?: string; // measurement
  measuredBy?: string;
  measuredAt?: number;
  pageId?: ID; // kind: page
  supersededBy?: ID;
  superseded?: boolean;
  createdAt: number;
  updatedAt: number;
  bibtex?: string;
  bibKey?: string; // citation key for BibTeX export
  container?: string; // journal / book title / proceedings
  volume?: string;
  issue?: string;
  pageRange?: string; // e.g. "112-130"
  /** PDF highlights; rects are [x, y, w, h] as fractions of the page width / height; page is 1-based. */
  highlights?: { id: ID; page: number; rects: number[][]; text: string; at: number; blockId?: ID; pageId?: ID }[];
  lastPage?: number; // last page read in the PDF reader
  sample?: number; // part of the sample notes
  /** Ink drawn over the PDF in the reader: page number (1-based) → strokes in page-relative units (width 1000). */
  ink?: Record<number, InkStroke[]>;
}

export interface SourceRef {
  sourceId: ID;
  locator?: string; // clause / page / table
}

// ---------------------------------------------------------------- History

export interface Snapshot {
  id: ID;
  pageId: ID;
  at: number;
  title: string;
  blocks: Block[];
  header: Record<string, string>;
  author: string;
}

export interface Revision {
  id: ID;
  pageId: ID;
  rev: string;
  at: number;
  by: string;
  status: StatusState;
  title: string;
  blocks: Block[];
  header: Record<string, string>;
  note?: string;
}

export interface FileRec {
  id: ID;
  vaultId: ID;
  name: string;
  mime: string;
  size: number;
  blob: Blob;
  createdAt: number;
  text?: string; // extracted PDF text for search
}

export interface SavedView {
  id: ID;
  vaultId: ID;
  name: string;
  query: string;
  icon?: string;
  sample?: number; // part of the sample notes
}

export interface CustomKind {
  id: ID;
  vaultId: ID;
  name: string;
  icon: string;
  header: string[];
  blocks: Block[];
}

/** A question and answer reviewed on a spaced schedule (features/study). Text is inline markup; `$$…$$` is display maths. */
export interface StudyCard {
  id: ID;
  vaultId: ID;
  front: string;
  back: string;
  pageId?: ID; // where it came from
  blockId?: ID;
  createdAt: number;
  updatedAt: number;
  due: string; // ISO date
  interval: number; // days until the next review after the last one; 0 = new or being relearned
  ease: number; // interval multiplier, 1.3 or more
  reps: number; // correct answers in a row
  lapses: number;
  reviewedAt?: number;
}
