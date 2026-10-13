import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useFocusTrap } from './focusTrap';

export function Modal({
  title, onClose, children, footer, size = '', icon, className = ''
}: {
  title?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: '' | 'wide' | 'full';
  icon?: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  // Focus goes to the first control in the body (a React autoFocus wins), Tab stays inside, and returns on close.
  useFocusTrap(ref, true, { initial: '.modal-body :is(input,textarea,select,button:not([disabled]),[tabindex="0"])' });
  return createPortal(
    <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className={`modal ${size} ${className}`} role="dialog" aria-modal="true" tabIndex={-1}>
        {title != null && (
          <div className="modal-head">
            {icon}
            <h2>{title}</h2>
            <button className="btn icon sm" onClick={onClose} aria-label="Close"><X size={16} /></button>
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}

