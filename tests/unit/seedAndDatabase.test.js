'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { initDatabase } = require('../../src/config/database');
const { seedDatabase } = require('../../src/services/seedService');
const { createTransactionModel } = require('../../src/models/transactionModel');
const { createWalletModel } = require('../../src/models/walletModel');
const { createCategoryModel } = require('../../src/models/categoryModel');
const { createBudgetModel } = require('../../src/models/budgetModel');
const { createGoalModel } = require('../../src/models/goalModel');
const { createTemplateModel } = require('../../src/models/templateModel');

const PROD_DB = path.resolve(__dirname, '../../expenses.db');
const CSV_PATH = path.resolve(__dirname, '../fixtures/seed.csv');

describe('database migration & seedService', () => {
  it('idempotently seeds defaults and 417 CSV transactions, and respects seed=false', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-seed-'));
    try {
      const dbPath1 = path.join(tmpDir, 'seeded.db');
      const db1 = initDatabase(dbPath1);
      try {
        const res1 = seedDatabase(db1, { csvPath: CSV_PATH, seed: true });
        assert.equal(res1.seeded, true);
        assert.equal(res1.transactionsImported, 417);

        // Second run must be idempotent
        const res2 = seedDatabase(db1, { csvPath: CSV_PATH, seed: true });
        assert.equal(res2.transactionsImported, 0);

        assert.equal(createTransactionModel(db1).countAll(), 417);
        const wallets = createWalletModel(db1).findAllWithBalances();
        assert.equal(wallets.length, 4);
        assert.ok(wallets.some((w) => w.name === 'Bank Account'));

        const cats = createCategoryModel(db1).findAll();
        assert.equal(cats.length, 12);
        assert.ok(cats.some((c) => c.name === 'Intership'));

        assert.equal(createTemplateModel(db1).countAll(), 5);
        assert.equal(createGoalModel(db1).countAll(), 2);
        assert.equal(createBudgetModel(db1).countAll(), 4);
      } finally {
        db1.close();
      }

      const dbPath2 = path.join(tmpDir, 'unseeded.db');
      const db2 = initDatabase(dbPath2);
      try {
        const res3 = seedDatabase(db2, { csvPath: CSV_PATH, seed: false });
        assert.equal(res3.seeded, false);
        assert.equal(createTransactionModel(db2).countAll(), 0);
        assert.equal(createWalletModel(db2).countAll(), 0);
      } finally {
        db2.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('migrates a temp legacy DB to allow Transfer CHECK constraint & WAL without losing seeded rows', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-migrate-'));
    const tempCopy = path.join(tmpDir, 'expenses_copy.db');

    try {
      const { DatabaseSync } = require('node:sqlite');
      const legacyDb = new DatabaseSync(tempCopy);
      legacyDb.exec(`
        CREATE TABLE transactions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          date TEXT NOT NULL,
          type TEXT NOT NULL CHECK(type IN ('Expense', 'Income')),
          category TEXT NOT NULL,
          amount REAL NOT NULL,
          currency TEXT NOT NULL DEFAULT 'INR',
          memo TEXT NOT NULL DEFAULT '',
          wallet TEXT NOT NULL DEFAULT 'UPI',
          created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
        );
        INSERT INTO transactions (date, type, category, amount, currency, memo, wallet)
        VALUES ('2026-09-01T10:00:00.000Z', 'Expense', 'Food', 150, 'INR', 'legacy row', 'UPI');
      `);
      legacyDb.close();

      const db = initDatabase(tempCopy);
      try {
        const ddl = db
          .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'transactions'")
          .get().sql;
        assert.match(ddl, /'Transfer'/);
        assert.match(ddl, /transfer_wallet/);

        const journal = db.prepare('PRAGMA journal_mode;').get().journal_mode;
        assert.equal(journal.toLowerCase(), 'wal');

        const fk = db.prepare('PRAGMA foreign_keys;').get().foreign_keys;
        assert.equal(fk, 1);

        assert.equal(createTransactionModel(db).countAll(), 1);

        const created = createTransactionModel(db).create({
          date: '2026-11-28T10:00:00.000Z',
          type: 'Transfer',
          category: 'Transfer',
          amount: 500,
          currency: 'INR',
          memo: 'migration verify',
          wallet: 'Cash',
          transfer_wallet: 'UPI'
        });
        assert.equal(created.type, 'Transfer');
        assert.equal(created.transfer_wallet, 'UPI');
      } finally {
        db.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
