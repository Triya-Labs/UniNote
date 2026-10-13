// Builds a minimal store state with one vault and evaluates a calculation block.
import { useStore, type AppState } from '../src/store';
import { evaluatePage, type CalcLine } from '../src/calc/engine';
import { makeBlock } from '../src/blocks/defaults';
import type { Page, Vault } from '../src/types';

export const VAULT: Vault = {
  id: 'vault1', name: 'Test', createdAt: 0,
  settings: { units: 'SI', paper: 'blank', theme: 'paper', fieldMode: false, reduceMotion: false, textScale: 1, decimal: '.', author: 'Me', sigFigs: 3, backupIntervalDays: 7, onboarded: true, dock: 'right' }
};

export function page(id: string, title: string, blocks: Page['blocks'], extra: Partial<Page> = {}): Page {
  return {
    id, vaultId: VAULT.id, notebookId: 'nb1', parentId: null, order: 0, title, kind: 'calc', createdAt: 1, updatedAt: 1,
    blocks, header: {}, props: {}, tags: [], status: 'draft', statusLog: [], rev: 'A', locked: false, comments: [], ...extra
  };
}

export function stateWith(pages: Page[], decimal: '.' | ',' = '.'): AppState {
  const v = { ...VAULT, settings: { ...VAULT.settings, decimal } };
  useStore.setState({ vaults: [v], vaultId: v.id, pages: Object.fromEntries(pages.map((p) => [p.id, p])), notebooks: {}, sources: {}, customKinds: [], ready: true });
  return useStore.getState();
}

/** Evaluate one calc source and return its lines keyed by name. */
export function calc(source: string, extraPages: Page[] = [], decimal: '.' | ',' = '.'): Record<string, CalcLine> {
  const b = makeBlock('calc', { source });
  const p = page('p1', 'Sheet', [b]);
  const s = stateWith([p, ...extraPages], decimal);
  const pc = evaluatePage(p, s);
  const out: Record<string, CalcLine> = {};
  for (const l of pc.blocks.get(b.id) ?? []) if (l.kind !== 'blank') out[l.name ?? l.raw.trim()] = l;
  return out;
}
