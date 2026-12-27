// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { decryptBackup, encryptBackup, isEncryptedBackup, makeBackupKey, WrongPassword } from './crypt';
import { md5 } from '../../util/md5';

describe('protected backups', () => {
  it('open with the password only, and notice tampering', async () => {
    const plain = new Uint8Array(randomBytes(5000));
    const k = await makeBackupKey('pässword 1', 1000);
    const file = await (await encryptBackup(plain.buffer as ArrayBuffer, k)).arrayBuffer();
    expect(isEncryptedBackup(new Uint8Array(file))).toBe(true);
    expect(new Uint8Array(await decryptBackup(file, 'pässword 1'.normalize('NFD')))).toEqual(plain);
    await expect(decryptBackup(file, 'password 1')).rejects.toBeInstanceOf(WrongPassword);
    const bad = file.slice(0);
    new Uint8Array(bad)[200] ^= 1;
    await expect(decryptBackup(bad, 'pässword 1')).rejects.toBeInstanceOf(WrongPassword);
    const again = await (await encryptBackup(plain.buffer as ArrayBuffer, k)).arrayBuffer();
    expect(Buffer.from(again).equals(Buffer.from(file))).toBe(false);
  });
});

describe('md5', () => {
  it('agrees with a reference implementation at every padding length', () => {
    for (const n of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 1000, 70001]) {
      const b = randomBytes(n);
      expect(md5(new Uint8Array(b))).toBe(createHash('md5').update(b).digest('hex'));
    }
  });
});
