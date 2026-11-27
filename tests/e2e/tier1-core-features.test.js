import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/testServer.js';

function parseCsvLines(csvText) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  const normalized = csvText.replace(/^\uFEFF/, '');
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (normalized[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

async function ensureWallet(server, name, opts = {}) {
  const listRes = await server.request('/api/wallets');
  assert.equal(listRes.status, 200);
  const existing = listRes.body.find((w) => w.name === name);
  if (existing) {
    if (opts.initial_balance !== undefined) {
      const upd = await server.request(`/api/wallets/${existing.id}`, {
        method: 'PUT',
        body: { initial_balance: opts.initial_balance }
      });
      assert.equal(upd.status, 200);
      return upd.body;
    }
    return existing;
  }
  const createRes = await server.request('/api/wallets', {
    method: 'POST',
    body: {
      name,
      color: opts.color ?? '#3b82f6',
      icon: opts.icon ?? 'wallet',
      initial_balance: opts.initial_balance ?? 0
    }
  });
  assert.equal(createRes.status, 201);
  return createRes.body;
}

async function ensureCategory(server, name, type) {
  const listRes = await server.request(`/api/categories?type=${encodeURIComponent(type)}`);
  assert.equal(listRes.status, 200);
  const existing = listRes.body.find((c) => c.name === name);
  if (existing) return existing;
  const createRes = await server.request('/api/categories', {
    method: 'POST',
    body: { name, type, color: '#3b82f6', icon: 'tag' }
  });
  assert.equal(createRes.status, 201);
  return createRes.body;
}

describe('Tier 1A — Core Features (F1–F6)', () => {
  describe('F1: Quick Transaction Logging', () => {
    it('T1-F1-01: creates an Expense transaction and returns persisted fields', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/transactions', {
        method: 'POST',
        body: {
          type: 'Expense',
          category: 'Food',
          amount: 245.5,
          wallet: 'UPI',
          memo: 'lunch',
          date: '2026-11-20T12:00:00.000Z'
        }
      });

      assert.equal(res.status, 201);
      assert.ok(res.body.id != null);
      assert.equal(res.body.type, 'Expense');
      assert.equal(res.body.category, 'Food');
      assert.equal(res.body.amount, 245.5);
      assert.equal(res.body.currency, 'INR');
      assert.equal(res.body.wallet, 'UPI');
      assert.equal(res.body.memo, 'lunch');
    });

    it('T1-F1-02: creates an Income transaction with sensible category and date defaults', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/transactions', {
        method: 'POST',
        body: {
          type: 'Income',
          amount: 5000,
          wallet: 'Bank Account'
        }
      });

      assert.equal(res.status, 201);
      assert.equal(res.body.type, 'Income');
      assert.equal(res.body.amount, 5000);
      assert.equal(res.body.currency, 'INR');
      assert.equal(res.body.wallet, 'Bank Account');
      assert.equal(typeof res.body.category, 'string');
      assert.ok(res.body.category.length > 0);
      assert.equal(typeof res.body.date, 'string');
      assert.ok(!Number.isNaN(Date.parse(res.body.date)));
    });

    it('T1-F1-03: updates an existing transaction via PUT /api/transactions/:id', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const created = await server.request('/api/transactions', {
        method: 'POST',
        body: {
          type: 'Expense',
          category: 'Food',
          amount: 100,
          wallet: 'UPI',
          memo: 'initial lunch'
        }
      });
      assert.equal(created.status, 201);

      const updated = await server.request(`/api/transactions/${created.body.id}`, {
        method: 'PUT',
        body: {
          amount: 175,
          memo: 'updated lunch',
          category: 'Personal',
          wallet: 'Cash'
        }
      });
      assert.equal(updated.status, 200);
      assert.equal(updated.body.amount, 175);
      assert.equal(updated.body.memo, 'updated lunch');
      assert.equal(updated.body.category, 'Personal');
      assert.equal(updated.body.wallet, 'Cash');

      const searchRes = await server.request('/api/transactions?search=updated%20lunch');
      assert.equal(searchRes.status, 200);
      const found = searchRes.body.transactions.find((tx) => tx.id === created.body.id);
      assert.ok(found);
      assert.equal(found.amount, 175);
      assert.equal(found.wallet, 'Cash');
    });

    it('T1-F1-04: deletes an existing transaction and decrements total count', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const uniqueMemo = 'delete-target-t1-f1-04';
      const created = await server.request('/api/transactions', {
        method: 'POST',
        body: {
          type: 'Expense',
          category: 'Food',
          amount: 88,
          wallet: 'Cash',
          memo: uniqueMemo
        }
      });
      assert.equal(created.status, 201);

      const beforeList = await server.request('/api/transactions?limit=1');
      assert.equal(beforeList.status, 200);

      const delRes = await server.request(`/api/transactions/${created.body.id}`, {
        method: 'DELETE'
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.body.ok, true);

      const afterSearch = await server.request(`/api/transactions?search=${encodeURIComponent(uniqueMemo)}`);
      assert.equal(afterSearch.status, 200);
      assert.equal(afterSearch.body.transactions.length, 0);

      const afterList = await server.request('/api/transactions?limit=1');
      assert.equal(afterList.status, 200);
      assert.equal(afterList.body.total, beforeList.body.total - 1);
    });

    it('T1-F1-05: retrieves categories filtered strictly by Expense and Income types', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const expRes = await server.request('/api/categories?type=Expense');
      assert.equal(expRes.status, 200);
      assert.ok(Array.isArray(expRes.body));
      const expNames = expRes.body.map((c) => c.name);
      assert.ok(expNames.includes('Food'));
      assert.ok(expNames.includes('Intership'));
      assert.ok(expNames.includes('Personal'));
      assert.ok(!expNames.includes('Work'));
      assert.ok(!expNames.includes('Return'));
      assert.ok(expRes.body.every((c) => c.type === 'Expense'));

      const incRes = await server.request('/api/categories?type=Income');
      assert.equal(incRes.status, 200);
      assert.ok(Array.isArray(incRes.body));
      const incNames = incRes.body.map((c) => c.name);
      assert.ok(incNames.includes('Work'));
      assert.ok(incNames.includes('Return'));
      assert.ok(!incNames.includes('Food'));
      assert.ok(!incNames.includes('Intership'));
      assert.ok(incRes.body.every((c) => c.type === 'Income'));
    });

    it('T1-F1-06: newly created Expense appears as the newest transaction in history', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const created = await server.request('/api/transactions', {
        method: 'POST',
        body: {
          type: 'Expense',
          category: 'Food',
          amount: 99.75,
          wallet: 'Cash',
          memo: 'tea-t1-f1-06',
          date: new Date().toISOString()
        }
      });
      assert.equal(created.status, 201);
      assert.equal(created.body.amount, 99.75);

      const listRes = await server.request('/api/transactions?limit=1');
      assert.equal(listRes.status, 200);
      assert.equal(listRes.body.transactions.length, 1);
      assert.equal(listRes.body.transactions[0].id, created.body.id);
      assert.equal(listRes.body.transactions[0].amount, 99.75);
    });
  });

  describe('F2: Wallets & Accounts', () => {
    it('T1-F2-01: computes seeded 417-row live wallet balances accurately', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/wallets');
      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body));

      const byName = Object.fromEntries(res.body.map((w) => [w.name, w]));
      assert.equal(byName['UPI'].current_balance, -234984);
      assert.equal(byName['UPI'].total_income, 12520);
      assert.equal(byName['UPI'].total_expense, 247504);

      assert.equal(byName['Cash'].current_balance, -113578);
      assert.equal(byName['Cash'].total_income, 150);
      assert.equal(byName['Cash'].total_expense, 113728);

      assert.equal(byName['Bank Account'].current_balance, 0);
      assert.equal(byName['Card'].current_balance, 0);
    });

    it('T1-F2-02: creates a custom wallet with an initial balance', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/wallets', {
        method: 'POST',
        body: {
          name: 'HDFC Savings',
          color: '#0ea5e9',
          icon: 'landmark',
          initial_balance: 25000
        }
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.name, 'HDFC Savings');

      const listRes = await server.request('/api/wallets');
      assert.equal(listRes.status, 200);
      const found = listRes.body.find((w) => w.name === 'HDFC Savings');
      assert.ok(found);
      assert.equal(found.current_balance, 25000);
    });

    it('T1-F2-03: updates wallet metadata and initial balance', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const created = await server.request('/api/wallets', {
        method: 'POST',
        body: { name: 'HDFC Temp', initial_balance: 10000 }
      });
      assert.equal(created.status, 201);

      const updated = await server.request(`/api/wallets/${created.body.id}`, {
        method: 'PUT',
        body: { name: 'HDFC Prime', initial_balance: 30000, color: '#22c55e' }
      });
      assert.equal(updated.status, 200);
      assert.equal(updated.body.name, 'HDFC Prime');
      assert.equal(updated.body.initial_balance, 30000);

      const listRes = await server.request('/api/wallets');
      const found = listRes.body.find((w) => w.id === created.body.id);
      assert.ok(found);
      assert.equal(found.name, 'HDFC Prime');
      assert.equal(found.current_balance, 30000);
    });

    it('T1-F2-04: deletes an unused custom wallet', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const created = await server.request('/api/wallets', {
        method: 'POST',
        body: { name: 'TempWallet', initial_balance: 0 }
      });
      assert.equal(created.status, 201);

      const delRes = await server.request(`/api/wallets/${created.body.id}`, {
        method: 'DELETE'
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.body.ok, true);

      const listRes = await server.request('/api/wallets');
      assert.ok(!listRes.body.some((w) => w.name === 'TempWallet'));
    });

    it('T1-F2-05: computes live wallet balance math across Income and Expense on clean DB', async (t) => {
      const server = await startTestServer({ seed: false });
      t.after(() => server.cleanup());

      await ensureWallet(server, 'UPI', { initial_balance: 1000 });
      await ensureCategory(server, 'Work', 'Income');
      await ensureCategory(server, 'Food', 'Expense');

      const inc = await server.request('/api/transactions', {
        method: 'POST',
        body: { type: 'Income', category: 'Work', amount: 500, wallet: 'UPI' }
      });
      assert.equal(inc.status, 201);

      const exp = await server.request('/api/transactions', {
        method: 'POST',
        body: { type: 'Expense', category: 'Food', amount: 125.5, wallet: 'UPI' }
      });
      assert.equal(exp.status, 201);

      const listRes = await server.request('/api/wallets');
      const upi = listRes.body.find((w) => w.name === 'UPI');
      assert.ok(upi);
      assert.equal(upi.current_balance, 1374.5);
      assert.equal(upi.total_income, 500);
      assert.equal(upi.total_expense, 125.5);
    });
  });

  describe('F3: Wallet-to-Wallet Transfers', () => {
    it('T1-F3-01: creates a single wallet-to-wallet transfer record', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/transactions', {
        method: 'POST',
        body: {
          type: 'Transfer',
          amount: 1500,
          wallet: 'Bank Account',
          transfer_wallet: 'UPI',
          memo: 'topup'
        }
      });

      assert.equal(res.status, 201);
      assert.equal(res.body.type, 'Transfer');
      assert.equal(res.body.category, 'Transfer');
      assert.equal(res.body.wallet, 'Bank Account');
      assert.equal(res.body.transfer_wallet, 'UPI');
      assert.equal(res.body.amount, 1500);
    });

    it('T1-F3-02: transfer decreases source wallet balance and increases destination wallet balance', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const beforeWallets = Object.fromEntries((await server.request('/api/wallets')).body.map((w) => [w.name, w]));

      const xfer = await server.request('/api/transactions', {
        method: 'POST',
        body: {
          type: 'Transfer',
          amount: 1000,
          wallet: 'UPI',
          transfer_wallet: 'Cash',
          memo: 'atm withdrawal'
        }
      });
      assert.equal(xfer.status, 201);

      const afterWallets = Object.fromEntries((await server.request('/api/wallets')).body.map((w) => [w.name, w]));
      assert.equal(afterWallets['UPI'].current_balance, beforeWallets['UPI'].current_balance - 1000);
      assert.equal(afterWallets['Cash'].current_balance, beforeWallets['Cash'].current_balance + 1000);
    });

    it('T1-F3-03: transfer does not alter summary totalIncome, totalExpense, or netBalance', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const beforeSummary = (await server.request('/api/summary')).body;

      const xfer = await server.request('/api/transactions', {
        method: 'POST',
        body: {
          type: 'Transfer',
          amount: 2000,
          wallet: 'Bank Account',
          transfer_wallet: 'Card'
        }
      });
      assert.equal(xfer.status, 201);

      const afterSummary = (await server.request('/api/summary')).body;
      assert.equal(afterSummary.totalIncome, beforeSummary.totalIncome);
      assert.equal(afterSummary.totalExpense, beforeSummary.totalExpense);
      assert.equal(afterSummary.netBalance, beforeSummary.netBalance);
    });

    it('T1-F3-04: edits transfer amount and destination wallet cleanly', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const initial = Object.fromEntries((await server.request('/api/wallets')).body.map((w) => [w.name, w]));

      const xfer = await server.request('/api/transactions', {
        method: 'POST',
        body: {
          type: 'Transfer',
          amount: 500,
          wallet: 'Bank Account',
          transfer_wallet: 'Cash'
        }
      });
      assert.equal(xfer.status, 201);

      const edited = await server.request(`/api/transactions/${xfer.body.id}`, {
        method: 'PUT',
        body: {
          amount: 800,
          transfer_wallet: 'UPI'
        }
      });
      assert.equal(edited.status, 200);

      const after = Object.fromEntries((await server.request('/api/wallets')).body.map((w) => [w.name, w]));
      assert.equal(after['Cash'].current_balance, initial['Cash'].current_balance);
      assert.equal(after['UPI'].current_balance, initial['UPI'].current_balance + 800);
      assert.equal(after['Bank Account'].current_balance, initial['Bank Account'].current_balance - 800);
    });

    it('T1-F3-05: deleting a transfer reverses both wallet balances', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const before = Object.fromEntries((await server.request('/api/wallets')).body.map((w) => [w.name, w]));

      const xfer = await server.request('/api/transactions', {
        method: 'POST',
        body: {
          type: 'Transfer',
          amount: 400,
          wallet: 'UPI',
          transfer_wallet: 'Card'
        }
      });
      assert.equal(xfer.status, 201);

      const delRes = await server.request(`/api/transactions/${xfer.body.id}`, {
        method: 'DELETE'
      });
      assert.equal(delRes.status, 200);

      const after = Object.fromEntries((await server.request('/api/wallets')).body.map((w) => [w.name, w]));
      assert.equal(after['UPI'].current_balance, before['UPI'].current_balance);
      assert.equal(after['Card'].current_balance, before['Card'].current_balance);
    });
  });

  describe('F4: Analytics & Charts', () => {
    it('T1-F4-01: returns exact seeded 417-row summary totals', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/summary');
      assert.equal(res.status, 200);
      assert.equal(res.body.totalIncome, 12670);
      assert.equal(res.body.totalExpense, 361232);
      assert.equal(res.body.netBalance, -348562);
    });

    it('T1-F4-02: returns exact seeded byCategory breakdown', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/summary');
      assert.equal(res.status, 200);
      const byCat = Object.fromEntries(res.body.byCategory.map((c) => [c.category, c]));

      assert.equal(byCat['Intership'].count, 260);
      assert.equal(byCat['Intership'].total, 154760);

      assert.equal(byCat['Personal'].count, 65);
      assert.equal(byCat['Personal'].total, 140693);

      assert.equal(byCat['College'].count, 53);
      assert.equal(byCat['College'].total, 62048);

      assert.equal(byCat['Food'].count, 31);
      assert.equal(byCat['Food'].total, 3681);

      assert.equal(byCat['Transportation'].count, 1);
      assert.equal(byCat['Transportation'].total, 50);
    });

    it('T1-F4-03: returns chronological ascending monthlyTrend series for seeded data', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/summary');
      assert.equal(res.status, 200);
      const trend = res.body.monthlyTrend;
      assert.ok(Array.isArray(trend) && trend.length > 0);

      for (let i = 1; i < trend.length; i++) {
        assert.ok(
          trend[i - 1].month < trend[i].month,
          `Expected strictly ascending months, got ${trend[i - 1].month} before ${trend[i].month}`
        );
      }

      const byMonth = Object.fromEntries(trend.map((m) => [m.month, m]));
      assert.ok(byMonth['2026-11'], `Expected 2026-11 in monthlyTrend, got [${Object.keys(byMonth).join(', ')}]`);
      assert.ok(byMonth['2026-08'], `Expected 2026-08 in monthlyTrend, got [${Object.keys(byMonth).join(', ')}]`);
      assert.ok(byMonth['2026-06'], `Expected 2026-06 in monthlyTrend, got [${Object.keys(byMonth).join(', ')}]`);
      assert.equal(byMonth['2026-11'].income, 0);
      assert.equal(byMonth['2026-11'].expense, 64756);
      assert.equal(byMonth['2026-08'].expense, 77078);
    });

    it('T1-F4-04: summary includes wallets, budgets, and pending debt aggregates', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const debtRes = await server.request('/api/debts', {
        method: 'POST',
        body: { person: 'Kiran', type: 'Lent', amount: 500 }
      });
      assert.equal(debtRes.status, 201);

      const res = await server.request('/api/summary');
      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body.wallets) && res.body.wallets.length >= 4);
      assert.ok(Array.isArray(res.body.budgets) && res.body.budgets.length >= 4);
      assert.equal(res.body.debts.lentPending, 500);
      assert.equal(res.body.debts.borrowedPending, 0);
    });

    it('T1-F4-05: supports date-filtered summary via ?from= and ?to=', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/summary?from=2026-01-01&to=2026-01-31');
      assert.equal(res.status, 200);
      assert.equal(res.body.totalIncome, 3000);
      assert.equal(res.body.totalExpense, 3654);
      assert.equal(res.body.netBalance, -654);
    });

    it('T1-F4-06: /api/health reports ok, numeric uptime, and 417 transactions', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/health');
      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);
      assert.equal(typeof res.body.uptime, 'number');
      assert.equal(res.body.transactions, 417);
    });
  });

  describe('F5: History & Search', () => {
    it('T1-F5-01: supports live memo search including UTF-8 emoji queries', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const claudeRes = await server.request('/api/transactions?search=Claude');
      assert.equal(claudeRes.status, 200);
      assert.equal(claudeRes.body.total, 2);
      const claudeAmounts = claudeRes.body.transactions.map((tx) => tx.amount).sort((a, b) => a - b);
      assert.deepEqual(claudeAmounts, [2399, 2400]);

      const bananaRes = await server.request(`/api/transactions?search=${encodeURIComponent('banana 🍌')}`);
      assert.equal(bananaRes.status, 200);
      assert.equal(bananaRes.body.total, 2);
    });

    it('T1-F5-02: filters transactions by type (Income vs Expense)', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const incRes = await server.request('/api/transactions?type=Income');
      assert.equal(incRes.status, 200);
      assert.equal(incRes.body.total, 7);

      const expRes = await server.request('/api/transactions?type=Expense');
      assert.equal(expRes.status, 200);
      assert.equal(expRes.body.total, 410);
    });

    it('T1-F5-03: filters transactions by wallet (UPI vs Cash)', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const upiRes = await server.request('/api/transactions?wallet=UPI');
      assert.equal(upiRes.status, 200);
      assert.equal(upiRes.body.total, 230);

      const cashRes = await server.request('/api/transactions?wallet=Cash');
      assert.equal(cashRes.status, 200);
      assert.equal(cashRes.body.total, 187);
    });

    it('T1-F5-04: filters transactions by category', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const intRes = await server.request('/api/transactions?category=Intership');
      assert.equal(intRes.status, 200);
      assert.equal(intRes.body.total, 260);

      const retRes = await server.request('/api/transactions?category=Return');
      assert.equal(retRes.status, 200);
      assert.equal(retRes.body.total, 6);
    });

    it('T1-F5-05: filters transactions by from and to date range', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/transactions?from=2026-11-01&to=2026-11-30');
      assert.equal(res.status, 200);
      assert.equal(res.body.total, 8);
      const summaryPairs = res.body.transactions.map((tx) => ({ memo: tx.memo, amount: tx.amount }));
      assert.ok(summaryPairs.some((p) => p.memo === 'movie' && p.amount === 670));
      assert.ok(summaryPairs.some((p) => p.memo === 'soda and momo' && p.amount === 70));
    });

    it('T1-F5-06: paginates deterministically with non-increasing dates across pages', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const p1 = await server.request('/api/transactions?limit=10&page=1');
      assert.equal(p1.status, 200);
      assert.equal(p1.body.transactions.length, 10);
      assert.equal(p1.body.total, 417);
      assert.equal(p1.body.offset, 0);

      const p2 = await server.request('/api/transactions?limit=10&page=2');
      assert.equal(p2.status, 200);
      assert.equal(p2.body.transactions.length, 10);
      assert.equal(p2.body.total, 417);
      assert.equal(p2.body.offset, 10);

      const p1Ids = new Set(p1.body.transactions.map((tx) => tx.id));
      for (const tx of p2.body.transactions) {
        assert.ok(!p1Ids.has(tx.id), `Expected disjoint pages, duplicate id ${tx.id}`);
      }

      const combined = [...p1.body.transactions, ...p2.body.transactions];
      for (let i = 1; i < combined.length; i++) {
        assert.ok(
          combined[i - 1].date >= combined[i].date,
          `Expected non-increasing dates, got ${combined[i - 1].date} < ${combined[i].date}`
        );
      }
    });
  });

  describe('F6: CSV Import & Export', () => {
    it('T1-F6-01: startup CSV seed is idempotent across server restarts on the same dbPath', async (t) => {
      const server1 = await startTestServer({ seed: true, keepTmpDir: true });
      let server2 = null;
      t.after(async () => {
        if (server2) {
          await server2.cleanup();
        } else {
          await startTestServer({ seed: false, dbPath: server1.dbPath, keepTmpDir: false })
            .then((s) => s.cleanup())
            .catch(() => {});
        }
      });

      const h1 = await server1.request('/api/health');
      assert.equal(h1.status, 200);
      assert.equal(h1.body.transactions, 417);

      server2 = await server1.restart({ seed: true, keepTmpDir: false });
      const h2 = await server2.request('/api/health');
      assert.equal(h2.status, 200);
      assert.equal(h2.body.transactions, 417);

      const listRes = await server2.request('/api/transactions?limit=1');
      assert.equal(listRes.body.total, 417);
    });

    it('T1-F6-02: exports all 417 rows in RFC-4180 Money Manager CSV format without BOM', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.rawRequest('/api/export/csv');
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') || '', /text\/csv/i);
      assert.match(
        res.headers.get('content-disposition') || '',
        /attachment;\s*filename="CSV_[^"]+\.csv"/i
      );

      assert.ok(!res.text.startsWith('\uFEFF'), 'Exported CSV must not have UTF-8 BOM');
      const lines = res.text.trimEnd().split('\n');
      assert.equal(lines.length, 418);
      assert.equal(lines[0], '"Date","Type","Category","Amount","Currency","Memo","Wallet"');

      const parsed = parseCsvLines(res.text);
      assert.equal(parsed.length, 418);
      const expenseRow = parsed.slice(1).find((r) => r[1] === 'Expense');
      const incomeRow = parsed.slice(1).find((r) => r[1] === 'Income');
      assert.ok(expenseRow && /^-\d+\.\d{2}$/.test(expenseRow[3]));
      assert.ok(incomeRow && /^\d+\.\d{2}$/.test(incomeRow[3]));
    });

    it('T1-F6-03: exports filtered CSV matching ?type=Income&wallet=Cash', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.rawRequest('/api/export/csv?type=Income&wallet=Cash');
      assert.equal(res.status, 200);

      const parsed = parseCsvLines(res.text);
      assert.equal(parsed.length, 3);
      const memos = parsed.slice(1).map((r) => r[5]);
      const amounts = parsed.slice(1).map((r) => r[3]).sort();
      assert.deepEqual(amounts, ['100.00', '50.00']);
      assert.ok(memos.some((m) => m.includes('canteen payment')));
      assert.ok(memos.some((m) => m.includes('dimple')));
    });

    it('T1-F6-04: imports CSV via JSON { csv } payload on clean database', async (t) => {
      const server = await startTestServer({ seed: false });
      t.after(() => server.cleanup());

      const csv = [
        '"Date","Type","Category","Amount","Currency","Memo","Wallet"',
        '"10/11/2026, 12:30","Expense","Food","-120.50","INR","noodles","UPI"',
        '"11/11/2026, 09:00","Income","Work","500.00","INR","freelance","Bank Account"'
      ].join('\n');

      const importRes = await server.request('/api/import/csv', {
        method: 'POST',
        body: { csv }
      });
      assert.ok([200, 201].includes(importRes.status), `Expected 200/201, got ${importRes.status}`);
      assert.equal(importRes.body.imported, 2);
      assert.equal(importRes.body.skipped, 0);
      assert.deepEqual(importRes.body.errors, []);

      const summary = await server.request('/api/summary');
      assert.equal(summary.status, 200);
      assert.equal(summary.body.totalIncome, 500);
      assert.equal(summary.body.totalExpense, 120.5);
    });

    it('T1-F6-05: imports Transfer row via raw text/csv and exports "Cash -> UPI"', async (t) => {
      const server = await startTestServer({ seed: false });
      t.after(() => server.cleanup());

      const csv = [
        '"Date","Type","Category","Amount","Currency","Memo","Wallet"',
        '"10/11/2026, 09:00","Transfer","Transfer","750.00","INR","topup","Cash -> UPI"'
      ].join('\n');

      const importRes = await server.rawRequest('/api/import/csv', {
        method: 'POST',
        headers: { 'Content-Type': 'text/csv' },
        body: csv
      });
      assert.ok([200, 201].includes(importRes.status), `Expected 200/201, got ${importRes.status}`);
      const importJson = JSON.parse(importRes.text);
      assert.equal(importJson.imported, 1);

      const walletsRes = await server.request('/api/wallets');
      const byName = Object.fromEntries(walletsRes.body.map((w) => [w.name, w]));
      assert.equal(byName['Cash'].current_balance, -750);
      assert.equal(byName['UPI'].current_balance, 750);

      const exportRes = await server.rawRequest('/api/export/csv');
      assert.equal(exportRes.status, 200);
      const rows = parseCsvLines(exportRes.text);
      assert.equal(rows.length, 2);
      assert.equal(rows[1][1], 'Transfer');
      assert.equal(rows[1][6], 'Cash -> UPI');
    });

    it('T1-F6-06: export -> re-import round-trip preserves all 417 rows and summary totals', async (t) => {
      const server1 = await startTestServer({ seed: true });
      const server2 = await startTestServer({ seed: false });
      t.after(async () => {
        await server1.cleanup();
        await server2.cleanup();
      });

      const exported = await server1.rawRequest('/api/export/csv');
      assert.equal(exported.status, 200);

      const imported = await server2.request('/api/import/csv', {
        method: 'POST',
        body: { csv: exported.text }
      });
      assert.ok([200, 201].includes(imported.status));
      assert.equal(imported.body.imported, 417);
      assert.equal(imported.body.skipped, 0);

      const summary2 = await server2.request('/api/summary');
      assert.equal(summary2.status, 200);
      assert.equal(summary2.body.totalIncome, 12670);
      assert.equal(summary2.body.totalExpense, 361232);
      assert.equal(summary2.body.netBalance, -348562);
    });
  });
});
