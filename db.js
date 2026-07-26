'use strict';
/**
 * Database layer using Node.js built-in node:sqlite (available since v22.5).
 * No native compilation required.
 */
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs   = require('fs');

const DB_PATH  = path.join(__dirname, 'expenses.db');
const CSV_PATH = path.join(__dirname, 'CSV_2026_07_26_11_54_20.csv');

const db = new DatabaseSync(DB_PATH);

// ── Schema ────────────────────────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS transactions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    date       TEXT    NOT NULL,
    type       TEXT    NOT NULL,
    category   TEXT    NOT NULL,
    amount     REAL    NOT NULL,
    currency   TEXT    NOT NULL DEFAULT 'INR',
    memo       TEXT    NOT NULL DEFAULT '',
    wallet     TEXT    NOT NULL DEFAULT 'UPI',
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
  );
  CREATE INDEX IF NOT EXISTS idx_date ON transactions(date);
  CREATE INDEX IF NOT EXISTS idx_type ON transactions(type);
`);

// ── Import CSV on first run ───────────────────────────────────────────────────
function importCSV() {
  const count = db.prepare('SELECT COUNT(*) AS n FROM transactions').get().n;
  if (count > 0) {
    console.log(`[DB] ${count} transactions already in database — skipping CSV import.`);
    return;
  }
  if (!fs.existsSync(CSV_PATH)) {
    console.log('[DB] CSV file not found — starting with empty database.');
    return;
  }

  const lines = fs.readFileSync(CSV_PATH, 'utf-8').trim().split('\n');
  const insert = db.prepare(
    `INSERT INTO transactions (date, type, category, amount, currency, memo, wallet)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  let imported = 0;
  // Wrap in a transaction for speed
  const insertAll = db.prepare('BEGIN');
  insertAll.run();
  try {
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const cols = splitCSV(line);
      if (cols.length < 7) continue;
      const amount = parseFloat(cols[3]);
      if (isNaN(amount)) continue;
      insert.run(
        cols[0].trim(),
        cols[1].trim(),
        cols[2].trim(),
        amount,
        (cols[4] || 'INR').trim(),
        cols[5].trim(),
        cols[6].trim()
      );
      imported++;
    }
    db.prepare('COMMIT').run();
  } catch (e) {
    db.prepare('ROLLBACK').run();
    throw e;
  }
  console.log(`[DB] Imported ${imported} transactions from CSV.`);
}

function splitCSV(line) {
  const result = [];
  let inQuote = false, cur = '';
  for (const ch of line) {
    if (ch === '"' && !inQuote) { inQuote = true;  continue; }
    if (ch === '"' &&  inQuote) { inQuote = false; continue; }
    if (ch === ',' && !inQuote) { result.push(cur); cur = ''; continue; }
    cur += ch;
  }
  result.push(cur);
  return result;
}

importCSV();

// ── Queries ───────────────────────────────────────────────────────────────────
function getAll({ type, category, wallet, from, to, search } = {}) {
  let q = 'SELECT * FROM transactions WHERE 1=1';
  const params = [];
  if (type)     { q += ' AND type = ?';       params.push(type); }
  if (category) { q += ' AND category = ?';   params.push(category); }
  if (wallet)   { q += ' AND wallet = ?';     params.push(wallet); }
  if (from)     { q += ' AND date >= ?';      params.push(from); }
  if (to)       { q += ' AND date <= ?';      params.push(to + ' 23:59'); }
  if (search)   { q += ' AND memo LIKE ?';    params.push('%' + search + '%'); }
  q += ' ORDER BY created_at DESC, id DESC';
  return db.prepare(q).all(...params);
}

function insert(row) {
  const stmt = db.prepare(
    `INSERT INTO transactions (date, type, category, amount, currency, memo, wallet)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const info = stmt.run(
    row.date, row.type, row.category,
    parseFloat(row.amount),
    row.currency || 'INR',
    row.memo     || '',
    row.wallet
  );
  return getById(info.lastInsertRowid);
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

module.exports = { getAll, insert, getById, getSummary, deleteById };
