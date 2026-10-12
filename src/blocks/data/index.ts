import { Table, Timer, LineChart, Package, Atom, Gauge, Droplets, Wind } from 'lucide-react';
import type { BlockDef } from '../../editor/types';
import type { TableData, DataLogData, PlotData, PropertyCardData, ChemistryData } from '../../types';
import { TableBlock } from './TableBlock';
import { DataLogBlock } from './DataLogBlock';
import { PlotBlock } from './PlotBlock';
import { PropertyBlock, propertyToText, propertyToMarkdown } from './PropertyBlock';
import { ChemistryBlock, chemToText, chemToMarkdown } from './ChemistryBlock';
import { tableToText, tableToMarkdown } from './model';
import { buildPlot, plotCSV, splitFns } from './plotData';
import { REFERENCE_SETS } from './reference';

export { evalTable, tableToCSV, tableToTSV, tableToText, tableToMarkdown, ident as columnIdent } from './model';
export { parseNumber, parseDelimited, detectDelimiter } from './csv';
export { REFERENCE_SETS } from './reference';
export { checkBalance, chemToUnicode } from './chem';

const ref = (id: string) => structuredClone(REFERENCE_SETS.find((r) => r.id === id)!.data);

const plotText = (d: PlotData) =>
  [d.title ?? '', d.xLabel ?? '', d.yLabel ?? '', d.mode === 'function' ? splitFns(d.fn).join(' ') : '', ...d.series.map((s) => s.label ?? '')].filter(Boolean).join(' ');

export const dataDefs: BlockDef[] = [
  {
    type: 'table', label: 'Table', description: 'Typed columns, formulas, totals', icon: Table, group: 'Numbers & math',
    keywords: ['grid', 'spreadsheet', 'csv', 'excel'], Component: TableBlock, wide: true,
    toText: (d: TableData) => tableToText(d),
    toMarkdown: (d: TableData) => tableToMarkdown(d)
  },
  {
    type: 'datalog', label: 'Data log', description: 'Time-stamped readings', icon: Timer, group: 'Numbers & math',
    keywords: ['log', 'readings', 'record', 'measurement', 'test'], Component: DataLogBlock, wide: true,
    toText: (d: DataLogData) => tableToText(d),
    toMarkdown: (d: DataLogData) => tableToMarkdown(d)
  },
  {
    type: 'plot', label: 'Plot', description: 'Chart a table or a function', icon: LineChart, group: 'Numbers & math',
    keywords: ['chart', 'graph', 'curve', 'function'], Component: PlotBlock, wide: true,
    toText: (d: PlotData) => plotText(d),
    toMarkdown: (d: PlotData, _b, page) => {
      const m = buildPlot(d, page);
      const what = d.mode === 'function' ? `f(x) = ${splitFns(d.fn).join('; ')} over [${d.domain?.join(', ')}]` : `${m.yLabel} against ${m.xLabel}`;
      const csv = plotCSV(m);
      return `*Plot${d.title ? `: ${d.title}` : ''} — ${what}${d.xLog || d.yLog ? ` (log ${[d.xLog && 'x', d.yLog && 'y'].filter(Boolean).join(', ')})` : ''}. Data:*` + (csv ? '\n\n```csv\n' + csv + '\n```' : '');
    }
  },
  {
    type: 'property', label: 'Property card', description: 'Material, fluid or component properties', icon: Package, group: 'Numbers & math',
    keywords: ['material', 'fluid', 'steel', 'constants', 'reference'], Component: PropertyBlock,
    presets: [
      { label: 'Physical constants', description: 'CODATA 2018 — g_n, c, h, k_B, R, σ …', icon: Gauge, keywords: ['codata', 'constant', 'physics'], data: ref('codata') },
      { label: 'Water (generic)', description: 'Textbook values at 20 °C — verify before use', icon: Droplets, keywords: ['water', 'fluid'], data: ref('water20') },
      { label: 'Air (generic)', description: 'Textbook values at 20 °C — verify before use', icon: Wind, keywords: ['air', 'gas'], data: ref('air20') }
    ],
    toText: (d: PropertyCardData) => propertyToText(d),
    toMarkdown: (d: PropertyCardData) => propertyToMarkdown(d)
  },
  {
    type: 'chemistry', label: 'Chemistry', description: 'Formulas and reactions', icon: Atom, group: 'Numbers & math',
    keywords: ['reaction', 'chem', 'formula', 'molecule', 'mhchem'], Component: ChemistryBlock,
    toText: (d: ChemistryData) => chemToText(d),
    toMarkdown: (d: ChemistryData) => chemToMarkdown(d)
  }
];
