import { describe, expect, it } from 'vitest';
import { MAX_EXPORT_ROWS, csvFileName, escapeCsvField, toCsv } from '@/modules/analytics/csv';

describe('CSV cell escaping', () => {
  it('neutralises spreadsheet formula prefixes in text', () => {
    expect(escapeCsvField('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(escapeCsvField('+2348012345678')).toBe("'+2348012345678");
    expect(escapeCsvField('-1+2')).toBe("'-1+2");
    expect(escapeCsvField('@handle')).toBe("'@handle");
    expect(escapeCsvField('\tlead')).toBe("'\tlead");
  });

  it('leaves numbers as numbers', () => {
    expect(escapeCsvField(-5)).toBe('-5');
    expect(escapeCsvField(1200)).toBe('1200');
  });

  it('quotes separators, quotes and newlines', () => {
    expect(escapeCsvField('Grant, round 2')).toBe('"Grant, round 2"');
    expect(escapeCsvField('He said "yes"')).toBe('"He said ""yes"""');
    expect(escapeCsvField('line one\nline two')).toBe('"line one\nline two"');
  });

  it('writes empty cells for null and undefined', () => {
    expect(escapeCsvField(null)).toBe('');
    expect(escapeCsvField(undefined)).toBe('');
  });

  it('renders booleans and dates unambiguously', () => {
    expect(escapeCsvField(true)).toBe('yes');
    expect(escapeCsvField(false)).toBe('no');
    expect(escapeCsvField(new Date('2026-03-01T00:00:00.000Z'))).toBe('2026-03-01T00:00:00.000Z');
  });
});

describe('CSV document', () => {
  it('writes a BOM, a header row and CRLF line endings', () => {
    const csv = toCsv(
      [
        { key: 'title', label: 'Title' },
        { key: 'count', label: 'Count' },
      ],
      [{ title: 'Grant', count: 2 }],
    );
    expect(csv.startsWith('\ufeff')).toBe(true);
    expect(csv).toBe('\ufeffTitle,Count\r\nGrant,2\r\n');
  });

  it('refuses a report larger than the row limit', () => {
    const rows = Array.from({ length: MAX_EXPORT_ROWS + 1 }, (_, index) => ({ n: index }));
    expect(() => toCsv([{ key: 'n', label: 'N' }], rows)).toThrow(/row limit/);
  });

  it('builds a dated, slugged file name', () => {
    expect(
      csvFileName(['Organisation Applications', 'acme'], new Date('2026-03-15T10:00:00.000Z')),
    ).toBe('caravan-organisation-applications-acme-2026-03-15.csv');
  });
});
