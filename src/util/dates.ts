export const pad = (n: number) => String(n).padStart(2, '0');

/** ISO yyyy-mm-dd in local time. */
export function isoDate(d: Date | number = new Date()): string {
  const x = typeof d === 'number' ? new Date(d) : d;
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}

export function hhmm(t: number | Date = Date.now()): string {
  const x = typeof t === 'number' ? new Date(t) : t;
  return `${pad(x.getHours())}:${pad(x.getMinutes())}`;
}

export function isoDateTime(t: number): string {
  return `${isoDate(t)} ${hhmm(t)}`;
}

export function parseIso(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function longDate(s: string | number): string {
  const d = typeof s === 'string' ? parseIso(s) : new Date(s);
  return `${WD[d.getDay()]}, ${d.getDate()} ${MO[d.getMonth()]} ${d.getFullYear()}`;
}

export function shortDate(t: number): string {
  const d = new Date(t);
  return `${d.getDate()} ${MO[d.getMonth()]}`;
}

/** "just now", "5 min ago", "yesterday 14:32", else ISO. */
export function relTime(t: number): string {
  const s = (Date.now() - t) / 1000;
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (isoDate(t) === isoDate()) return `today ${hhmm(t)}`;
  if (isoDate(t) === isoDate(Date.now() - 864e5)) return `yesterday ${hhmm(t)}`;
  return isoDateTime(t);
}

export function addDays(iso: string, n: number): string {
  const d = parseIso(iso);
  d.setDate(d.getDate() + n);
  return isoDate(d);
}
