// Password-protected backups: the .zip, encrypted with AES-GCM under a key derived from the password.
//
//   "UNINOTE1"  8 bytes   marks the file
//   iterations  4 bytes   PBKDF2-SHA-256 rounds, big-endian
//   salt       16 bytes
//   iv         12 bytes
//   the rest              AES-256-GCM of the .zip; the 40 bytes above are authenticated with it
//
// There is no way back in without the password. The key kept on the device is stored so that scripts can use it but not
// read it out, which lets backups run without asking each time.

const MAGIC = 'UNINOTE1';
const HEAD = 40;
const ITERATIONS = 600_000;

export interface BackupKey { key: CryptoKey; salt: Uint8Array; iterations: number }

export class WrongPassword extends Error { constructor() { super('That password does not open this backup'); this.name = 'WrongPassword'; } }

async function derive(password: string, salt: Uint8Array, iterations: number, use: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, raw, { name: 'AES-GCM', length: 256 }, false, [use]);
}

export async function makeBackupKey(password: string, iterations = ITERATIONS): Promise<BackupKey> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { key: await derive(password, salt, iterations, 'encrypt'), salt, iterations };
}

export async function encryptBackup(zip: ArrayBuffer, k: BackupKey): Promise<Blob> {
  const head = new Uint8Array(HEAD);
  head.set(new TextEncoder().encode(MAGIC));
  new DataView(head.buffer).setUint32(8, k.iterations);
  head.set(k.salt, 12);
  const iv = crypto.getRandomValues(new Uint8Array(12)); // fresh for every file: the key is reused
  head.set(iv, 28);
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: head }, k.key, zip);
  return new Blob([head, body], { type: 'application/octet-stream' });
}

export const isEncryptedBackup = (bytes: Uint8Array) => bytes.length >= MAGIC.length && new TextDecoder().decode(bytes.subarray(0, MAGIC.length)) === MAGIC;

/** The .zip inside. Throws WrongPassword when the password is wrong or the file was changed. */
export async function decryptBackup(data: ArrayBuffer, password: string): Promise<ArrayBuffer> {
  const head = new Uint8Array(data.slice(0, HEAD));
  if (!isEncryptedBackup(head) || data.byteLength <= HEAD) throw new Error('This is not a protected UniNote backup');
  const iterations = new DataView(head.buffer).getUint32(8);
  if (iterations < 1 || iterations > 10_000_000) throw new Error('The backup file is damaged');
  const key = await derive(password, head.slice(12, 28), iterations, 'decrypt');
  try {
    return await crypto.subtle.decrypt({ name: 'AES-GCM', iv: head.slice(28, 40), additionalData: head }, key, new Uint8Array(data, HEAD));
  } catch { throw new WrongPassword(); }
}
