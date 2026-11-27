'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { initDatabase } = require('../../src/config/database');
const { createCsvService, parseCsvRecords } = require('../../src/services/csvService');
const { createTransactionModel } = require('../../src/models/transactionModel');
const { createWalletModel } = require('../../src/models/walletModel');

const CSV_PATH = path.resolve(__dirname, '../fixtures/seed.csv');

describe('csvService RFC-4180 & 411-row ground truth', () => {
  it('parses RFC-4180 quotes, escaped quotes, embedded commas, multiline memos, emojis, and empty fields', () => {
    const csv = [
      '"Date","Type","Category","Amount","Currency","Memo","Wallet"',
      '"20/08/2026, 03:05","Expense","Intership","-40.00","INR","banana 🍌 fruit","UPI"',
      '"06/08/2026, 19:56","Expense","Intership","-190.00","INR","bada pav , dahi bada","Cash"',
      '"06/01/2026, 15:06","Expense","College","-50.00","INR","","UPI"',
      '"05/01/2026, 12:00","Expense","Food","-100.00","INR","line1\n""quoted"", line2","UPI"',
      '"04/01/2026, 10:00","Transfer","Transfer","500.00","INR","topup","Cash -> UPI"'
    ].join('\n');

    const records = parseCsvRecords(csv);
    assert.equal(records.length, 6);
    assert.equal(records[4][5], 'line1\n"quoted", line2');

    const db = initDatabase(':memory:');
    try {
      const csvService = createCsvService(db);
      const res = csvService.importCsv(csv);
      assert.equal(res.imported, 5);
      assert.equal(res.skipped, 0);
      assert.equal(res.errors.length, 0);

      const txns = createTransactionModel(db).findAllRows();
      const xfer = txns.find((t) => t.type === 'Transfer');
      assert.ok(xfer);
      assert.equal(xfer.wallet, 'Cash');
      assert.equal(xfer.transfer_wallet, 'UPI');

      const exported = csvService.exportCsv();
      assert.ok(exported.includes('"line1\n""quoted"", line2"'));
      assert.ok(exported.includes('"Cash -> UPI"'));
    } finally {
      db.close();
    }
  });

  it('imports all 417 ground-truth rows from CSV_2026_11_28_01_18_50.csv and round-trips cleanly', () => {
    const rawCsv = fs.readFileSync(CSV_PATH, 'utf-8');
    const db1 = initDatabase(':memory:');
    const db2 = initDatabase(':memory:');

    try {
      const csvService1 = createCsvService(db1);
      const res1 = csvService1.importCsv(rawCsv);
      assert.equal(res1.imported, 417);
      assert.equal(res1.skipped, 0);
      assert.equal(res1.errors.length, 0);

      const totals = createTransactionModel(db1).getTotals();
      assert.equal(totals.totalIncome, 12670);
      assert.equal(totals.totalExpense, 361232);

      const wallets = createWalletModel(db1).findAllWithBalances();
      const upi = wallets.find((w) => w.name === 'UPI');
      const cash = wallets.find((w) => w.name === 'Cash');
      assert.equal(upi.current_balance, -234984);
      assert.equal(cash.current_balance, -113578);

      const breakdown = createTransactionModel(db1).getCategoryBreakdown();
      const intership = breakdown.find((c) => c.category === 'Intership');
      assert.equal(intership.count, 260);
      assert.equal(intership.total, 154760);

      const allRows = createTransactionModel(db1).findAllRows();
      assert.ok(allRows.some((r) => r.memo === 'banana 🍌 fruit'));
      assert.ok(allRows.some((r) => r.memo === 'meesho birthday 🎊'));
      assert.ok(allRows.some((r) => r.memo === 'bada pav , dahi bada'));
      assert.ok(allRows.some((r) => r.memo === 'icecream, colddrink'));
      assert.ok(allRows.some((r) => r.memo === '' && r.category === 'College'));

      const exportedCsv = csvService1.exportCsv();
      const csvService2 = createCsvService(db2);
      const res2 = csvService2.importCsv(exportedCsv);
      assert.equal(res2.imported, 417);
      assert.equal(res2.skipped, 0);

      const totals2 = createTransactionModel(db2).getTotals();
      assert.deepEqual(totals2, totals);

      // Re-importing the same cumulative CSV + 1 new row must skip all 417 existing rows and add only 1
      const novExtra = `${rawCsv.trimEnd()}\n"29/11/2026, 10:00","Expense","Food","-95.00","INR","november-new","UPI"\n`;
      const res3 = csvService1.importCsv(novExtra);
      assert.equal(res3.imported, 1);
      assert.equal(res3.duplicatesSkipped, 417);
      assert.equal(createTransactionModel(db1).countAll(), 418);
    } finally {
      db1.close();
      db2.close();
    }
  });

  it('reports invalid rows without crashing valid rows', () => {
    const csv = [
      '"Date","Type","Category","Amount","Currency","Memo","Wallet"',
      '"06/01/2026, 15:06","Expense","Food","-50.00","INR","good","UPI"',
      '"31/02/2026, 15:06","Expense","Food","-50.00","INR","bad date","UPI"',
      '"06/01/2026, 15:06","Transfer","Transfer","50.00","INR","bad xfer","UPI -> UPI"',
      '"06/01/2026, 15:06","Expense","Food","abc","INR","bad amt","UPI"'
    ].join('\n');

    const db = initDatabase(':memory:');
    try {
      const res = createCsvService(db).importCsv(csv);
      assert.equal(res.imported, 1);
      assert.equal(res.skipped, 3);
      assert.equal(res.errors.length, 3);
    } finally {
      db.close();
    }
  });
});
