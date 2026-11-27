'use strict';

const { AppError } = require('../utils/errors');
const { toIsoDate, formatCsvDate } = require('../utils/dateUtils');
const {
  VALID_TRANSACTION_TYPES,
  CAT_COLORS,
  DEFAULT_CURRENCY,
  DEFAULT_WALLET
} = require('../config/constants');
const { createTransactionModel } = require('../models/transactionModel');
const { createWalletModel } = require('../models/walletModel');
const { createCategoryModel } = require('../models/categoryModel');

const EXPECTED_HEADERS = ['date', 'type', 'category', 'amount', 'currency', 'memo', 'wallet'];

/**
 * Full RFC-4180 CSV parser handling BOM, CRLF/LF, QUOTE_ALL, escaped "" quotes,
 * embedded commas, and multiline quoted fields.
 * @param {string} csvText
 * @returns {string[][]}
 */
function parseCsvRecords(csvText) {
  const input = String(csvText || '').replace(/^\uFEFF/, '');
  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let fieldStarted = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < input.length && input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
      continue;
    }

    if (ch === ',') {
      row.push(field);
      field = '';
      fieldStarted = false;
      continue;
    }

    if (ch === '\r') {
      if (i + 1 < input.length && input[i + 1] === '\n') {
        i++;
      }
      row.push(field);
      records.push(row);
      row = [];
      field = '';
      fieldStarted = false;
      continue;
    }

    if (ch === '\n') {
      row.push(field);
      records.push(row);
      row = [];
      field = '';
      fieldStarted = false;
      continue;
    }

    field += ch;
    fieldStarted = true;
  }

  if (inQuotes) {
    throw new AppError('Malformed CSV: unterminated quoted field', 400, 'INVALID_CSV');
  }

  if (fieldStarted || row.length > 0) {
    row.push(field);
    records.push(row);
  }

  return records;
}

function escapeCsvField(val) {
  const str = val === undefined || val === null ? '' : String(val);
  return `"${str.replace(/"/g, '""')}"`;
}

function serializeTransactionsCsv(transactions) {
  const header = '"Date","Type","Category","Amount","Currency","Memo","Wallet"';
  const lines = [header];

  for (const t of transactions) {
    const displayDate = formatCsvDate(t.date);
    const numAmount = Math.abs(Number(t.amount) || 0);
    const signedAmount = t.type === 'Expense' ? `-${numAmount.toFixed(2)}` : numAmount.toFixed(2);
    const walletField =
      t.type === 'Transfer' && t.transfer_wallet
        ? `${t.wallet} -> ${t.transfer_wallet}`
        : t.wallet || DEFAULT_WALLET;

    const row = [
      escapeCsvField(displayDate),
      escapeCsvField(t.type),
      escapeCsvField(t.category || ''),
      escapeCsvField(signedAmount),
      escapeCsvField(t.currency || DEFAULT_CURRENCY),
      escapeCsvField(t.memo !== undefined && t.memo !== null ? t.memo : ''),
      escapeCsvField(walletField)
    ];
    lines.push(row.join(','));
  }

  return lines.join('\n') + '\n';
}

function parseTransactionsCsv(csvText) {
  if (typeof csvText !== 'string' || !csvText.trim()) {
    throw new AppError('CSV content is required', 400, 'INVALID_CSV');
  }

  const records = parseCsvRecords(csvText);
  if (records.length === 0) {
    throw new AppError('CSV content is empty', 400, 'INVALID_CSV');
  }

  const header = records[0].map((h) => h.trim().toLowerCase());
  const headerMatches =
    header.length >= 7 && EXPECTED_HEADERS.every((col, idx) => header[idx] === col);
  if (!headerMatches) {
    throw new AppError(
      'Invalid CSV header. Expected: Date,Type,Category,Amount,Currency,Memo,Wallet',
      400,
      'INVALID_CSV_HEADER'
    );
  }

  const rows = [];
  const errors = [];

  for (let i = 1; i < records.length; i++) {
    const cols = records[i];
    if (cols.length === 1 && cols[0].trim() === '') {
      continue;
    }

    const rowNum = i + 1;
    if (cols.length < 7) {
      errors.push({ row: rowNum, error: `Expected 7 columns, got ${cols.length}` });
      continue;
    }

    const rawDate = cols[0].trim();
    const rawType = cols[1].trim();
    const rawCategory = cols[2].trim();
    const rawAmountStr = cols[3].trim();
    const rawCurrency = cols[4].trim();
    const rawMemo = cols[5] !== undefined ? cols[5] : '';
    const rawWallet = cols[6].trim();

    const isoDate = toIsoDate(rawDate, { fallbackNow: false });
    if (!isoDate) {
      errors.push({ row: rowNum, error: `Invalid date: "${rawDate}"` });
      continue;
    }

    if (!VALID_TRANSACTION_TYPES.includes(rawType)) {
      errors.push({ row: rowNum, error: `Invalid transaction type: "${rawType}"` });
      continue;
    }

    const parsedAmount = Number(rawAmountStr);
    const absAmount = Math.abs(parsedAmount);
    if (!rawAmountStr || !Number.isFinite(parsedAmount) || absAmount <= 0) {
      errors.push({ row: rowNum, error: `Invalid amount: "${rawAmountStr}"` });
      continue;
    }

    let wallet = rawWallet || DEFAULT_WALLET;
    let transferWallet = null;
    let category = rawCategory;

    if (rawType === 'Transfer') {
      const parts = rawWallet.split(/\s*->\s*/);
      if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) {
        errors.push({ row: rowNum, error: `Transfer wallet must use "From -> To" format: "${rawWallet}"` });
        continue;
      }
      wallet = parts[0].trim();
      transferWallet = parts[1].trim();
      if (wallet === transferWallet) {
        errors.push({ row: rowNum, error: `Transfer source and destination wallet cannot match: "${wallet}"` });
        continue;
      }
      category = category || 'Transfer';
    } else {
      category = category || 'Miscellaneous';
    }

    rows.push({
      date: isoDate,
      type: rawType,
      category,
      amount: absAmount,
      currency: rawCurrency || DEFAULT_CURRENCY,
      memo: rawMemo,
      wallet,
      transfer_wallet: transferWallet
    });
  }

  return { rows, errors };
}

