import { describe, expect, it } from 'vitest';
import { formatDdMmYyyy } from './dateHelper';

describe('formatDdMmYyyy', () => {
  it('formats ISO calendar dates as DD/MM/YYYY', () => {
    expect(formatDdMmYyyy('2026-12-31')).toBe('31/12/2026');
    expect(formatDdMmYyyy('2026-07-08T00:00:00')).toBe('08/07/2026');
  });

  it('keeps an already formatted DD/MM/YYYY value', () => {
    expect(formatDdMmYyyy('08/07/2026')).toBe('08/07/2026');
  });

  it('returns the fallback for empty values', () => {
    expect(formatDdMmYyyy('')).toBe('—');
    expect(formatDdMmYyyy(null, '')).toBe('');
  });
});
