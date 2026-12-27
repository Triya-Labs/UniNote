// Dated actions as an iCalendar file (RFC 5545), and as a count on the app icon.
import type { ActionItem } from './ActionsView';
import { addDays, isoDate } from '../../util/dates';
import { inlineToText } from '../../editor/inline';

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Lines hold at most 75 bytes; the rest continues on lines that start with a space. */
function fold(line: string): string {
  const enc = new TextEncoder();
  let out = '', size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > 75) { out += '\r\n '; size = 1; }
    out += ch;
    size += n;
  }
  return out;
}

/** Open actions with a due date, one all-day event each with a reminder at 9 that morning. Every event keeps its id, so
 *  importing a newer file updates the entries rather than doubling them (in calendars that follow the standard). */
export function actionsToIcs(items: ActionItem[], now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//UniNote//Actions//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const { item, page } of items) {
    if (item.done || !/^\d{4}-\d{2}-\d{2}$/.test(item.due ?? '')) continue;
    const title = inlineToText(item.text).trim();
    lines.push(
      'BEGIN:VEVENT', `UID:${item.id}@uninote`, `DTSTAMP:${stamp}`, `SEQUENCE:${Math.floor(page.updatedAt / 1000) % 2147483647}`,
      `DTSTART;VALUE=DATE:${item.due!.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${addDays(item.due!, 1).replace(/-/g, '')}`,
      `SUMMARY:${esc(item.owner ? `${title} (${item.owner})` : title)}`, `DESCRIPTION:${esc(`From “${page.title || 'Untitled'}” in UniNote`)}`,
      'TRANSP:TRANSPARENT', 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(title)}`, 'TRIGGER;RELATED=START:PT9H', 'END:VALARM', 'END:VEVENT'
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** Open actions due today or earlier. */
export const dueNow = (items: ActionItem[], today = isoDate()) => items.filter((a) => !a.item.done && !!a.item.due && a.item.due <= today).length;
