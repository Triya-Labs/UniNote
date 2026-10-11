const ALPHA = '0123456789abcdefghijklmnopqrstuvwxyz';

/** Short, sortable-enough random id. */
export function uid(len = 12): string {
  const a = new Uint8Array(len);
  crypto.getRandomValues(a);
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHA[a[i] % 36];
  return s;
}