function createCsvService(db) {
  const transactionModel = createTransactionModel(db);
  const walletModel = createWalletModel(db);
  const categoryModel = createCategoryModel(db);

  function buildFingerprint({ date, type, category, amount_paise, amount, currency, memo, wallet, transfer_wallet }) {
    const paise = amount_paise !== undefined && amount_paise !== null
      ? Math.round(Number(amount_paise))
      : Math.round(Number(amount || 0) * 100);
    return [
      date,
      type,
      category || '',
      paise,
      currency || DEFAULT_CURRENCY,
      memo !== undefined && memo !== null ? String(memo) : '',
      wallet || DEFAULT_WALLET,
      transfer_wallet || ''
    ].join('|');
  }

  function importCsv(csvText) {
    const { rows, errors } = parseTransactionsCsv(csvText);

    // Build multiset of existing active transactions so cumulative CSV uploads
    // (e.g. Sept export followed by Nov export) only add genuinely new rows
    // while still preserving intentional duplicate occurrences within a single CSV.
    const existingCounts = new Map();
    const existingRows = db.prepare(`
      SELECT date, type, category, amount, amount_paise, currency, memo, wallet, transfer_wallet
      FROM transactions
      WHERE deleted_at IS NULL
    `).all();
    for (const ex of existingRows) {
      const k = buildFingerprint(ex);
      existingCounts.set(k, (existingCounts.get(k) || 0) + 1);
    }

    const seenInCsv = new Map();
    let imported = 0;
    let duplicatesSkipped = 0;

    db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of rows) {
        const key = buildFingerprint(row);
        const occurrence = (seenInCsv.get(key) || 0) + 1;
        seenInCsv.set(key, occurrence);

        if (occurrence <= (existingCounts.get(key) || 0)) {
          duplicatesSkipped++;
          continue;
        }

        walletModel.createIfNotExists({ name: row.wallet });
        if (row.transfer_wallet) {
          walletModel.createIfNotExists({ name: row.transfer_wallet });
        }
        if (row.type !== 'Transfer') {
          categoryModel.createIfNotExists({
            name: row.category,
            type: row.type,
            color: CAT_COLORS[row.category] || '#8b5cf6'
          });
        }
        transactionModel.create(row);
        imported++;
      }
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }

    return {
      imported,
      duplicatesSkipped,
      skipped: errors.length,
      errors
    };
  }

  function exportCsv(filters = {}) {
    const normalized = {};
    if (filters.type) normalized.type = String(filters.type).trim();
    if (filters.category) normalized.category = String(filters.category).trim();
    if (filters.wallet) normalized.wallet = String(filters.wallet).trim();
    if (filters.search) normalized.search = String(filters.search);

    if (filters.from) {
      const isoFrom = toIsoDate(String(filters.from), { fallbackNow: false, endOfDay: false });
      if (!isoFrom) throw new AppError('Invalid from date', 400, 'INVALID_DATE');
      normalized.from = isoFrom;
    }
    if (filters.to) {
      const isoTo = toIsoDate(String(filters.to), { fallbackNow: false, endOfDay: true });
      if (!isoTo) throw new AppError('Invalid to date', 400, 'INVALID_DATE');
      normalized.to = isoTo;
    }

    const txns = transactionModel.findAllRows(normalized);
    return serializeTransactionsCsv(txns);
  }

  return {
    parseCsvRecords,
    parseTransactionsCsv,
    serializeTransactionsCsv,
    importCsv,
    exportCsv
  };
}

module.exports = {
  createCsvService,
  parseCsvRecords,
  parseTransactionsCsv,
  serializeTransactionsCsv
};
