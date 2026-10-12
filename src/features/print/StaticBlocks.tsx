// Static (read-only) rendering of a page's blocks, shared by print, export, history preview and compare.
import { Component, type ReactNode } from 'react';
import type { Block, ID, Page } from '../../types';
import type { BlockCtx } from '../../editor/types';
import { BLOCKS } from '../../editor/registry';
import { blockToText } from '../../editor/markdown';

const noop = () => {};

/** Equation and list numbering for a set of blocks (same rules as the editor). */
export function numbering(blocks: Block[]) {
  const eq = new Map<ID, number>();
  const list = new Map<ID, number>();
  let e = 0, l = 0;
  for (const b of blocks) {
    if (b.type === 'equation' && b.data?.numbered) eq.set(b.id, ++e);
    if (b.type === 'text' && b.data?.variant === 'numbered') list.set(b.id, ++l);
    else l = 0;
  }
  return { eq, list };
}

class Guard extends Component<{ block: Block; children: ReactNode }, { err: boolean }> {
  state = { err: false };
  static getDerivedStateFromError() { return { err: true }; }
  componentDidCatch(e: unknown) { console.warn('static render failed for', this.props.block.type, e); }
  render() {
    if (this.state.err) {
      const t = (() => { try { return blockToText(this.props.block); } catch { return ''; } })();
      return <div className="sb-fallback">{t || `[${this.props.block.type} block]`}</div>;
    }
    return this.props.children;
  }
}

export interface StaticBlockProps {
  block: Block;
  page: Page;
  ctx: Partial<BlockCtx> & { equationNumbers: Map<ID, number> };
  print?: boolean;
}

/** One block, rendered read-only by its own component. */
export function StaticBlock({ block, page, ctx, print = true }: StaticBlockProps) {
  const def = BLOCKS[block.type];
  if (!def) return <div className="sb-fallback">[{block.type} block]</div>;
  const Comp = def.Component;
  const full: BlockCtx = { index: 0, ...ctx, embedded: true, print };
  return (
    <Guard block={block}>
      <Comp block={block} page={page} editable={false} update={noop} focus={null} clearFocus={noop} ctx={full} />
    </Guard>
  );
}

/** A page's blocks with no editing chrome. `wrap` lets callers decorate each block (marks, buttons). */
export function StaticBlocks({
  page, print = true, wrap, className = ''
}: {
  page: Page;
  print?: boolean;
  wrap?: (block: Block, node: ReactNode, index: number) => ReactNode;
  className?: string;
}) {
  const { eq, list } = numbering(page.blocks);
  return (
    <div className={'sb-list ' + className}>
      {page.blocks.map((b, i) => {
        const node = (
          <div className={'sb-block' + (b.wide ? ' wide' : '')} data-type={b.type} data-sb={b.id} key={b.id}>
            <StaticBlock block={b} page={page} ctx={{ index: i, equationNumbers: eq, listNumber: list.get(b.id) }} print={print} />
          </div>
        );
        return wrap ? <WrapKey key={b.id}>{wrap(b, node, i)}</WrapKey> : node;
      })}
    </div>
  );
}

function WrapKey({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
