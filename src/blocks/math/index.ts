import { Sigma, Calculator } from 'lucide-react';
import type { BlockDef } from '../../editor/types';
import { Placeholder } from '../Placeholder';

export const mathDefs: BlockDef[] = [
  { type: 'equation', label: 'Equation', description: 'Typeset, auto-numbered formula', icon: Sigma, group: 'Numbers & math', keywords: ['math', 'latex', 'formula', 'eq'], Component: Placeholder },
  { type: 'calc', label: 'Calculation', description: 'Live lines with units, checked', icon: Calculator, group: 'Numbers & math', keywords: ['calc', 'compute', 'units', '='], Component: Placeholder }
];
