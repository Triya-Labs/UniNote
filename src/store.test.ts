import { describe, it, expect } from 'vitest';
import { nextRev } from './store';

describe('revision letters', () => {
  it('counts A…Z then AA, AB … like spreadsheet columns', () => {
    expect(nextRev('A')).toBe('B');
    expect(nextRev('Y')).toBe('Z');
    expect(nextRev('Z')).toBe('AA');
    expect(nextRev('AZ')).toBe('BA');
    expect(nextRev('ZZ')).toBe('AAA');
    expect(nextRev('')).toBe('B');
  });
});
