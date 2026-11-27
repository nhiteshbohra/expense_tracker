'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const TRANSACTIONS_DDL = `
  CREATE TABLE IF NOT EXISTS transactions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    date            TEXT    NOT NULL,
    type            TEXT    NOT NULL CHECK(type IN ('Expense', 'Income', 'Transfer')),
    category        TEXT    NOT NULL,
    amount          REAL    NOT NULL,
    currency        TEXT    NOT NULL DEFAULT 'INR',
    memo            TEXT    NOT NULL DEFAULT '',
    wallet          TEXT    NOT NULL DEFAULT 'UPI',
    transfer_wallet TEXT    DEFAULT NULL,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
  );
`;

const INDEX_DDL = `
  CREATE INDEX IF NOT EXISTS idx_txn_date ON transactions(date);
  CREATE INDEX IF NOT EXISTS idx_txn_type ON transactions(type);
  CREATE INDEX IF NOT EXISTS idx_txn_cat  ON transactions(category);
  CREATE INDEX IF NOT EXISTS idx_txn_wal  ON transactions(wallet);
  CREATE INDEX IF NOT EXISTS idx_txn_transfer_wal ON transactions(transfer_wallet);
`;

function createSchema(db) {
  db.exec(`
    ${TRANSACTIONS_DDL}

    CREATE TABLE IF NOT EXISTS wallets (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      name               TEXT UNIQUE NOT NULL,
      color              TEXT DEFAULT '#8b5cf6',
      icon               TEXT DEFAULT 'wallet',
      initial_balance    REAL NOT NULL DEFAULT 0.0,
      exclude_from_total INTEGER NOT NULL DEFAULT 0,
      created_at         INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS categories (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT UNIQUE NOT NULL,
      type       TEXT NOT NULL CHECK(type IN ('Expense', 'Income')),
      color      TEXT DEFAULT '#8b5cf6',
      icon       TEXT DEFAULT 'tag',
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS budgets (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      category      TEXT UNIQUE NOT NULL,
      monthly_limit REAL NOT NULL,
      created_at    INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS recurring (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      name          TEXT NOT NULL,
      type          TEXT NOT NULL CHECK(type IN ('Expense', 'Income')),
      category      TEXT NOT NULL,
      amount        REAL NOT NULL,
      wallet        TEXT NOT NULL DEFAULT 'UPI',
      memo          TEXT DEFAULT '',
      frequency     TEXT NOT NULL CHECK(frequency IN ('daily', 'weekly', 'monthly', 'yearly')),
      next_run_date TEXT NOT NULL,
      active        INTEGER NOT NULL DEFAULT 1,
      last_run_date TEXT,
      created_at    INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS debts (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      person      TEXT NOT NULL,
      type        TEXT NOT NULL CHECK(type IN ('Lent', 'Borrowed')),
      amount      REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0.0,
      due_date    TEXT,
      note        TEXT DEFAULT '',
      status      TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Partially Paid', 'Settled')),
      created_at  INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS goals (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      name          TEXT NOT NULL,
      target_amount REAL NOT NULL,
      saved_amount  REAL NOT NULL DEFAULT 0.0,
      target_date   TEXT,
      image_url     TEXT,
      created_at    INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS templates (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      type       TEXT NOT NULL CHECK(type IN ('Expense', 'Income')),
      category   TEXT NOT NULL,
      amount     REAL NOT NULL,
      wallet     TEXT NOT NULL DEFAULT 'UPI',
      memo       TEXT DEFAULT '',
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );
  `);
}

function migrateDatabase(db) {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'transactions'")
    .get();
  if (!row || !row.sql) {
    db.exec(INDEX_DDL);
    return;
  }

  const cols = db.prepare('PRAGMA table_info(transactions)').all();
  const hasTransferWallet = cols.some((c) => c.name === 'transfer_wallet');
  const hasTransferCheck = /CHECK\s*\(\s*type\s+IN\s*\([^)]*'Transfer'/i.test(row.sql);

  if (!hasTransferWallet || !hasTransferCheck) {
    const transferColExpr = hasTransferWallet ? 'transfer_wallet' : 'NULL';
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`
        CREATE TABLE transactions_new (
          id              INTEGER PRIMARY KEY AUTOINCREMENT,
          date            TEXT    NOT NULL,
          type            TEXT    NOT NULL CHECK(type IN ('Expense', 'Income', 'Transfer')),
          category        TEXT    NOT NULL,
          amount          REAL    NOT NULL,
          currency        TEXT    NOT NULL DEFAULT 'INR',
          memo            TEXT    NOT NULL DEFAULT '',
          wallet          TEXT    NOT NULL DEFAULT 'UPI',
          transfer_wallet TEXT    DEFAULT NULL,
          created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
        );

        INSERT INTO transactions_new (id, date, type, category, amount, currency, memo, wallet, transfer_wallet, created_at)
        SELECT id, date, type, category, amount, currency, memo, wallet, ${transferColExpr}, created_at
        FROM transactions;

        DROP TABLE transactions;
        ALTER TABLE transactions_new RENAME TO transactions;
      `);
      db.exec(`
        DROP INDEX IF EXISTS idx_date;
        DROP INDEX IF EXISTS idx_type;
        DROP INDEX IF EXISTS idx_cat;
      `);
      db.exec(INDEX_DDL);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }
  } else {
    db.exec(INDEX_DDL);
  }
}

/**
 * Initialize SQLite database at dbPath, apply PRAGMAs, schema, and migrations.
 * @param {string} [dbPath]
 * @returns {DatabaseSync}
 */
function initDatabase(dbPath = path.join(__dirname, '..', '..', 'expenses.db')) {
  const target = dbPath || path.join(__dirname, '..', '..', 'expenses.db');
  if (target !== ':memory:') {
    fs.mkdirSync(path.dirname(target), { recursive: true });
  }

  const db = new DatabaseSync(target);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (target !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  createSchema(db);
  migrateDatabase(db);
  return db;
}

module.exports = {
  initDatabase,
  createSchema,
  migrateDatabase
};
