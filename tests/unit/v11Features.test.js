'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createApp } = require('../../src/app');
const { createRecurringService } = require('../../src/services/recurringService');
const { createEncryptedBackup } = require('../../src/services/backupService');

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rupeetrack-v11-'));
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
    return { status: res.status, data: await res.json() };
  };
  const cleanup = async () => {
    await new Promise((r) => server.close(r));
    close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };
  return { db, tmpDir, req, cleanup };
}

test('v1.1.0 features: Auto-post recurring, Split Expense, Bulk actions, Credit Card wallets, Insights, and Custom Backup Dir', async () => {
  const { db, tmpDir, req, cleanup } = await startTempServer();
  try {
    // Seed base wallet
    const w1 = await req('POST', '/api/wallets', { name: 'UPI', initial_balance: 10000, icon: 'smartphone' });
    assert.equal(w1.status, 201);

    // 1. Credit Card Wallet fields
    const ccRes = await req('POST', '/api/wallets', {
      name: 'HDFC Credit Card',
      initial_balance: 0,
      icon: 'credit-card',
      credit_limit: 50000,
      billing_day: 15,
      due_day: 5
    });
    assert.equal(ccRes.status, 201);
    assert.equal(ccRes.data.credit_limit, 50000);
    assert.equal(ccRes.data.billing_day, 15);
    assert.equal(ccRes.data.due_day, 5);

    // 2. Auto-post recurring & upcoming reminders
    const today = new Date().toISOString().slice(0, 10);
    const recRes = await req('POST', '/api/recurring', {
      name: 'Wi-Fi Bill',
      type: 'Expense',
      category: 'Bills',
      amount: 999,
      wallet: 'UPI',
      frequency: 'monthly',
      next_run_date: today,
      auto_post: true
    });
    assert.equal(recRes.status, 201);
    assert.equal(recRes.data.auto_post, 1);

    const upcomingBefore = await req('GET', '/api/recurring/upcoming?days=3');
    assert.equal(upcomingBefore.status, 200);
    assert.equal(upcomingBefore.data.length, 1);
    assert.equal(upcomingBefore.data[0].name, 'Wi-Fi Bill');

    const postRes = await req('POST', '/api/recurring/process-due');
    assert.equal(postRes.status, 200);
    assert.equal(postRes.data.postedCount, 1);

    // Running again on the same day must be idempotent (0 new posts)
    const postRes2 = await req('POST', '/api/recurring/process-due');
    assert.equal(postRes2.data.postedCount, 0);

    // 3. Split Expense -> creates Expense (my_share) + Lent Debt atomically
    const splitRes = await req('POST', '/api/transactions/split', {
      date: new Date().toISOString(),
      category: 'Food',
      wallet: 'UPI',
      total_amount: 1200,
      memo: 'Team Dinner',
      split: { person: 'Rahul', my_share: 400 }
    });
    assert.equal(splitRes.status, 201);
    assert.equal(splitRes.data.transaction.amount, 400);
    assert.equal(splitRes.data.debt.person, 'Rahul');
    assert.equal(splitRes.data.debt.type, 'Lent');
    assert.equal(splitRes.data.debt.amount, 800);

    // 4. Bulk Ledger Actions (tag, category, delete)
    const t1 = await req('POST', '/api/transactions', { type: 'Expense', category: 'Food', amount: 150, wallet: 'UPI', memo: 'Coffee' });
    const t2 = await req('POST', '/api/transactions', { type: 'Expense', category: 'Food', amount: 250, wallet: 'UPI', memo: 'Lunch' });

    const bulkTag = await req('POST', '/api/transactions/bulk', {
      action: 'tag',
      ids: [t1.data.id, t2.data.id],
      tag: 'GoaTrip'
    });
    assert.equal(bulkTag.status, 200);
    assert.equal(bulkTag.data.affected, 2);

    const tagFiltered = await req('GET', '/api/transactions?tag=GoaTrip');
    assert.equal(tagFiltered.data.total, 2);

    const bulkCat = await req('POST', '/api/transactions/bulk', {
      action: 'category',
      ids: [t1.data.id],
      category: 'Personal'
    });
    assert.equal(bulkCat.data.affected, 1);

    const bulkDel = await req('POST', '/api/transactions/bulk', {
      action: 'delete',
      ids: [t2.data.id]
    });
    assert.equal(bulkDel.data.affected, 1);

    // 5. Smarter Insights & Tag-filtered Summary
    const sumRes = await req('GET', '/api/summary');
    assert.equal(sumRes.status, 200);
    assert.ok(sumRes.data.insights);
    assert.equal(typeof sumRes.data.insights.dailyBurnRate, 'number');
    assert.equal(typeof sumRes.data.insights.projectedMonthExpense, 'number');
    assert.ok(Array.isArray(sumRes.data.insights.netWorthTrend));
    assert.ok(Array.isArray(sumRes.data.upcomingBills));

    const tagSum = await req('GET', '/api/summary?tag=GoaTrip');
    assert.equal(tagSum.data.totalExpense, 150);

    // 6. Custom Auto-Backup Folder via user_settings
    const customDir = path.join(tmpDir, 'SyncthingBackups');
    const setRes = await req('PUT', '/api/settings', { auto_backup_dir: customDir });
    assert.equal(setRes.status, 200);
    assert.equal(setRes.data.auto_backup_dir, customDir);

    const bkp = createEncryptedBackup(db, { passphrase: 'secret-pass' });
    assert.equal(path.dirname(bkp.file_path), customDir);
    assert.equal(fs.existsSync(bkp.file_path), true);
  } finally {
    await cleanup();
  }
});
