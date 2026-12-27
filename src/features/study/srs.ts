// When a card comes back: the SM-2 method in days, with four answers. Pure, so it can be tested without the app.
import type { StudyCard } from '../../types';
import { addDays } from '../../util/dates';

export type Grade = 'again' | 'hard' | 'good' | 'easy';
export const GRADES: Grade[] = ['again', 'hard', 'good', 'easy'];

const MIN_EASE = 1.3;
const MAX_DAYS = 3650;

type Schedule = Pick<StudyCard, 'due' | 'interval' | 'ease' | 'reps' | 'lapses'>;

export const newSchedule = (today: string): Schedule => ({ due: today, interval: 0, ease: 2.5, reps: 0, lapses: 0 });

/** The schedule after an answer given on `today`. "Again" keeps the card due today, so it returns in the same session. */
export function schedule(c: Schedule, grade: Grade, today: string): Schedule {
  if (grade === 'again') {
    return { due: today, interval: 0, reps: 0, ease: Math.max(MIN_EASE, c.ease - 0.2), lapses: c.lapses + (c.reps > 0 ? 1 : 0) };
  }
  const ease = grade === 'hard' ? Math.max(MIN_EASE, c.ease - 0.15) : grade === 'easy' ? c.ease + 0.15 : c.ease;
  let days: number;
  if (c.reps === 0) days = grade === 'easy' ? 4 : 1;
  else if (c.reps === 1) days = grade === 'hard' ? 2 : grade === 'easy' ? 6 : 3;
  else {
    const next = grade === 'hard' ? c.interval * 1.2 : c.interval * ease * (grade === 'easy' ? 1.3 : 1);
    days = Math.max(c.interval + 1, Math.round(next));
  }
  days = Math.min(MAX_DAYS, days);
  return { due: addDays(today, days), interval: days, reps: c.reps + 1, ease, lapses: c.lapses };
}

export const isDue = (c: StudyCard, today: string) => c.due <= today;

/** Longest overdue first; cards missed in this session wait behind the others. */
export const dueCards = (cards: StudyCard[], today: string) =>
  cards.filter((c) => isDue(c, today)).sort((a, b) => a.due.localeCompare(b.due) || (a.reviewedAt ?? 0) - (b.reviewedAt ?? 0) || a.createdAt - b.createdAt);

export function daysLabel(n: number): string {
  if (n <= 0) return 'today';
  if (n === 1) return '1 day';
  if (n < 31) return `${n} days`;
  if (n < 365) { const m = Math.round(n / 30); return `${m} month${m === 1 ? '' : 's'}`; }
  const y = Math.round(n / 36.5) / 10;
  return `${y} year${y === 1 ? '' : 's'}`;
}
