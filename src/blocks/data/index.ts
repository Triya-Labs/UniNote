import { Table, Timer, LineChart, Package, Atom } from 'lucide-react';
import type { BlockDef } from '../../editor/types';
import { Placeholder } from '../Placeholder';

export const dataDefs: BlockDef[] = [
  { type: 'table', label: 'Table', description: 'Typed columns, formulas, totals', icon: Table, group: 'Numbers & math', keywords: ['grid', 'spreadsheet', 'csv'], Component: Placeholder, wide: true },
  { type: 'datalog', label: 'Data log', description: 'Time-stamped readings', icon: Timer, group: 'Numbers & math', keywords: ['log', 'readings', 'record'], Component: Placeholder, wide: true },
  { type: 'plot', label: 'Plot', description: 'Chart a table or a function', icon: LineChart, group: 'Numbers & math', keywords: ['chart', 'graph'], Component: Placeholder, wide: true },
  { type: 'property', label: 'Property card', description: 'Material, fluid or component properties', icon: Package, group: 'Numbers & math', keywords: ['material', 'fluid', 'steel'], Component: Placeholder },
  { type: 'chemistry', label: 'Chemistry', description: 'Formulas and reactions', icon: Atom, group: 'Numbers & math', keywords: ['reaction', 'chem', 'formula'], Component: Placeholder }
];
