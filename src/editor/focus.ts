import { setUI } from '../store';
import type { FocusWhere } from './types';

/** Caret placement requests for blocks (start / end / raw offset). */
export const pendingWhere = new Map<string, FocusWhere>();

/** Ask a block to take keyboard focus. '__title__' focuses the page title. */
export function focusBlock(id: string, where: FocusWhere = 'end') {
  pendingWhere.set(id, where);
  setUI({ focusBlockId: id });
}
