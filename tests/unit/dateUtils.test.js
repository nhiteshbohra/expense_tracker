'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  parseCsvDate,
  toIsoDate,
  formatCsvDate,
  formatDisplayDate,
  getMonthBounds,
  addIntervalSafe
} = require('../../src/utils/dateUtils');

describe('dateUtils', () => {
  it('parses DD/MM/YYYY, HH:mm and rejects calendar overflow', () => {
    const iso = parseCsvDate('16/11/2026, 04:59');
    assert.ok(iso);
    assert.equal(formatCsvDate(iso), '16/11/2026, 04:59');
    assert.equal(formatDisplayDate(iso), '16/11/2026, 04:59');

    assert.equal(parseCsvDate('31/02/2026, 10:00'), null);
    assert.equal(parseCsvDate('29/02/2025, 10:00'), null);
    assert.ok(parseCsvDate('29/02/2024, 10:00'));
    assert.equal(parseCsvDate('not-a-date'), null);
  });

  it('toIsoDate handles ISO dates, date-only endOfDay, CSV dates, and fallbackNow=false', () => {
    assert.equal(toIsoDate('2026-11-15', { fallbackNow: false }), '2026-11-15T00:00:00.000Z');
    assert.equal(
      toIsoDate('2026-11-15', { fallbackNow: false, endOfDay: true }),
      '2026-11-15T23:59:59.999Z'
    );
    assert.equal(toIsoDate('2026-02-30', { fallbackNow: false }), null);
    assert.equal(toIsoDate('invalid', { fallbackNow: false }), null);
    assert.ok(toIsoDate('invalid', { fallbackNow: true }));
    assert.equal(
      toIsoDate('2026-07-26T11:54:00.000Z', { fallbackNow: false }),
      '2026-07-26T11:54:00.000Z'
    );
  });

  it('getMonthBounds returns half-open UTC [monthStart, nextMonthStart)', () => {
    const dec = getMonthBounds(new Date('2026-12-15T12:00:00.000Z'));
    assert.equal(dec.monthStart, '2026-12-01T00:00:00.000Z');
    assert.equal(dec.nextMonthStart, '2027-01-01T00:00:00.000Z');

    const feb = getMonthBounds(new Date('2024-02-29T23:59:59.000Z'));
    assert.equal(feb.monthStart, '2024-02-01T00:00:00.000Z');
    assert.equal(feb.nextMonthStart, '2024-03-01T00:00:00.000Z');
  });

  it('addIntervalSafe clamps month-end and leap-day rollovers accurately', () => {
    assert.equal(addIntervalSafe('2026-01-31', 'daily'), '2026-02-01');
    assert.equal(addIntervalSafe('2026-01-31', 'weekly'), '2026-02-07');
    assert.equal(addIntervalSafe('2026-01-31', 'monthly'), '2026-02-28');
    assert.equal(addIntervalSafe('2024-01-31', 'monthly'), '2024-02-29');
    assert.equal(addIntervalSafe('2026-12-31', 'monthly'), '2027-01-31');
    assert.equal(addIntervalSafe('2024-02-29', 'yearly'), '2025-02-28');
    assert.throws(() => addIntervalSafe('bad-date', 'monthly'));
    assert.throws(() => addIntervalSafe('2026-01-01', 'hourly'));
  });
});
