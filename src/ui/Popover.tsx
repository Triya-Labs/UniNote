import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export type Anchor = DOMRect | { x: number; y: number; w?: number; h?: number } | HTMLElement | null;

function rectOf(a: Anchor) {
  if (!a) return { left: 0, top: 0, width: 0, height: 0 };
  if (a instanceof HTMLElement) return a.getBoundingClientRect();
  if ('x' in a && !('left' in a)) return { left: a.x, top: a.y, width: a.w ?? 0, height: a.h ?? 0 };
  return a as DOMRect;
}

/** Floating layer positioned at an anchor; flips to stay on screen. Closes on outside click / Escape. */
export function Popover({
  anchor, onClose, children, className = '', placement = 'bottom-start', width, closeOnEsc = true
}: {
  anchor: Anchor;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  placement?: 'bottom-start' | 'bottom-end' | 'top-start' | 'right-start';
  width?: number;
  closeOnEsc?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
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
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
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
  }, [onClose, closeOnEsc]);

  return createPortal(
    <div
      ref={ref}
      className={'pop ' + className}
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width, visibility: pos ? 'visible' : 'hidden' }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {children}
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
export function Menu({ anchor, items, onClose, width = 240, placement }: {
  anchor: Anchor; items: MenuEntry[]; onClose: () => void; width?: number; placement?: any;
}) {
  const [active, setActive] = useState(-1);
  const [sub, setSub] = useState<{ items: MenuItem[]; anchor: HTMLElement } | null>(null);
  const flat = items.filter((i): i is MenuItem => typeof i === 'object' && 'label' in i && !i.disabled);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (sub) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % flat.length); }
      if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a - 1 + flat.length) % flat.length); }
      if (e.key === 'Enter' && active >= 0) { e.preventDefault(); e.stopPropagation(); flat[active].onSelect?.(); onClose(); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [active, flat, onClose, sub]);

  return (
    <Popover anchor={anchor} onClose={onClose} width={width} placement={placement}>
      {items.map((it, i) => {
        if (it === '-') return <div key={i} className="menu-sep" />;
        if ('heading' in it) return <div key={i} className="menu-label">{it.heading}</div>;
        const Icon = it.icon;
        return (
          <button
            key={i}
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
        <Menu anchor={sub.anchor} items={sub.items} placement="right-start" onClose={() => { setSub(null); onClose(); }} />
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
