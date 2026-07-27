'use strict';
/**
 * Database layer using Node.js built-in node:sqlite (available since v22.5).
 */
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs   = require('fs');
const { toIsoDate } = require('./config');

const DB_PATH  = path.join(__dirname, 'expenses.db');
const CSV_PATH = path.join(__dirname, 'CSV_2026_07_26_11_54_20.csv');

const db = new DatabaseSync(DB_PATH);

// ── Schema Initialization ──────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS transactions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    date       TEXT    NOT NULL,
    type       TEXT    NOT NULL CHECK(type IN ('Expense', 'Income')),
    category   TEXT    NOT NULL,
    amount     REAL    NOT NULL,
    currency   TEXT    NOT NULL DEFAULT 'INR',
    memo       TEXT    NOT NULL DEFAULT '',
    wallet     TEXT    NOT NULL DEFAULT 'UPI',
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
  );
  CREATE INDEX IF NOT EXISTS idx_date ON transactions(date);
  CREATE INDEX IF NOT EXISTS idx_type ON transactions(type);
  CREATE INDEX IF NOT EXISTS idx_cat  ON transactions(category);
`);

// ── Migration: Convert existing legacy DD/MM/YYYY dates to ISO 8601 ────────
function migrateLegacyDates() {
  try {
    const rows = db.prepare(`SELECT id, date FROM transactions WHERE date LIKE '%/%'`).all();
    if (rows.length === 0) return;

    const updateStmt = db.prepare(`UPDATE transactions SET date = ? WHERE id = ?`);
    db.exec('BEGIN');
    for (const r of rows) {
      const iso = toIsoDate(r.date);
      updateStmt.run(iso, r.id);
    }
    db.exec('COMMIT');
    console.log(`[DB] Migrated ${rows.length} legacy date records to ISO-8601 format.`);
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    console.error('[DB] Migration error:', e.message);
  }
}

// ── CSV Import on first run ─────────────────────────────────────────────────
function importCSV() {
  const count = db.prepare('SELECT COUNT(*) AS n FROM transactions').get().n;
  if (count > 0) {
    console.log(`[DB] ${count} transactions in database.`);
    return;
  }
  if (!fs.existsSync(CSV_PATH)) {
    console.log('[DB] Seed CSV file not found — starting with empty database.');
    return;
  }

  const lines = fs.readFileSync(CSV_PATH, 'utf-8').trim().split('\n');
  const insertStmt = db.prepare(
    `INSERT INTO transactions (date, type, category, amount, currency, memo, wallet)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  let imported = 0;
  db.exec('BEGIN');
  try {
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const cols = splitCSV(line);
      if (cols.length < 7) continue;
      const amount = parseFloat(cols[3]);
      if (isNaN(amount)) continue;

      const isoDate = toIsoDate(cols[0].trim());
      insertStmt.run(
        isoDate,
        cols[1].trim(),
        cols[2].trim(),
        amount,
        (cols[4] || 'INR').trim(),
        cols[5].trim(),
        cols[6].trim()
      );
      imported++;
    }
    db.exec('COMMIT');
    console.log(`[DB] Imported ${imported} seed transactions from CSV.`);
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function splitCSV(line) {
  const result = [];
  let inQuote = false, cur = '';
  for (const ch of line) {
    if (ch === '"') { inQuote = !inQuote; continue; }
    if (ch === ',' && !inQuote) { result.push(cur); cur = ''; continue; }
    cur += ch;
  }
  result.push(cur);
  return result;
}

// Run legacy date migration and initial seed import
migrateLegacyDates();
importCSV();

// ── Queries & Mutators ──────────────────────────────────────────────────────
function getAll({ type, category, wallet, from, to, search, limit, offset } = {}) {
  let whereClauses = ['1=1'];
  const params = [];

  if (type) {
    whereClauses.push('type = ?');
    params.push(type);
  }
  if (category) {
    whereClauses.push('category = ?');
    params.push(category);
  }
  if (wallet) {
    whereClauses.push('wallet = ?');
    params.push(wallet);
  }
  if (from) {
    whereClauses.push('date >= ?');
    params.push(toIsoDate(from));
  }
  if (to) {
    whereClauses.push('date <= ?');
    const toDate = new Date(toIsoDate(to));
    toDate.setHours(23, 59, 59, 999);
    params.push(toDate.toISOString());
  }
  if (search) {
    whereClauses.push('memo LIKE ?');
    params.push(`%${search}%`);
  }

  const whereStr = whereClauses.join(' AND ');

  if (limit !== undefined && limit !== null) {
    const countSql = `SELECT COUNT(*) AS total FROM transactions WHERE ${whereStr}`;
    const total = db.prepare(countSql).get(...params).total;

    const dataSql = `SELECT * FROM transactions WHERE ${whereStr} ORDER BY date DESC, id DESC LIMIT ? OFFSET ?`;
    const rows = db.prepare(dataSql).all(...params, parseInt(limit, 10), parseInt(offset || 0, 10));

    return { data: rows, total, limit: parseInt(limit, 10), offset: parseInt(offset || 0, 10) };
  }

  const sql = `SELECT * FROM transactions WHERE ${whereStr} ORDER BY date DESC, id DESC`;
  return db.prepare(sql).all(...params);
}

function insert(row) {
  const stmt = db.prepare(
    `INSERT INTO transactions (date, type, category, amount, currency, memo, wallet)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const isoDate = toIsoDate(row.date);
  const info = stmt.run(
    isoDate,
    row.type,
    row.category,
    parseFloat(row.amount),
    row.currency || 'INR',
    row.memo || '',
    row.wallet
  );
  return getById(info.lastInsertRowid);
}

function insertBatch(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const stmt = db.prepare(
    `INSERT INTO transactions (date, type, category, amount, currency, memo, wallet)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  const insertedIds = [];
  db.exec('BEGIN');
  try {
    for (const row of rows) {
      const isoDate = toIsoDate(row.date);
      const info = stmt.run(
        isoDate,
        row.type,
        row.category,
        parseFloat(row.amount),
        row.currency || 'INR',
        row.memo || '',
        row.wallet
      );
      insertedIds.push(info.lastInsertRowid);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  return insertedIds.map(id => getById(id));
}

function updateById(id, row) {
  const existing = getById(id);
  if (!existing) return null;

  const stmt = db.prepare(`
    UPDATE transactions
    SET date = ?, type = ?, category = ?, amount = ?, currency = ?, memo = ?, wallet = ?
    WHERE id = ?
  `);

  const isoDate = toIsoDate(row.date || existing.date);
  stmt.run(
    isoDate,
    row.type || existing.type,
    row.category || existing.category,
    parseFloat(row.amount !== undefined ? row.amount : existing.amount),
    row.currency || existing.currency || 'INR',
    row.memo !== undefined ? row.memo : existing.memo,
    row.wallet || existing.wallet,
    id
  );
  return getById(id);
}

function getById(id) {
  return db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
}

function getSummary() {
  const totals = db.prepare(`
    SELECT type, SUM(ABS(amount)) AS total, COUNT(*) AS count
    FROM transactions GROUP BY type
  `).all();
  const byCat = db.prepare(`
    SELECT category, SUM(ABS(amount)) AS total, COUNT(*) AS count
    FROM transactions WHERE type = 'Expense'
    GROUP BY category ORDER BY total DESC
  `).all();
  return { totals, byCat };
}

function deleteById(id) {
  return db.prepare('DELETE FROM transactions WHERE id = ?').run(id);
}

module.exports = { getAll, insert, insertBatch, updateById, getById, getSummary, deleteById };
