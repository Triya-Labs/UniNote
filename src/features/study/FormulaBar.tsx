import { useMemo } from 'react';
import { Sigma } from 'lucide-react';
import { useStore, canEditPage, toast, undo } from '../../store';
import type { Page } from '../../types';
import { collect, notebookEquations, sheetState } from './formulas';
import './study.css';

/** Sits at the top of a formula sheet and brings in the notebook's numbered equations. */
export function FormulaBar({ page }: { page: Page }) {
  const pages = useStore((s) => s.pages);
  const found = useMemo(() => notebookEquations(page, Object.values(pages)), [page, pages]);
  const { missing, changed } = sheetState(page, found);
  const todo = [missing.length && `${missing.length} not on this sheet`, changed.length && `${changed.length} changed since`].filter(Boolean).join(' · ');
  const run = () => {
    if (collect(page, found)) toast(`${missing.length + changed.length} equation${missing.length + changed.length === 1 ? '' : 's'} collected`, { action: { label: 'Undo', run: () => { undo({ pageId: page.id, quiet: true }); } } });
  };
  return (
    <div className="stc-formula card">
      <Sigma size={16} />
      <span className="small grow">
        {found.length ? <><b className="tnum">{found.length}</b> numbered equation{found.length === 1 ? '' : 's'} in this notebook<span className="muted">{todo ? ` · ${todo}` : ' · all here'}</span></> : 'Numbered equations on other pages of this notebook can be collected here.'}
      </span>
      {todo && canEditPage(page) && <button className="btn sm primary" onClick={run}>{missing.length ? 'Collect' : 'Update'}</button>}
    </div>
  );
}
