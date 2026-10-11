import { BookMarked } from 'lucide-react';
import { useStore, navigate } from '../../store';

/** Small chip showing a cited source. Click opens it in the Library. (Stub — trail module extends this.) */
export function SourceChip({ sourceId, label, locator }: { sourceId: string; label?: string; locator?: string }) {
  const src = useStore((s) => s.sources[sourceId]);
  return (
    <button
      className={'chip src-chip ' + (src?.superseded ? 'amber' : 'accent')}
      title={src ? src.title : 'Missing source'}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); navigate({ name: 'library', sourceId }); }}
    >
      <BookMarked size={11} />
      <span className="ellipsis">{label ?? src?.identifier ?? src?.title ?? 'source'}{locator ? ` · ${locator}` : ''}</span>
    </button>
  );
}
