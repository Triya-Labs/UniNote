// App-lock PIN hashing. Stored form: "pbkdf2$<iterations>$<salt b64>$<hash b64>". A legacy plain-digit PIN is
// migrated to this form on first load. The PIN only keeps casual eyes out; it does not encrypt the notes.

const ITER = 120_000;

const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const isHashedPin = (s: string | undefined): boolean => !!s && s.startsWith('pbkdf2$');
export const isLegacyPin = (s: string | undefined): boolean => !!s && /^\d{4,8}$/.test(s);

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256);
  return b64(bits);
}

export async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITER}$${b64(salt.buffer)}$${await derive(pin, salt, ITER)}`;
}

/** True when `pin` matches the stored value (hashed or legacy plain). */
export async function verifyPin(pin: string, stored: string | undefined): Promise<boolean> {
  if (!stored) return true;
  if (!isHashedPin(stored)) return pin === stored;
  const [, iter, salt, hash] = stored.split('$');
  try { return (await derive(pin, unb64(salt), Number(iter))) === hash; } catch { return false; }
}

/** Number of digits to show as dots on the lock screen (stored alongside the hash). */
export const PIN_LEN_KEY = 'uninote.lock.len';

// Persisted lockout throttle (survives reloads).
const TRIES_KEY = 'uninote.lock.tries';
const UNTIL_KEY = 'uninote.lock.until';
export function readLockout(): { tries: number; until: number } {
  try { return { tries: Number(localStorage.getItem(TRIES_KEY) ?? 0), until: Number(localStorage.getItem(UNTIL_KEY) ?? 0) }; } catch { return { tries: 0, until: 0 }; }
}
export function writeLockout(tries: number, until: number) {
  try { localStorage.setItem(TRIES_KEY, String(tries)); localStorage.setItem(UNTIL_KEY, String(until)); } catch { /* ignore */ }
}
