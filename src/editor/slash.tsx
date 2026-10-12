import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { Search } from 'lucide-react';
import { Popover, type Anchor } from '../ui/Popover';
import { BLOCK_LIST } from './registry';
import type { BlockType, ID } from '../types';
import { useStore, replaceBlock, insertBlock } from '../store';
import { focusBlock } from './focus';

interface SlashReq { pageId: ID; blockId: ID | null; anchor: Anchor; mode: 'replace-if-empty' | 'after' }
const useSlash = create<{ req: SlashReq | null }>(() => ({ req: null }));

/** Open the block picker. If the target block is an empty text block, it is replaced; otherwise the new block goes after it. */
export function openSlash(pageId: ID, blockId: ID | null, anchor: Anchor, mode: SlashReq['mode'] = 'replace-if-empty') {
  useSlash.setState({ req: { pageId, blockId, anchor, mode } });
}

interface Entry { key: string; label: string; description: string; icon: any; group: string; type: BlockType; data?: any; kw: string }

const ENTRIES: () => Entry[] = () => {
  const out: Entry[] = [];
  for (const d of BLOCK_LIST) {
    out.push({ key: d.type, label: d.label, description: d.description, icon: d.icon, group: d.group, type: d.type, kw: [d.label, d.type, ...d.keywords].join(' ').toLowerCase() });
    for (const p of d.presets ?? []) {
      out.push({ key: d.type + ':' + p.label, label: p.label, description: p.description ?? d.label, icon: p.icon ?? d.icon, group: d.group, type: d.type, data: p.data, kw: [p.label, ...(p.keywords ?? []), d.type].join(' ').toLowerCase() });
    }
  }
  return out;
};

export function SlashHost() {
  const req = useSlash((s) => s.req);
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const entries = useMemo(ENTRIES, []);
  const filtered = useMemo(() => {
    const ql = q.toLowerCase().trim();
    if (!ql) return entries;
    const words = ql.split(/\s+/);
    return entries
      .filter((e) => words.every((w) => e.kw.includes(w)))
      .sort((a, b) => Number(!a.label.toLowerCase().startsWith(ql)) - Number(!b.label.toLowerCase().startsWith(ql)));
  }, [q, entries]);

  useEffect(() => { setIdx(0); }, [q]);
  useEffect(() => { if (!req) setQ(''); }, [req]);
  useEffect(() => {
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [idx]);

  if (!req) return null;

  const close = (refocus = true) => {
    useSlash.setState({ req: null });
    if (refocus && req.blockId) focusBlock(req.blockId, 'end');
  };

  const pick = (e: Entry) => {
    useSlash.setState({ req: null });
    const page = useStore.getState().pages[req.pageId];
    const target = req.blockId ? page.blocks.find((b) => b.id === req.blockId) : null;
    const isEmptyText = target && target.type === 'text' && !target.data.text;
    if (target && isEmptyText && req.mode === 'replace-if-empty') {
      const variantKeep = e.type === 'text' ? e.data : undefined;
      replaceBlock(req.pageId, target.id, e.type, variantKeep ?? e.data);
    } else {
      const id = insertBlock(req.pageId, req.blockId, e.type, e.data);
      if (id) focusBlock(id, 'start');
    }
  };

  let lastGroup = '';
  return (
    <Popover anchor={req.anchor} onClose={() => close(false)} width={340} className="slash-pop">
      <div className="row" style={{ padding: '4px 6px' }}>
        <Search size={15} className="muted" />
        <input
          autoFocus
          className="input bare"
          placeholder="Insert block…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(filtered.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); if (filtered[idx]) pick(filtered[idx]); }
            else if (e.key === 'Escape') { e.preventDefault(); close(); }
            else if (e.key === 'Backspace' && !q) { e.preventDefault(); close(); }
          }}
        />
      </div>
      <div ref={list} className="slash-list">
        {filtered.map((e, i) => {
          const head = !q && e.group !== lastGroup ? (lastGroup = e.group) : null;
          const Icon = e.icon;
          return (
            <div key={e.key}>
              {head && <div className="menu-label">{head}</div>}
              <button className="menu-item" data-active={i === idx} onMouseEnter={() => setIdx(i)} onClick={() => pick(e)}>
                <span className="mi-icon"><Icon size={16} strokeWidth={1.75} /></span>
                <span className="mi-text"><span>{e.label}</span><span className="mi-sub">{e.description}</span></span>
              </button>
            </div>
          );
        })}
        {!filtered.length && <div className="empty">No block called “{q}”</div>}
      </div>
    </Popover>
  );
}
