'use strict';

/**
 * Shared configuration and constants for Hermes Expense Tracker
 */

const EXPENSE_CATS = ['Food', 'College', 'Personal', 'Transportation', 'Rent', 'Bills', 'Internship', 'Miscellaneous'];
const INCOME_CATS  = ['Work', 'Return', 'Gift', 'Other'];
const WALLETS      = ['UPI', 'Cash', 'Card', 'Bank Transfer'];

const CAT_COLORS = {
  Food: '#f59e0b',
  College: '#6366f1',
  Personal: '#ec4899',
  Transportation: '#14b8a6',
  Rent: '#f43f5e',
  Bills: '#3b82f6',
  Internship: '#8b5cf6',
  Miscellaneous: '#64748b',
  Work: '#10b981',
  Return: '#22d3ee',
  Gift: '#f97316',
  Other: '#94a3b8'
};

/**
 * Convert legacy date strings "DD/MM/YYYY, HH:mm" or "DD/MM/YYYY" or Date objects to ISO 8601 string
 * @param {string|Date} val
 * @returns {string} ISO 8601 string (e.g., "2026-07-26T11:54:00.000Z")
 */
function toIsoDate(val) {
  if (!val) return new Date().toISOString();
  if (val instanceof Date && !isNaN(val)) return val.toISOString();
  if (typeof val === 'string') {
    // Check if already ISO format (e.g., 2026-07-26T11:54:00.000Z or YYYY-MM-DD)
    if (/^\d{4}-\d{2}-\d{2}/.test(val.trim())) {
      const d = new Date(val.trim());
      if (!isNaN(d)) return d.toISOString();
    }
    // Match "DD/MM/YYYY, HH:mm" or "DD/MM/YYYY HH:mm" or "DD/MM/YYYY"
    const m = val.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[,\s]+(\d{1,2}):(\d{1,2}))?/);
    if (m) {
      const day = parseInt(m[1], 10);
      const month = parseInt(m[2], 10) - 1;
      const year = parseInt(m[3], 10);
      const hour = m[4] ? parseInt(m[4], 10) : 0;
      const min = m[5] ? parseInt(m[5], 10) : 0;
      const d = new Date(year, month, day, hour, min);
      if (!isNaN(d)) return d.toISOString();
    }
  }
  return new Date().toISOString();
}

/**
 * Format an ISO date string for user display ("DD/MM/YYYY, HH:mm")
 * @param {string} isoStr
 * @returns {string}
 */
function formatDisplayDate(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (isNaN(d)) return isoStr; // Fallback if parsing fails
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

module.exports = {
  EXPENSE_CATS,
  INCOME_CATS,
  WALLETS,
  CAT_COLORS,
  toIsoDate,
  formatDisplayDate
};
