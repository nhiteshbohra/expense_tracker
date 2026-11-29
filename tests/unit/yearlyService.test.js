'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createApp } = require('../../src/app');

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rupeetrack-yearly-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const { app, db, close } = createApp({ dbPath, seed: false });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const req = async (method, p, body) => {
    const res = await fetch(`${baseUrl}${p}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined
    });
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : await res.text();
    return { status: res.status, data };
  };
  const cleanup = async () => {
    await new Promise((r) => server.close(r));
    close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };
  return { db, tmpDir, req, cleanup };
}

test('Yearly Books & Rollover: separate year calculations, backup (.mmbak + .csv), close rollover preserves exact wallet balances, inspect archive, and restore cleanly', async () => {
  const { tmpDir, req, cleanup } = await startTempServer();
  try {
    await req('POST', '/api/wallets', { name: 'UPI', initial_balance: 1000 });
    await req('POST', '/api/wallets', { name: 'Cash', initial_balance: 500 });

    // 2025 transactions: +5000 Income, -1200 Expense, Transfer 300 UPI->Cash
    await req('POST', '/api/transactions', { date: '2025-05-10T10:00:00.000Z', type: 'Income', category: 'Work', amount: 5000, wallet: 'UPI', memo: 'May Salary' });
    await req('POST', '/api/transactions', { date: '2025-06-15T10:00:00.000Z', type: 'Expense', category: 'Food', amount: 1200, wallet: 'UPI', memo: 'Groceries' });
    await req('POST', '/api/transactions', { date: '2025-08-01T10:00:00.000Z', type: 'Transfer', category: 'Transfer', amount: 300, wallet: 'UPI', transfer_wallet: 'Cash', memo: 'ATM' });

    // 2026 transaction: -400 Expense from Cash
    await req('POST', '/api/transactions', { date: '2026-02-20T10:00:00.000Z', type: 'Expense', category: 'Bills', amount: 400, wallet: 'Cash', memo: 'Wi-Fi' });

    // Expected live balances BEFORE rollover:
    // UPI: 1000 + 5000 - 1200 - 300 = 4500
    // Cash: 500 + 300 - 400 = 400
    const walletsBefore = await req('GET', '/api/wallets');
    const upiBefore = walletsBefore.data.find((w) => w.name === 'UPI').current_balance;
    const cashBefore = walletsBefore.data.find((w) => w.name === 'Cash').current_balance;
    assert.equal(upiBefore, 4500);
    assert.equal(cashBefore, 400);

    // List years (Calendar)
    const yearsRes = await req('GET', '/api/years?mode=calendar');
    assert.equal(yearsRes.status, 200);
    const y2025 = yearsRes.data.find((y) => y.periodKey === '2025');
    const y2026 = yearsRes.data.find((y) => y.periodKey === '2026');
    assert.equal(y2025.totalIncome, 5000);
    assert.equal(y2025.totalExpense, 1200);
    assert.equal(y2025.netSavings, 3800);
    assert.equal(y2025.transactionCount, 3);
    assert.equal(y2026.totalExpense, 400);
    assert.equal(y2026.transactionCount, 1);

    // Close & Roll Over 2025 with automatic encrypted .mmbak + .csv archive
    const backupDir = path.join(tmpDir, 'YearBackups');
    const closeRes = await req('POST', '/api/years/2025/close', { mode: 'calendar', backupDir });
    assert.equal(closeRes.status, 200);
    assert.equal(closeRes.data.archivedCount, 3);
    assert.equal(fs.existsSync(closeRes.data.backupFilePath), true);
    assert.equal(fs.existsSync(closeRes.data.csvFilePath), true);

    // Active summary should now ONLY reflect 2026 (fresh yearly calculation: 0 income, 400 expense),
    // while live wallet balances stay 100% IDENTICAL (UPI = 4500, Cash = 400)!
    const sumAfter = await req('GET', '/api/summary');
    assert.equal(sumAfter.data.totalIncome, 0);
    assert.equal(sumAfter.data.totalExpense, 400);
    assert.equal(sumAfter.data.netBalance, 4900);

    const walletsAfter = await req('GET', '/api/wallets');
    assert.equal(walletsAfter.data.find((w) => w.name === 'UPI').current_balance, 4500);
    assert.equal(walletsAfter.data.find((w) => w.name === 'Cash').current_balance, 400);

    // Inspect archived 2025 transactions & export CSV
    const archTxns = await req('GET', '/api/years/2025/transactions');
    assert.equal(archTxns.data.status, 'Closed');
    assert.equal(archTxns.data.transactions.length, 3);

    const csvRes = await req('GET', '/api/years/2025/export/csv');
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.data, /May Salary/);

    // Restore 2025 cleanly back to active and verify exact balances & counts
    const restRes = await req('POST', '/api/years/2025/restore');
    assert.equal(restRes.status, 200);
    assert.equal(restRes.data.restoredCount, 3);

    const walletsRestored = await req('GET', '/api/wallets');
    assert.equal(walletsRestored.data.find((w) => w.name === 'UPI').current_balance, 4500);
    assert.equal(walletsRestored.data.find((w) => w.name === 'Cash').current_balance, 400);

    const sumRestored = await req('GET', '/api/summary');
    assert.equal(sumRestored.data.totalIncome, 5000);
    assert.equal(sumRestored.data.totalExpense, 1600);
  } finally {
    await cleanup();
  }
});
