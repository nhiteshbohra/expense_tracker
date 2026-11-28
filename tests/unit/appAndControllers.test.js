'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const { createApp } = require('../../src/app');

const CSV_PATH = path.resolve(__dirname, '../fixtures/seed.csv');

async function request(baseUrl, method, urlPath, { body, headers = {} } = {}) {
  const opts = { method, headers: { ...headers } };
  if (body !== undefined) {
    if (typeof body === 'string') {
      opts.body = body;
    } else {
      opts.body = JSON.stringify(body);
      opts.headers['Content-Type'] = 'application/json';
    }
  }
  const res = await fetch(`${baseUrl}${urlPath}`, opts);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (_) {}
  return { status: res.status, headers: res.headers, text, json };
}

describe('HTTP API via createApp() on ephemeral port 0', () => {
  let tmpDir;
  let closeApp;
  let server;
  let baseUrl;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-api-'));
    const dbPath = path.join(tmpDir, 'test.db');
    const created = createApp({ dbPath, csvPath: CSV_PATH, seed: true });
    closeApp = created.close;

    await new Promise((resolve) => {
      server = created.app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (closeApp) closeApp();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('health, unknown API 404, malformed JSON 400, and static security check', async () => {
    const health = await request(baseUrl, 'GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
    assert.equal(typeof health.json.uptime, 'number');
    assert.equal(health.json.transactions, 417);

    const missingApi = await request(baseUrl, 'GET', '/api/does-not-exist');
    assert.equal(missingApi.status, 404);
    assert.equal(missingApi.json.code, 'NOT_FOUND');

    const badJson = await request(baseUrl, 'POST', '/api/transactions', {
      body: '{"broken":',
      headers: { 'Content-Type': 'application/json' }
    });
    assert.equal(badJson.status, 400);
    assert.equal(badJson.json.code, 'INVALID_JSON');

    // Never expose root backend/db files via static middleware
    const dbLeak = await request(baseUrl, 'GET', '/expenses.db');
    assert.equal(dbLeak.status, 404);
    const serverLeak = await request(baseUrl, 'GET', '/server.js');
    assert.equal(serverLeak.status, 404);
  });

  it('transactions CRUD, filtering, pagination, and validation errors', async () => {
    const list = await request(baseUrl, 'GET', '/api/transactions?limit=10&page=2');
    assert.equal(list.status, 200);
    assert.equal(list.json.transactions.length, 10);
    assert.equal(list.json.total, 417);
    assert.equal(list.json.limit, 10);
    assert.equal(list.json.offset, 10);

    const badCreate = await request(baseUrl, 'POST', '/api/transactions', {
      body: { type: 'Transfer', amount: 100, wallet: 'UPI', transfer_wallet: 'UPI' }
    });
    assert.equal(badCreate.status, 400);
    assert.equal(badCreate.json.code, 'INVALID_TRANSFER');

    const created = await request(baseUrl, 'POST', '/api/transactions', {
      body: {
        type: 'Transfer',
        amount: 250,
        wallet: 'UPI',
        transfer_wallet: 'Cash',
        memo: 'ATM'
      }
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.type, 'Transfer');
    assert.equal(created.json.transfer_wallet, 'Cash');

    const updated = await request(baseUrl, 'PUT', `/api/transactions/${created.json.id}`, {
      body: { type: 'Expense', category: 'Food', amount: 120 }
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.json.type, 'Expense');
    assert.equal(updated.json.transfer_wallet, null);

    const removed = await request(baseUrl, 'DELETE', `/api/transactions/${created.json.id}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.json, { ok: true, id: created.json.id });

    const missing = await request(baseUrl, 'DELETE', `/api/transactions/${created.json.id}`);
    assert.equal(missing.status, 404);
  });

  it('wallets, categories, budgets, recurring, debts, goals, templates, summary, and CSV endpoints', async () => {
    // Wallets
    const wallets = await request(baseUrl, 'GET', '/api/wallets');
    assert.equal(wallets.status, 200);
    assert.ok(Array.isArray(wallets.json));
    assert.equal(wallets.json.length, 4);

    const dupWallet = await request(baseUrl, 'POST', '/api/wallets', { body: { name: 'UPI' } });
    assert.equal(dupWallet.status, 409);

    const newWallet = await request(baseUrl, 'POST', '/api/wallets', {
      body: { name: 'Paytm', initial_balance: 500 }
    });
    assert.equal(newWallet.status, 201);
    const delWallet = await request(baseUrl, 'DELETE', `/api/wallets/${newWallet.json.id}`);
    assert.equal(delWallet.status, 200);

    // Categories
    const expCats = await request(baseUrl, 'GET', '/api/categories?type=Expense');
    assert.equal(expCats.status, 200);
    assert.ok(expCats.json.every((c) => c.type === 'Expense'));
    const dupCat = await request(baseUrl, 'POST', '/api/categories', {
      body: { name: 'Food', type: 'Expense' }
    });
    assert.equal(dupCat.status, 409);
    const newCat = await request(baseUrl, 'POST', '/api/categories', {
      body: { name: 'Pets', type: 'Expense' }
    });
    assert.equal(newCat.status, 201);
    const delCat = await request(baseUrl, 'DELETE', `/api/categories/${newCat.json.id}`);
    assert.equal(delCat.status, 200);

    // Budgets
    const badBudget = await request(baseUrl, 'POST', '/api/budgets', {
      body: { category: 'Work', monthly_limit: 1000 }
    });
    assert.equal(badBudget.status, 400);
    const newBudget = await request(baseUrl, 'POST', '/api/budgets', {
      body: { category: 'Overall', monthly_limit: 50000 }
    });
    assert.equal(newBudget.status, 201);
    assert.equal(newBudget.json.category, 'Overall');
    const delBudget = await request(baseUrl, 'DELETE', `/api/budgets/${newBudget.json.id}`);
    assert.equal(delBudget.status, 200);

    // Recurring
    const newRec = await request(baseUrl, 'POST', '/api/recurring', {
      body: {
        name: 'Internet',
        type: 'Expense',
        category: 'Bills',
        amount: 799,
        wallet: 'UPI',
        frequency: 'monthly',
        next_run_date: '2026-01-31'
      }
    });
    assert.equal(newRec.status, 201);
    const execRec = await request(baseUrl, 'POST', `/api/recurring/${newRec.json.id}/execute`);
    assert.equal(execRec.status, 200);
    assert.equal(execRec.json.recurring.next_run_date, '2026-02-28');
    await request(baseUrl, 'DELETE', `/api/transactions/${execRec.json.transaction.id}`);
    const togRec = await request(baseUrl, 'PUT', `/api/recurring/${newRec.json.id}/toggle`, {
      body: {}
    });
    assert.equal(togRec.status, 200);
    assert.equal(togRec.json.active, 0);
    assert.equal((await request(baseUrl, 'DELETE', `/api/recurring/${newRec.json.id}`)).status, 200);

    // Debts
    const newDebt = await request(baseUrl, 'POST', '/api/debts', {
      body: { person: 'Sam', type: 'Borrowed', amount: 500 }
    });
    assert.equal(newDebt.status, 201);
    const payDebt = await request(baseUrl, 'POST', `/api/debts/${newDebt.json.id}/pay`, {
      body: { amount: 600 }
    });
    assert.equal(payDebt.status, 200);
    assert.equal(payDebt.json.paid_amount, 500);
    assert.equal(payDebt.json.status, 'Settled');
    assert.equal((await request(baseUrl, 'DELETE', `/api/debts/${newDebt.json.id}`)).status, 200);

    // Goals
    const newGoal = await request(baseUrl, 'POST', '/api/goals', {
      body: { name: 'Bike', target_amount: 1000, saved_amount: 100 }
    });
    assert.equal(newGoal.status, 201);
    const funded = await request(baseUrl, 'POST', `/api/goals/${newGoal.json.id}/add-funds`, {
      body: { amount: 400 }
    });
    assert.equal(funded.status, 200);
    assert.equal(funded.json.percentage, 50);
    assert.equal((await request(baseUrl, 'DELETE', `/api/goals/${newGoal.json.id}`)).status, 200);

    // Templates
    const newTpl = await request(baseUrl, 'POST', '/api/templates', {
      body: { name: 'Coffee', type: 'Expense', category: 'Food', amount: 40, wallet: 'UPI' }
    });
    assert.equal(newTpl.status, 201);
    assert.equal((await request(baseUrl, 'DELETE', `/api/templates/${newTpl.json.id}`)).status, 200);

    // Summary
    const summary = await request(baseUrl, 'GET', '/api/summary');
    assert.equal(summary.status, 200);
    assert.equal(summary.json.totalIncome, 12670);
    assert.equal(summary.json.totalExpense, 361232);
    assert.equal(summary.json.netBalance, -348562);
    assert.ok(Array.isArray(summary.json.budgets));
    assert.ok(Array.isArray(summary.json.wallets));

    // CSV export & import (both text/csv and application/json)
    const exp = await request(baseUrl, 'GET', '/api/export/csv?category=Work');
    assert.equal(exp.status, 200);
    assert.match(exp.headers.get('content-type'), /text\/csv/);
    assert.ok(exp.text.includes('"furniture fitting"'));

    const impRaw = await request(baseUrl, 'POST', '/api/import/csv', {
      body: '"Date","Type","Category","Amount","Currency","Memo","Wallet"\n"01/11/2026, 12:00","Expense","Food","-10.00","INR","raw-test","UPI"',
      headers: { 'Content-Type': 'text/csv' }
    });
    assert.equal(impRaw.status, 200);
    assert.equal(impRaw.json.imported, 1);

    const impJson = await request(baseUrl, 'POST', '/api/import/csv', {
      body: {
        csv: '"Date","Type","Category","Amount","Currency","Memo","Wallet"\n"02/11/2026, 12:00","Income","Work","20.00","INR","json-test","UPI"'
      }
    });
    assert.equal(impJson.status, 200);
    assert.equal(impJson.json.imported, 1);
  });

  it('streams SSE event: update on mutation', async () => {
    const received = await new Promise((resolve, reject) => {
      const req = http.get(`${baseUrl}/api/events`, (res) => {
        let buffer = '';
        res.on('data', async (chunk) => {
          buffer += chunk.toString('utf-8');
          if (buffer.includes(': connected') && !req._triggered) {
            req._triggered = true;
            try {
              await request(baseUrl, 'POST', '/api/templates', {
                body: { name: 'SSE', type: 'Expense', category: 'Food', amount: 15, wallet: 'UPI' }
              });
            } catch (err) {
              req.destroy();
              reject(err);
            }
          }
          if (buffer.includes('event: update') && buffer.includes('template_created')) {
            req.destroy();
            resolve(buffer);
          }
        });
      });
      req.on('error', (err) => {
        if (!req.destroyed) reject(err);
      });
    });

    assert.match(received, /event: update/);
    assert.match(received, /"type":"template_created"/);
  });

  it('validates :id params, missing 404s, date filters on summary/transactions, and empty CSV', async () => {
    assert.equal((await request(baseUrl, 'PUT', '/api/transactions/abc', { body: { amount: 10 } })).status, 400);
    assert.equal((await request(baseUrl, 'DELETE', '/api/wallets/0')).status, 400);
    assert.equal((await request(baseUrl, 'DELETE', '/api/categories/notanid')).status, 400);
    assert.equal((await request(baseUrl, 'DELETE', '/api/budgets/999999')).status, 404);
    assert.equal((await request(baseUrl, 'POST', '/api/recurring/999999/execute')).status, 404);
    assert.equal((await request(baseUrl, 'PUT', '/api/recurring/999999/toggle', { body: {} })).status, 404);
    assert.equal((await request(baseUrl, 'DELETE', '/api/recurring/999999')).status, 404);
    assert.equal((await request(baseUrl, 'POST', '/api/debts/999999/pay', { body: { amount: 10 } })).status, 404);
    assert.equal((await request(baseUrl, 'DELETE', '/api/debts/999999')).status, 404);
    assert.equal((await request(baseUrl, 'POST', '/api/goals/999999/add-funds', { body: { amount: 10 } })).status, 404);
    assert.equal((await request(baseUrl, 'DELETE', '/api/goals/999999')).status, 404);
    assert.equal((await request(baseUrl, 'DELETE', '/api/templates/999999')).status, 404);

    assert.equal((await request(baseUrl, 'GET', '/api/categories?type=Transfer')).status, 400);
    assert.equal((await request(baseUrl, 'GET', '/api/transactions?from=bad-date')).status, 400);
    assert.equal((await request(baseUrl, 'GET', '/api/summary?to=bad-date')).status, 400);
    assert.equal((await request(baseUrl, 'POST', '/api/import/csv', { body: { csv: '   ' } })).status, 400);

    const janSummary = await request(baseUrl, 'GET', '/api/summary?from=2026-01-01&to=2026-01-31');
    assert.equal(janSummary.status, 200);
    assert.ok(janSummary.json.totalIncome >= 3000);
    assert.ok(janSummary.json.totalExpense > 0);
  });

  it('supports wallet adjustBalance, archived flag, and transaction notes/transfer fee', async () => {
    const w = await request(baseUrl, 'POST', '/api/wallets', { body: { name: 'AdjustTest', initial_balance: 100, icon: 'landmark' } });
    assert.equal(w.status, 201);
    const adj = await request(baseUrl, 'POST', `/api/wallets/${w.json.id}/adjust`, { body: { target_balance: 250 } });
    assert.equal(adj.status, 200);
    assert.equal(adj.json.wallet.current_balance, 250);

    const tr = await request(baseUrl, 'POST', '/api/transactions', {
      body: { type: 'Transfer', amount: 50, fee: 5, wallet: 'AdjustTest', transfer_wallet: 'Cash', memo: 'ATM', notes: 'Bank fee test' }
    });
    assert.equal(tr.status, 201);
    assert.equal(tr.json.fee, 5);
    assert.equal(tr.json.notes, 'Bank fee test');

    const walletsAfter = await request(baseUrl, 'GET', '/api/wallets');
    const updatedW = walletsAfter.json.find((x) => x.id === w.json.id);
    assert.equal(updatedW.current_balance, 195);

    const arch = await request(baseUrl, 'PUT', `/api/wallets/${w.json.id}`, { body: { archived: 1 } });
    assert.equal(arch.status, 200);
    assert.equal(arch.json.archived, 1);
  });
});
