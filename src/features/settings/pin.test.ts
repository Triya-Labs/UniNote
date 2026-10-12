import { describe, it, expect } from 'vitest';
import { hashPin, verifyPin, isHashedPin, isLegacyPin } from './pin';

describe('app-lock PIN', () => {
  it('hashes with a salt and verifies', async () => {
    const h1 = await hashPin('1234');
    const h2 = await hashPin('1234');
    expect(isHashedPin(h1)).toBe(true);
    expect(h1).not.toBe(h2); // different salts
    expect(await verifyPin('1234', h1)).toBe(true);
    expect(await verifyPin('1235', h1)).toBe(false);
  });
  it('still accepts a legacy plain PIN until migrated', async () => {
    expect(isLegacyPin('4321')).toBe(true);
    expect(await verifyPin('4321', '4321')).toBe(true);
    expect(await verifyPin('0000', '4321')).toBe(false);
  });
  it('treats no PIN as unlocked', async () => {
    expect(await verifyPin('anything', undefined)).toBe(true);
  });
});
