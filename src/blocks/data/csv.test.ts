import { describe, it, expect } from 'vitest';
import { detectDelimiter, parseDelimited, parseNumber, decimalFor, showNumber } from './csv';

describe('CSV and number parsing', () => {
  it('detects tab, comma and semicolon delimiters', () => {
    expect(detectDelimiter('a\tb\n1\t2', '.')).toBe('\t');
    expect(detectDelimiter('a,b\n1,2', '.')).toBe(',');
    expect(detectDelimiter('a;b\n1,5;2,5', ',')).toBe(';');
  });
  it('never confuses a decimal comma with a separator', () => {
    const delim = detectDelimiter('T;p\n20,5;1,2', ',');
    const rows = parseDelimited('T;p\n20,5;1,2', delim);
    expect(rows[1]).toEqual(['20,5', '1,2']);
    expect(parseNumber('20,5', decimalFor(delim, ','))).toBe('20.5');
    // A comma-delimited file forces point decimals even for decimal-comma users.
    expect(decimalFor(',', ',')).toBe('.');
  });
  it('parses and shows numbers in the chosen locale', () => {
    expect(Number(parseNumber('1.5e3', '.'))).toBe(1500);
    expect(parseNumber('1 234,5', ',')).not.toBeNull();
    expect(parseNumber('abc', '.')).toBeNull();
    expect(showNumber('2.5', ',')).toBe('2,5');
  });
});
