/**
 * The admin dashboard's provider figures (docs/decisions/0039).
 */
import { describe, expect, it } from 'vitest';
import { KIE_CREDITS_PER_JOB, kieView, periodStarts } from '../src/server/spend';

describe('periodStarts', () => {
  it('starts days and months at midnight Zambian time (UTC+2)', () => {
    // 23:30 UTC on 31 January is already 1 February in Lusaka.
    const p = periodStarts(new Date('2026-01-31T23:30:00Z'));
    expect(p.today.toISOString()).toBe('2026-01-31T22:00:00.000Z');
    expect(p.month.toISOString()).toBe('2026-01-31T22:00:00.000Z');
    expect(p.lastMonth.toISOString()).toBe('2025-12-31T22:00:00.000Z');
  });

  it('goes back across the year in January', () => {
    const p = periodStarts(new Date('2026-01-15T12:00:00Z'));
    expect(p.today.toISOString()).toBe('2026-01-14T22:00:00.000Z');
    expect(p.month.toISOString()).toBe('2025-12-31T22:00:00.000Z');
    expect(p.lastMonth.toISOString()).toBe('2025-11-30T22:00:00.000Z');
  });
});

describe('kieView', () => {
  it('turns credits into dollars and jobs left', () => {
    expect(KIE_CREDITS_PER_JOB).toEqual({ photo: 6, video: 66 });
    const checkedAt = new Date('2026-12-18T10:00:00Z');
    expect(kieView({ amount: 294, checkedAt })).toEqual({
      credits: 294,
      usdMicros: 1_470_000,
      photoJobs: 49,
      videoJobs: 4,
      checkedAt,
      low: false,
    });
  });

  it('is low below 100 credits, and empty before the first read', () => {
    expect(kieView({ amount: 99, checkedAt: new Date() })!.low).toBe(true);
    expect(kieView({ amount: 100, checkedAt: new Date() })!.low).toBe(false);
    expect(kieView(null)).toBeNull();
  });
});
