// Making study cards from what is on a page.
import type { Block, ID, Page, StudyCard } from '../../types';
import { useStore, putCard, setUI, toast, navigate } from '../../store';
import { inlineToText } from '../../editor/inline';
import { phraseIn } from '../../editor/phrase';
import { blockToText } from '../../editor/markdown';
import { uid } from '../../util/id';
import { isoDate } from '../../util/dates';
import { newSchedule } from './srs';

export type CardDraft = Pick<StudyCard, 'front' | 'back'> & Partial<StudyCard>;

/** The nearest heading above a block, for naming a formula that has no label. */
function headingAbove(page: Page, blockId: ID): string {
  const i = page.blocks.findIndex((b) => b.id === blockId);
  for (let k = i - 1; k >= 0; k--) {
    const b = page.blocks[k];
    if (b.type === 'section' && b.data.title) return b.data.title;
    if (b.type === 'text' && /^h\d$/.test(b.data.variant) && b.data.text) return inlineToText(b.data.text);
  }
  return page.title;
}

/** Suggested question and answer for a block. A selected phrase becomes the gap in its sentence. */
export function draftFrom(page: Page, block: Block): CardDraft {
  const from = { pageId: page.id, blockId: block.id };
  const d = block.data;
  const sel = phraseIn(block.id);
  if (sel) {
    // Only the sentence around the phrase, so the question stays short.
    const before = sel.text.slice(0, sel.start), after = sel.text.slice(sel.end);
    const start = Math.max(before.lastIndexOf('. ') + 1, before.lastIndexOf('\n') + 1);
    const stop = /[.!?](\s|$)|\n/.exec(after);
    return { ...from, front: `${before.slice(start)}_____${stop ? after.slice(0, stop.index + 1) : after}`.trim(), back: sel.text.slice(sel.start, sel.end).trim() };
  }
  switch (block.type) {
    case 'equation': {
      const label = String(d.label ?? '').replace(/[-_]+/g, ' ').trim();
      return { ...from, front: label ? `Formula: ${label}` : `Formula (${headingAbove(page, block.id)})`, back: d.latex ? `$$${d.latex}$$` : '' };
    }
    case 'callout': return d.type === 'question' ? { ...from, front: d.text, back: '' } : { ...from, front: '', back: d.text };
    case 'text': case 'quote': {
      // "Term: meaning" and "Term — meaning" already are a question and an answer.
      const m = /^\s*([^:\n—]{2,60})(?::| —| –)\s+(\S[\s\S]*)$/.exec(d.text ?? '');
      return m ? { ...from, front: m[1].trim(), back: m[2].trim() } : { ...from, front: '', back: d.text ?? '' };
    }
    default: return { ...from, front: '', back: blockToText(block) };
  }
}

export const canMakeCard = (b: Block) => ['equation', 'callout', 'text', 'quote', 'chemistry', 'checklist', 'code'].includes(b.type);

export const openCardDialog = (card: CardDraft) => setUI({ dialog: { name: 'card', card } });

export function cardFromBlock(pageId: ID, blockId: ID) {
  const page = useStore.getState().pages[pageId];
  const block = page?.blocks.find((b) => b.id === blockId);
  if (page && block) openCardDialog(draftFrom(page, block));
}

/** Save a new card, or the changed text of an old one (its schedule stays). */
export function saveCard(d: CardDraft): ID {
  const s = useStore.getState();
  const now = Date.now();
  const old = d.id ? s.cards[d.id] : undefined;
  const card: StudyCard = old
    ? { ...old, front: d.front.trim(), back: d.back.trim(), updatedAt: now }
    : { id: uid(), vaultId: s.vaultId, ...newSchedule(isoDate()), createdAt: now, updatedAt: now, pageId: d.pageId, blockId: d.blockId, front: d.front.trim(), back: d.back.trim() };
  putCard(card);
  if (!old && s.ui.route.name !== 'study') toast('Study card added', { action: { label: 'Review', run: () => navigate({ name: 'study' }) } });
  return card.id;
}
