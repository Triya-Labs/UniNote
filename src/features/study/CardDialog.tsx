import { useState } from 'react';
import { GalleryVerticalEnd } from 'lucide-react';
import { useStore, setUI } from '../../store';
import { Modal } from '../../ui/Modal';
import { CardText } from './CardText';
import { saveCard, type CardDraft } from './cards';
import './study.css';

export function CardDialog() {
  const d = useStore((s) => (s.ui.dialog?.name === 'card' ? s.ui.dialog.card : null));
  return d ? <Editor key={(d.id ?? '') + (d.blockId ?? '')} draft={d} /> : null;
}

function Editor({ draft }: { draft: CardDraft }) {
  const [front, setFront] = useState(draft.front);
  const [back, setBack] = useState(draft.back);
  const close = () => setUI({ dialog: null });
  const ok = !!front.trim() && !!back.trim();
  const save = () => { if (!ok) return; saveCard({ ...draft, front, back }); close(); };
  const onKey = (e: React.KeyboardEvent) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } };
  return (
    <Modal title={draft.id ? 'Edit study card' : 'New study card'} icon={<GalleryVerticalEnd size={18} />} onClose={close} footer={
      <>
        <button className="btn outline" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={!ok} onClick={save}>{draft.id ? 'Save' : 'Add card'}</button>
      </>
    }>
      <div className="col" style={{ gap: 12 }} onKeyDown={onKey}>
        <div className="field"><label htmlFor="stc-front">Question</label><textarea id="stc-front" className="input stc-area" rows={2} autoFocus={!draft.front} value={front} placeholder="What should you be able to answer?" onChange={(e) => setFront(e.target.value)} /></div>
        <div className="field"><label htmlFor="stc-back">Answer</label><textarea id="stc-back" className="input stc-area" rows={3} autoFocus={!!draft.front && !draft.back} value={back} onChange={(e) => setBack(e.target.value)} /></div>
        {/[$*`]/.test(front + back) && <div className="stc-preview"><CardText text={front} /><hr /><CardText text={back} /></div>}
        <p className="xs muted" style={{ margin: 0 }}>Maths goes between $ signs, or $$ for a line of its own.</p>
      </div>
    </Modal>
  );
}
