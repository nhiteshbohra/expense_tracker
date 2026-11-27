'use strict';

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatYmdUtc(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/**
 * Strict parser for Money Manager CSV date strings:
 * "DD/MM/YYYY, HH:mm", "DD/MM/YYYY HH:mm", or "DD/MM/YYYY".
 * Returns ISO 8601 string or null if invalid / calendar-overflowed.
 */
function parseCsvDate(val, { endOfDay = false } = {}) {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  const match = trimmed.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[,\s]+(\d{1,2}):(\d{1,2}))?$/
  );
  if (!match) return null;

  const day = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const year = parseInt(match[3], 10);
  const hasTime = match[4] !== undefined && match[5] !== undefined;
  const hour = hasTime ? parseInt(match[4], 10) : (endOfDay ? 23 : 0);
  const min = hasTime ? parseInt(match[5], 10) : (endOfDay ? 59 : 0);
  const sec = !hasTime && endOfDay ? 59 : 0;
  const ms = !hasTime && endOfDay ? 999 : 0;

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour < 0 || hour > 23 || min < 0 || min > 59) {
    return null;
  }

  const d = new Date(year, month - 1, day, hour, min, sec, ms);
  if (
    isNaN(d.getTime()) ||
    d.getFullYear() !== year ||
    d.getMonth() !== month - 1 ||
    d.getDate() !== day ||
    d.getHours() !== hour ||
    d.getMinutes() !== min
  ) {
    return null;
  }
  return d.toISOString();
}

/**
 * Convert Date, ISO string, or DD/MM/YYYY[, HH:mm] string to ISO 8601 UTC string.
 * @param {string|Date} val
 * @param {{ fallbackNow?: boolean, endOfDay?: boolean }} [options]
 * @returns {string|null}
 */
function toIsoDate(val, { fallbackNow = true, endOfDay = false } = {}) {
  if (val === undefined || val === null || val === '') {
    return fallbackNow ? new Date().toISOString() : null;
  }

  if (val instanceof Date) {
    return !isNaN(val.getTime()) ? val.toISOString() : (fallbackNow ? new Date().toISOString() : null);
  }

  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) {
      return fallbackNow ? new Date().toISOString() : null;
    }

    // Strict date-only YYYY-MM-DD
    const ymdMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (ymdMatch) {
      const y = parseInt(ymdMatch[1], 10);
      const m = parseInt(ymdMatch[2], 10);
      const d = parseInt(ymdMatch[3], 10);
      if (m < 1 || m > 12 || d < 1 || d > 31) {
        return fallbackNow ? new Date().toISOString() : null;
      }
      const dt = endOfDay
        ? new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999))
        : new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
      if (
        !isNaN(dt.getTime()) &&
        dt.getUTCFullYear() === y &&
        dt.getUTCMonth() === m - 1 &&
        dt.getUTCDate() === d
      ) {
        return dt.toISOString();
      }
      return fallbackNow ? new Date().toISOString() : null;
    }

    // Full ISO timestamp YYYY-MM-DDTHH:mm... or YYYY-MM-DD HH:mm...
    if (/^\d{4}-\d{2}-\d{2}[T\s]/.test(trimmed)) {
      const dt = new Date(trimmed);
      if (!isNaN(dt.getTime())) {
        return dt.toISOString();
      }
      return fallbackNow ? new Date().toISOString() : null;
    }

    // Money Manager CSV date
    const csvIso = parseCsvDate(trimmed, { endOfDay });
    if (csvIso) return csvIso;
  }

  return fallbackNow ? new Date().toISOString() : null;
}

/**
 * Format an ISO 8601 date string as Money Manager CSV local display format: "DD/MM/YYYY, HH:mm".
 * @param {string} isoStr
 * @returns {string}
 */
function formatCsvDate(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return String(isoStr);
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatDisplayDate(isoStr) {
  return formatCsvDate(isoStr);
}

/**
 * Pure UTC half-open month bounds: [monthStart, nextMonthStart).
 * @param {Date|string} [refDate]
 * @returns {{ monthStart: string, nextMonthStart: string }}
 */
function getMonthBounds(refDate = new Date()) {
  const d = refDate instanceof Date ? refDate : new Date(refDate);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const monthStart = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0)).toISOString();
  const nextMonthStart = new Date(Date.UTC(year, month + 1, 1, 0, 0, 0, 0)).toISOString();
  return { monthStart, nextMonthStart };
}

/**
 * Advance a YYYY-MM-DD date string by frequency using pure UTC arithmetic and month-end clamping.
 * E.g. 2026-01-31 + monthly -> 2026-02-28; 2024-01-31 + monthly -> 2024-02-29; 2024-02-29 + yearly -> 2025-02-28.
 * @param {string} dateStr
 * @param {'daily'|'weekly'|'monthly'|'yearly'} frequency
 * @returns {string} YYYY-MM-DD
 */
function addIntervalSafe(dateStr, frequency) {
  const baseStr =
    dateStr === undefined || dateStr === null || String(dateStr).trim() === ''
      ? new Date().toISOString().slice(0, 10)
      : String(dateStr).trim().slice(0, 10);

  const match = baseStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new Error(`Invalid date string for addIntervalSafe: ${dateStr}`);
  }

  let year = parseInt(match[1], 10);
  let month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error(`Invalid calendar date for addIntervalSafe: ${dateStr}`);
  }

  if (frequency === 'daily') {
    return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
  }
  if (frequency === 'weekly') {
    return new Date(Date.UTC(year, month - 1, day + 7)).toISOString().slice(0, 10);
  }
  if (frequency === 'monthly') {
    let targetMonth = month + 1;
    let targetYear = year;
    if (targetMonth > 12) {
      targetMonth = 1;
      targetYear += 1;
    }
    const maxDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
    return formatYmdUtc(targetYear, targetMonth, Math.min(day, maxDay));
  }
  if (frequency === 'yearly') {
    const targetYear = year + 1;
    const maxDay = new Date(Date.UTC(targetYear, month, 0)).getUTCDate();
    return formatYmdUtc(targetYear, month, Math.min(day, maxDay));
  }

  throw new Error(`Unsupported frequency: ${frequency}`);
}

module.exports = {
  parseCsvDate,
  toIsoDate,
  formatCsvDate,
  formatDisplayDate,
  getMonthBounds,
  addIntervalSafe
};
