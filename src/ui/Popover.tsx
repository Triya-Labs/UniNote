import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export type Anchor = DOMRect | { x: number; y: number; w?: number; h?: number } | HTMLElement | null;

function rectOf(a: Anchor) {
  if (!a) return { left: 0, top: 0, width: 0, height: 0 };
  if (a instanceof HTMLElement) return a.getBoundingClientRect();
  if ('x' in a && !('left' in a)) return { left: a.x, top: a.y, width: a.w ?? 0, height: a.h ?? 0 };
  return a as DOMRect;
}

/** The popover a popover was opened from. Layers are portalled to <body>, so a child layer is outside its parent in the
 *  DOM; without this link a press inside a submenu counts as a press outside the menu and closes both before the click. */
interface Layer { parent: Layer | null; children: Set<Layer>; contains: (n: Node) => boolean }
const LayerCtx = createContext<Layer | null>(null);
const inTree = (l: Layer, n: Node): boolean => l.contains(n) || [...l.children].some((c) => inTree(c, n));
const inAncestors = (l: Layer, n: Node): boolean => !!l.parent && (l.parent.contains(n) || inAncestors(l.parent, n));

/** Floating layer positioned at an anchor; flips to stay on screen. Closes on outside click / Escape. */
export function Popover({
  anchor, onClose, children, className = '', placement = 'bottom-start', width, closeOnEsc = true, keepOnParentPress = false
}: {
  anchor: Anchor;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  placement?: 'bottom-start' | 'bottom-end' | 'top-start' | 'right-start';
  width?: number;
  closeOnEsc?: boolean;
  /** Stay open when the press lands in the popover this one was opened from (submenus: the parent menu decides). */
  keepOnParentPress?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const parent = useContext(LayerCtx);
  const layer = useMemo<Layer>(() => ({ parent, children: new Set(), contains: (n) => !!ref.current?.contains(n) }), [parent]);
  useLayoutEffect(() => {
    if (!parent) return;
    parent.children.add(layer);
    return () => { parent.children.delete(layer); };
  }, [parent, layer]);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = rectOf(anchor);
    const w = el.offsetWidth, h = el.offsetHeight;
    const vw = window.innerWidth, vh = window.innerHeight;
    let left = r.left, top = r.top + r.height + 6;
    if (placement === 'bottom-end') left = r.left + r.width - w;
    if (placement === 'top-start') top = r.top - h - 6;
    if (placement === 'right-start') { left = r.left + r.width + 6; top = r.top; }
    if (top + h > vh - 8) top = Math.max(8, r.top - h - 6);
    if (top < 8) top = 8;
    if (left + w > vw - 8) left = vw - w - 8;
    if (left < 8) left = 8;
    setPos({ left, top });
  }, [anchor, placement]);

  // autoFocus can't land while the layer is still hidden for measuring; focus once it is placed.
  useEffect(() => {
    if (!pos) return;
    const root = ref.current;
    if (!root || root.contains(document.activeElement)) return;
    const el = root.querySelector<HTMLElement>('[data-autofocus], input:not([type=checkbox]):not([type=radio]), textarea');
    el?.focus({ preventScroll: true });
  }, [pos != null]); // eslint-disable-line

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const n = e.target as Node;
      if (!ref.current || inTree(layer, n)) return;
      if (keepOnParentPress && inAncestors(layer, n)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && closeOnEsc) { e.stopPropagation(); onClose(); }
    };
    const t = setTimeout(() => window.addEventListener('pointerdown', down, true), 0);
    window.addEventListener('keydown', key, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [onClose, closeOnEsc, layer, keepOnParentPress]);

  return createPortal(
    <div
      ref={ref}
      className={'pop ' + className}
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width, visibility: pos ? 'visible' : 'hidden' }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <LayerCtx.Provider value={layer}>{children}</LayerCtx.Provider>
    </div>,
    document.body
  );
}

export interface MenuItem {
  label: string;
  icon?: any; // lucide component
  sub?: string;
  kbd?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
  children?: MenuItem[];
}
export type MenuEntry = MenuItem | '-' | { heading: string };

/** Simple keyboard-navigable menu inside a popover. */
export function Menu({ anchor, items, onClose, width = 240, placement, onBack, startAt = -1 }: {
  anchor: Anchor; items: MenuEntry[]; onClose: () => void; width?: number; placement?: any;
  /** Set on submenus: close just this level (ArrowLeft). */
  onBack?: () => void;
  /** Item highlighted first (submenus opened from the keyboard start on their first item). */
  startAt?: number;
}) {
  const [active, setActive] = useState(startAt);
  const [sub, setSub] = useState<{ items: MenuItem[]; anchor: HTMLElement; startAt?: number } | null>(null);
  const activeEl = useRef<HTMLButtonElement | null>(null);
  const flat = items.filter((i): i is MenuItem => typeof i === 'object' && 'label' in i && !i.disabled);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (sub) return;
      const it = flat[active];
      if (it?.children && (e.key === 'Enter' || e.key === 'ArrowRight')) {
        e.preventDefault(); e.stopPropagation();
        if (activeEl.current) setSub({ items: it.children, anchor: activeEl.current, startAt: 0 });
        return;
      }
      if (e.key === 'ArrowLeft' && onBack) { e.preventDefault(); e.stopPropagation(); onBack(); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % flat.length); }
      if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a - 1 + flat.length) % flat.length); }
      if (e.key === 'Enter' && active >= 0) { e.preventDefault(); e.stopPropagation(); flat[active].onSelect?.(); onClose(); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [active, flat, onClose, sub, onBack]);

  return (
    <Popover anchor={anchor} onClose={onClose} width={width} placement={placement} keepOnParentPress={!!onBack}>
      {items.map((it, i) => {
        if (it === '-') return <div key={i} className="menu-sep" />;
        if ('heading' in it) return <div key={i} className="menu-label">{it.heading}</div>;
        const Icon = it.icon;
        return (
          <button
            key={i}
            ref={flat[active] === it ? activeEl : undefined}
            aria-haspopup={it.children ? 'menu' : undefined}
            className={'menu-item' + (it.danger ? ' danger' : '')}
            data-active={flat[active] === it}
            disabled={it.disabled}
            style={it.disabled ? { opacity: 0.45 } : undefined}
            onMouseEnter={(e) => {
              setActive(flat.indexOf(it));
              setSub(it.children ? { items: it.children, anchor: e.currentTarget } : null);
            }}
            onClick={(e) => {
              if (it.children) { setSub({ items: it.children, anchor: e.currentTarget }); return; }
              it.onSelect?.();
              onClose();
            }}
          >
            {Icon && <Icon size={16} strokeWidth={1.75} />}
            <span className="mi-text">
              <span>{it.label}</span>
              {it.sub && <span className="mi-sub">{it.sub}</span>}
            </span>
            {it.kbd && <span className="mi-kbd">{it.kbd}</span>}
            {it.children && <span className="mi-kbd">›</span>}
          </button>
        );
      })}
      {sub && (
        <Menu key={sub.anchor.textContent ?? ''} anchor={sub.anchor} items={sub.items} startAt={sub.startAt} placement="right-start"
          onBack={() => setSub(null)} onClose={() => { setSub(null); onClose(); }} />
      )}
    </Popover>
  );
}

/** Hook: anchor + open state for a button-triggered menu. */
export function useMenu() {
  const [anchor, setAnchor] = useState<HTMLElement | DOMRect | null>(null);
  return {
    anchor,
    open: (e: { currentTarget: any } | DOMRect) => setAnchor('currentTarget' in e ? e.currentTarget : e),
    close: () => setAnchor(null)
  };
}
