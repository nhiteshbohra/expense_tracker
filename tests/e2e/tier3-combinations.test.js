import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/testServer.js';
import { loadCalculatorDriver } from './helpers/calcDriver.js';

function currentMonthIsoDate(dayOffset = 0) {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 15 + dayOffset, 12, 0, 0));
  return d.toISOString();
}

function currentMonthYmd(day = 15) {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addOneMonthYmd(ymd) {
  const [yStr, mStr, dStr] = ymd.split('-');
  const y = Number(yStr);
  const m = Number(mStr); // 1-12
  const d = Number(dStr);
  const nextMonthIndex = m; // 0-based next month
  const targetYear = y + Math.floor(nextMonthIndex / 12);
  const targetMonth = (nextMonthIndex % 12) + 1;
  const maxDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const clampedDay = Math.min(d, maxDay);
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

async function ensureWallet(server, name, opts = {}) {
  const {
    color = '#8b5cf6',
    icon = 'wallet',
    initial_balance = 0,
    exclude_from_total = 0
  } = opts;

  const listRes = await server.request('/api/wallets');
  assert.equal(listRes.status, 200);
  const existing = listRes.body.find((w) => w.name === name);
  if (existing) {
    const putRes = await server.request(`/api/wallets/${existing.id}`, {
      method: 'PUT',
      body: { color, icon, initial_balance, exclude_from_total }
    });
    assert.equal(putRes.status, 200);
    return putRes.body;
  }

  const postRes = await server.request('/api/wallets', {
    method: 'POST',
    body: { name, color, icon, initial_balance, exclude_from_total }
  });
  assert.equal(postRes.status, 201);
  return postRes.body;
}

async function ensureCategory(server, name, type, opts = {}) {
  const { color = '#8b5cf6', icon = 'tag' } = opts;
  const listRes = await server.request('/api/categories');
  assert.equal(listRes.status, 200);
  const existing = listRes.body.find((c) => c.name === name);
  if (existing) return existing;

  const postRes = await server.request('/api/categories', {
    method: 'POST',
    body: { name, type, color, icon }
  });
  assert.equal(postRes.status, 201);
  return postRes.body;
}

function findWallet(wallets, name) {
  const w = wallets.find((item) => item.name === name);
  assert.ok(w, `Expected wallet "${name}" to exist`);
  return w;
}

function findBudget(budgets, category) {
  const b = budgets.find((item) => item.category === category);
  assert.ok(b, `Expected budget "${category}" to exist`);
  return b;
}

function parseCsvRows(csvText) {
  const text = csvText.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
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
      if (text[i + 1] === '\n') i += 1;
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

  const [header, ...dataRows] = rows;
  return { header, rows: dataRows };
}

test('T3-01: Transaction CRUD updates live wallet balance and summary totals consistently', async () => {
  const server = await startTestServer({ seed: false });
  try {
    await ensureWallet(server, 'UPI', { initial_balance: 1000 });
    await ensureCategory(server, 'Food', 'Expense');
    await ensureCategory(server, 'Work', 'Income');

    const expRes = await server.request('/api/transactions', {
      method: 'POST',
      body: { type: 'Expense', category: 'Food', amount: 250, wallet: 'UPI', memo: 'dinner' }
    });
    assert.equal(expRes.status, 201);

    let wallets = (await server.request('/api/wallets')).body;
    let summary = (await server.request('/api/summary')).body;
    assert.equal(findWallet(wallets, 'UPI').current_balance, 750);
    assert.equal(summary.totalExpense, 250);
    assert.equal(summary.netBalance, 750);

    const incRes = await server.request('/api/transactions', {
      method: 'POST',
      body: { type: 'Income', category: 'Work', amount: 600, wallet: 'UPI', memo: 'bonus' }
    });
    assert.equal(incRes.status, 201);

    wallets = (await server.request('/api/wallets')).body;
    summary = (await server.request('/api/summary')).body;
    assert.equal(findWallet(wallets, 'UPI').current_balance, 1350);
    assert.equal(summary.totalIncome, 600);
    assert.equal(summary.totalExpense, 250);
    assert.equal(summary.netBalance, 1350);

    const putRes = await server.request(`/api/transactions/${expRes.body.id}`, {
      method: 'PUT',
      body: { amount: 150 }
    });
    assert.equal(putRes.status, 200);

    wallets = (await server.request('/api/wallets')).body;
    summary = (await server.request('/api/summary')).body;
    assert.equal(findWallet(wallets, 'UPI').current_balance, 1450);
    assert.equal(summary.totalExpense, 150);
    assert.equal(summary.netBalance, 1450);

    const delRes = await server.request(`/api/transactions/${incRes.body.id}`, {
      method: 'DELETE'
    });
    assert.equal(delRes.status, 200);

    wallets = (await server.request('/api/wallets')).body;
    summary = (await server.request('/api/summary')).body;
    assert.equal(findWallet(wallets, 'UPI').current_balance, 850);
    assert.equal(summary.totalIncome, 0);
    assert.equal(summary.totalExpense, 150);
    assert.equal(summary.netBalance, 850);
  } finally {
    await server.cleanup();
  }
});

test('T3-02: Wallet-to-wallet transfer moves funds without altering income, expense, netBalance, or byCategory', async () => {
  const server = await startTestServer({ seed: false });
  try {
    await ensureWallet(server, 'UPI', { initial_balance: 2000 });
    await ensureWallet(server, 'Cash', { initial_balance: 500 });

    const transferRes = await server.request('/api/transactions', {
      method: 'POST',
      body: {
        type: 'Transfer',
        amount: 700,
        wallet: 'UPI',
        transfer_wallet: 'Cash',
        memo: 'ATM withdrawal'
      }
    });
    assert.equal(transferRes.status, 201);

    const wallets = (await server.request('/api/wallets')).body;
    assert.equal(findWallet(wallets, 'UPI').current_balance, 1300);
    assert.equal(findWallet(wallets, 'Cash').current_balance, 1200);

    const summary = (await server.request('/api/summary')).body;
    assert.equal(summary.totalIncome, 0);
    assert.equal(summary.totalExpense, 0);
    assert.equal(summary.netBalance, 2500);
    assert.deepEqual(summary.byCategory, []);
  } finally {
    await server.cleanup();
  }
});

test('T3-03: Excluded wallet transactions update wallet balance while staying isolated from summary netBalance', async () => {
  const server = await startTestServer({ seed: false });
  try {
    await ensureWallet(server, 'Cash', { initial_balance: 1000, exclude_from_total: 0 });
    await ensureWallet(server, 'SavingsVault', { initial_balance: 5000, exclude_from_total: 1 });
    await ensureCategory(server, 'Personal', 'Expense');

    const expRes = await server.request('/api/transactions', {
      method: 'POST',
      body: {
        type: 'Expense',
        category: 'Personal',
        amount: 300,
        wallet: 'SavingsVault',
        memo: 'vault fee'
      }
    });
    assert.equal(expRes.status, 201);

    const wallets = (await server.request('/api/wallets')).body;
    assert.equal(findWallet(wallets, 'SavingsVault').current_balance, 4700);
    assert.equal(findWallet(wallets, 'Cash').current_balance, 1000);

    const summary = (await server.request('/api/summary')).body;
    assert.equal(summary.netBalance, 1000);
  } finally {
    await server.cleanup();
  }
});

test('T3-04: Transaction creation and deletion dynamically update both category and Overall monthly budgets', async () => {
  const server = await startTestServer({ seed: false });
  try {
    await ensureWallet(server, 'UPI', { initial_balance: 5000 });
    await ensureCategory(server, 'Food', 'Expense');
    await ensureCategory(server, 'Bills', 'Expense');

    const bFoodRes = await server.request('/api/budgets', {
      method: 'POST',
      body: { category: 'Food', monthly_limit: 2000 }
    });
    assert.equal(bFoodRes.status, 201);

    const bOverallRes = await server.request('/api/budgets', {
      method: 'POST',
      body: { category: 'Overall', monthly_limit: 5000 }
    });
    assert.equal(bOverallRes.status, 201);

    const baselineBudgets = (await server.request('/api/budgets')).body;
    const baseFoodSpent = findBudget(baselineBudgets, 'Food').spent;
    const baseOverallSpent = findBudget(baselineBudgets, 'Overall').spent;

    const foodTxn = await server.request('/api/transactions', {
      method: 'POST',
      body: {
        type: 'Expense',
        category: 'Food',
        amount: 600,
        wallet: 'UPI',
        memo: 'groceries',
        date: currentMonthIsoDate(0)
      }
    });
    assert.equal(foodTxn.status, 201);

    const billsTxn = await server.request('/api/transactions', {
      method: 'POST',
      body: {
        type: 'Expense',
        category: 'Bills',
        amount: 400,
        wallet: 'UPI',
        memo: 'internet',
        date: currentMonthIsoDate(1)
      }
    });
    assert.equal(billsTxn.status, 201);

    let budgets = (await server.request('/api/budgets')).body;
    let foodBudget = findBudget(budgets, 'Food');
    let overallBudget = findBudget(budgets, 'Overall');
    assert.equal(foodBudget.spent - baseFoodSpent, 600);
    assert.equal(overallBudget.spent - baseOverallSpent, 1000);
    assert.equal(foodBudget.remaining, 1400);
    assert.equal(overallBudget.remaining, 4000);

    const delRes = await server.request(`/api/transactions/${foodTxn.body.id}`, {
      method: 'DELETE'
    });
    assert.equal(delRes.status, 200);

    budgets = (await server.request('/api/budgets')).body;
    foodBudget = findBudget(budgets, 'Food');
    overallBudget = findBudget(budgets, 'Overall');
    assert.equal(foodBudget.spent - baseFoodSpent, 0);
    assert.equal(overallBudget.spent - baseOverallSpent, 400);
  } finally {
    await server.cleanup();
  }
});

test('T3-05: Recurring execution cascades to transaction creation, wallet deduction, budget spent, and next_run_date', async () => {
  const server = await startTestServer({ seed: false });
  try {
    await ensureWallet(server, 'UPI', { initial_balance: 1000 });
    await ensureCategory(server, 'Food', 'Expense');

    const budgetRes = await server.request('/api/budgets', {
      method: 'POST',
      body: { category: 'Food', monthly_limit: 1000 }
    });
    assert.equal(budgetRes.status, 201);

    const initialNextDate = currentMonthYmd(15);
    const expectedNextDate = addOneMonthYmd(initialNextDate);

    const recRes = await server.request('/api/recurring', {
      method: 'POST',
      body: {
        name: 'Tiffin Plan',
        type: 'Expense',
        category: 'Food',
        amount: 250,
        wallet: 'UPI',
        memo: 'Monthly tiffin',
        frequency: 'monthly',
        next_run_date: initialNextDate
      }
    });
    assert.equal(recRes.status, 201);

    const execRes = await server.request(`/api/recurring/${recRes.body.id}/execute`, {
      method: 'POST'
    });
    assert.equal(execRes.status, 200);
    assert.equal(execRes.body.transaction.amount, 250);
    assert.equal(execRes.body.transaction.category, 'Food');
    assert.equal(execRes.body.recurring.next_run_date, expectedNextDate);
    assert.ok(execRes.body.recurring.last_run_date);

    const wallets = (await server.request('/api/wallets')).body;
    assert.equal(findWallet(wallets, 'UPI').current_balance, 750);

    const budgets = (await server.request('/api/budgets')).body;
    assert.equal(findBudget(budgets, 'Food').spent, 250);
  } finally {
    await server.cleanup();
  }
});

test('T3-06: Debt creation and repayments update /api/summary.debts pending totals', async () => {
  const server = await startTestServer({ seed: false });
  try {
    const lentRes = await server.request('/api/debts', {
      method: 'POST',
      body: { person: 'Alice', type: 'Lent', amount: 1200, note: 'lunch' }
    });
    assert.equal(lentRes.status, 201);

    const borrowedRes = await server.request('/api/debts', {
      method: 'POST',
      body: { person: 'Bob', type: 'Borrowed', amount: 800, note: 'cab' }
    });
    assert.equal(borrowedRes.status, 201);

    let summary = (await server.request('/api/summary')).body;
    assert.equal(summary.debts.lentPending, 1200);
    assert.equal(summary.debts.borrowedPending, 800);

    const payLent = await server.request(`/api/debts/${lentRes.body.id}/pay`, {
      method: 'POST',
      body: { amount: 500 }
    });
    assert.equal(payLent.status, 200);
    assert.equal(payLent.body.status, 'Partially Paid');

    const payBorrowed = await server.request(`/api/debts/${borrowedRes.body.id}/pay`, {
      method: 'POST',
      body: { amount: 800 }
    });
    assert.equal(payBorrowed.status, 200);
    assert.equal(payBorrowed.body.status, 'Settled');

    summary = (await server.request('/api/summary')).body;
    assert.equal(summary.debts.lentPending, 700);
    assert.equal(summary.debts.borrowedPending, 0);
  } finally {
    await server.cleanup();
  }
});

test('T3-07: Quick template execution updates wallet balance and appears in filtered history search', async () => {
  const server = await startTestServer({ seed: false });
  try {
    await ensureWallet(server, 'Card', { initial_balance: 1000 });
    await ensureCategory(server, 'Transportation', 'Expense');

    const tplRes = await server.request('/api/templates', {
      method: 'POST',
      body: {
        name: 'Metro Pass',
        type: 'Expense',
        category: 'Transportation',
        amount: 150,
        wallet: 'Card',
        memo: 'Metro Pass'
      }
    });
    assert.equal(tplRes.status, 201);
    const tpl = tplRes.body;

    const txnRes = await server.request('/api/transactions', {
      method: 'POST',
      body: {
        type: tpl.type,
        category: tpl.category,
        amount: tpl.amount,
        wallet: tpl.wallet,
        memo: tpl.memo || tpl.name
      }
    });
    assert.equal(txnRes.status, 201);

    const searchRes = await server.request('/api/transactions?search=Metro+Pass&wallet=Card');
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.body.total, 1);
    assert.equal(searchRes.body.transactions[0].amount, 150);
    assert.equal(searchRes.body.transactions[0].wallet, 'Card');

    const wallets = (await server.request('/api/wallets')).body;
    assert.equal(findWallet(wallets, 'Card').current_balance, 850);
  } finally {
    await server.cleanup();
  }
});

test('T3-08: CSV import containing Income, Expense, and Transfer updates wallets, summary, and history', async () => {
  const server = await startTestServer({ seed: false });
  try {
    const csv = [
      '"Date","Type","Category","Amount","Currency","Memo","Wallet"',
      '"10/11/2026, 09:00","Income","Work","5000.00","INR","salary","Bank Account"',
      '"11/11/2026, 12:30","Expense","Food","-1200.00","INR","dinner","UPI"',
      '"12/11/2026, 14:00","Transfer","Transfer","1000.00","INR","topup","Bank Account -> UPI"'
    ].join('\n');

    const impRes = await server.request('/api/import/csv', {
      method: 'POST',
      body: { csv }
    });
    assert.ok([200, 201].includes(impRes.status));
    assert.equal(impRes.body.imported, 3);
    assert.equal(impRes.body.skipped, 0);

    const wallets = (await server.request('/api/wallets')).body;
    assert.equal(findWallet(wallets, 'Bank Account').current_balance, 4000);
    assert.equal(findWallet(wallets, 'UPI').current_balance, -200);

    const summary = (await server.request('/api/summary')).body;
    assert.equal(summary.totalIncome, 5000);
    assert.equal(summary.totalExpense, 1200);
    assert.equal(summary.netBalance, 3800);

    const upiTxns = (await server.request('/api/transactions?wallet=UPI')).body;
    assert.equal(upiTxns.total, 2);
  } finally {
    await server.cleanup();
  }
});

test('T3-09: Filtered CSV export matches filtered history query row count and summed amount', async () => {
  const server = await startTestServer({ seed: true });
  try {
    const qs = 'type=Expense&wallet=Cash&category=Personal&from=2026-08-01&to=2026-11-30';
    const historyRes = await server.request(`/api/transactions?${qs}&limit=500`);
    assert.equal(historyRes.status, 200);
    assert.ok(historyRes.body.total > 0);
    assert.equal(historyRes.body.transactions.length, historyRes.body.total);

    const exportRes = await server.rawRequest(`/api/export/csv?${qs}`);
    assert.equal(exportRes.status, 200);
    assert.match(exportRes.headers.get('content-type') || '', /text\/csv/i);

    const { header, rows } = parseCsvRows(exportRes.text);
    assert.deepEqual(header, ['Date', 'Type', 'Category', 'Amount', 'Currency', 'Memo', 'Wallet']);
    assert.equal(rows.length, historyRes.body.total);

    const historySum = historyRes.body.transactions.reduce((acc, t) => acc + Number(t.amount), 0);
    const csvSum = rows.reduce((acc, r) => acc + Math.abs(Number(r[3])), 0);
    assert.ok(Math.abs(historySum - csvSum) < 0.01, `Expected parity ${historySum} vs ${csvSum}`);
  } finally {
    await server.cleanup();
  }
});

test('T3-10: Custom category flows seamlessly through budgets, transaction logging, and analytics summary', async () => {
  const server = await startTestServer({ seed: false });
  try {
    await ensureWallet(server, 'UPI', { initial_balance: 5000 });

    const catRes = await server.request('/api/categories', {
      method: 'POST',
      body: { name: 'CloudAI', type: 'Expense', color: '#8b5cf6', icon: 'cpu' }
    });
    assert.equal(catRes.status, 201);

    const budgetRes = await server.request('/api/budgets', {
      method: 'POST',
      body: { category: 'CloudAI', monthly_limit: 3000 }
    });
    assert.equal(budgetRes.status, 201);

    const txnRes = await server.request('/api/transactions', {
      method: 'POST',
      body: {
        type: 'Expense',
        category: 'CloudAI',
        amount: 1500,
        wallet: 'UPI',
        memo: 'API credits',
        date: currentMonthIsoDate(0)
      }
    });
    assert.equal(txnRes.status, 201);

    const summary = (await server.request('/api/summary')).body;
    const catSummary = summary.byCategory.find((c) => c.category === 'CloudAI');
    assert.ok(catSummary, 'Expected CloudAI in summary.byCategory');
    assert.equal(catSummary.total ?? catSummary.amount, 1500);

    const budgets = (await server.request('/api/budgets')).body;
    const cloudBudget = findBudget(budgets, 'CloudAI');
    assert.equal(cloudBudget.spent, 1500);
    assert.equal(cloudBudget.remaining, 1500);
    assert.equal(cloudBudget.percentage, 50);
  } finally {
    await server.cleanup();
  }
});

test('T3-11: SSE /api/events broadcasts ordered update events on Transaction POST, PUT, and DELETE', async () => {
  const server = await startTestServer({ seed: false });
  let sse = null;
  try {
    await ensureWallet(server, 'UPI', { initial_balance: 2000 });
    await ensureCategory(server, 'Food', 'Expense');

    sse = await server.connectSSE('/api/events');
    const seen = new Set();

    const postRes = await server.request('/api/transactions', {
      method: 'POST',
      body: { type: 'Expense', category: 'Food', amount: 120, wallet: 'UPI', memo: 'sse-crud' }
    });
    assert.equal(postRes.status, 201);
    const txnId = postRes.body.id;

    const evCreate = await sse.waitForEvent(
      (ev) => !seen.has(ev) && ev.event === 'update' && ev.data && typeof ev.data === 'object',
      4000
    );
    seen.add(evCreate);
    assert.equal(typeof evCreate.data.type, 'string');
    assert.ok(JSON.stringify(evCreate.data).includes(String(txnId)));

    const putRes = await server.request(`/api/transactions/${txnId}`, {
      method: 'PUT',
      body: { amount: 180, memo: 'sse-crud-edited' }
    });
    assert.equal(putRes.status, 200);

    const evUpdate = await sse.waitForEvent(
      (ev) => !seen.has(ev) && ev.event === 'update' && ev.data && typeof ev.data === 'object',
      4000
    );
    seen.add(evUpdate);
    assert.equal(typeof evUpdate.data.type, 'string');
    assert.ok(JSON.stringify(evUpdate.data).includes(String(txnId)));

    const delRes = await server.request(`/api/transactions/${txnId}`, {
      method: 'DELETE'
    });
    assert.equal(delRes.status, 200);

    const evDelete = await sse.waitForEvent(
      (ev) => !seen.has(ev) && ev.event === 'update' && ev.data && typeof ev.data === 'object',
      4000
    );
    seen.add(evDelete);
    assert.equal(typeof evDelete.data.type, 'string');
    assert.ok(JSON.stringify(evDelete.data).includes(String(txnId)));

    assert.equal(seen.size, 3);
  } finally {
    if (sse) await sse.close();
    await server.cleanup();
  }
});

test('T3-12: SSE /api/events broadcasts update events across wallets, budgets, recurring, debts, goals, and templates', async () => {
  const server = await startTestServer({ seed: false });
  let sse = null;
  try {
    await ensureWallet(server, 'UPI', { initial_balance: 5000 });
    await ensureCategory(server, 'Food', 'Expense');

    const recInit = await server.request('/api/recurring', {
      method: 'POST',
      body: {
        name: 'StreamSub',
        type: 'Expense',
        category: 'Food',
        amount: 100,
        wallet: 'UPI',
        frequency: 'monthly',
        next_run_date: '2026-12-01'
      }
    });
    assert.equal(recInit.status, 201);

    const debtInit = await server.request('/api/debts', {
      method: 'POST',
      body: { person: 'Sam', type: 'Lent', amount: 500 }
    });
    assert.equal(debtInit.status, 201);

    const goalInit = await server.request('/api/goals', {
      method: 'POST',
      body: { name: 'Phone', target_amount: 20000 }
    });
    assert.equal(goalInit.status, 201);

    sse = await server.connectSSE('/api/events');

    const mutations = [
      () => server.request('/api/wallets', { method: 'POST', body: { name: 'SSEWallet', initial_balance: 500 } }),
      () => server.request('/api/budgets', { method: 'POST', body: { category: 'Food', monthly_limit: 3000 } }),
      () => server.request(`/api/recurring/${recInit.body.id}/execute`, { method: 'POST' }),
      () => server.request(`/api/debts/${debtInit.body.id}/pay`, { method: 'POST', body: { amount: 200 } }),
      () => server.request(`/api/goals/${goalInit.body.id}/add-funds`, { method: 'POST', body: { amount: 1000 } }),
      () => server.request('/api/templates', {
        method: 'POST',
        body: { name: 'QuickTea', type: 'Expense', category: 'Food', amount: 25, wallet: 'UPI' }
      })
    ];

    for (const runMutation of mutations) {
      const startIndex = sse.events.length;
      const res = await runMutation();
      assert.ok(res.ok, `Mutation failed with status ${res.status}: ${res.text}`);

      const ev = await sse.waitForEvent(
        (frame) => sse.events.indexOf(frame) >= startIndex && frame.event === 'update',
        4000
      );
      assert.ok(ev.data && typeof ev.data === 'object', 'SSE frame data must be valid JSON object');
      assert.equal(typeof ev.data.type, 'string');
      assert.ok(ev.data.type.length > 0);
    }
  } finally {
    if (sse) await sse.close();
    await server.cleanup();
  }
});

test('T3-13: Data persists cleanly across server restart without re-seeding duplicate CSV rows', async () => {
  const server1 = await startTestServer({ seed: true });
  let activeServer = server1;
  try {
    const initialHealth = (await server1.request('/api/health')).body;
    assert.equal(initialHealth.transactions, 417);

    const goalRes = await server1.request('/api/goals', {
      method: 'POST',
      body: { name: 'Emergency Bike', target_amount: 40000, saved_amount: 5000 }
    });
    assert.equal(goalRes.status, 201);

    const fundRes = await server1.request(`/api/goals/${goalRes.body.id}/add-funds`, {
      method: 'POST',
      body: { amount: 7500 }
    });
    assert.equal(fundRes.status, 200);
    assert.equal(fundRes.body.saved_amount, 12500);

    const txnRes = await server1.request('/api/transactions', {
      method: 'POST',
      body: {
        type: 'Expense',
        category: 'Food',
        amount: 333,
        wallet: 'UPI',
        memo: 'persist-restart-check'
      }
    });
    assert.equal(txnRes.status, 201);

    const server2 = await server1.restart({ seed: true });
    activeServer = server2;

    const health2 = (await server2.request('/api/health')).body;
    assert.equal(health2.transactions, 418);

    const search2 = (await server2.request('/api/transactions?search=persist-restart-check')).body;
    assert.equal(search2.total, 1);
    assert.equal(search2.transactions[0].id, txnRes.body.id);
    assert.equal(search2.transactions[0].amount, 333);

    const goals2 = (await server2.request('/api/goals')).body;
    const persistedGoal = goals2.find((g) => g.id === goalRes.body.id);
    assert.ok(persistedGoal);
    assert.equal(persistedGoal.saved_amount, 12500);
  } finally {
    await activeServer.cleanup();
  }
});

test('T3-14: Calculator arithmetic expression output pipes into Transaction API and updates wallet balance', async () => {
  const server = await startTestServer({ seed: false });
  let calc = null;
  try {
    await ensureWallet(server, 'UPI', { initial_balance: 1000 });
    await ensureCategory(server, 'Food', 'Expense');

    calc = await loadCalculatorDriver(server);
    calc.pressSequence(['3', '5', '0', '+', '1', '5', '0', '/', '2', '=']);
    const evaluated = Number(calc.evaluate());
    assert.equal(evaluated, 425);

    const txnRes = await server.request('/api/transactions', {
      method: 'POST',
      body: {
        type: 'Expense',
        category: 'Food',
        amount: evaluated,
        wallet: 'UPI',
        memo: 'calculator piped'
      }
    });
    assert.equal(txnRes.status, 201);
    assert.equal(txnRes.body.amount, 425);

    const wallets = (await server.request('/api/wallets')).body;
    assert.equal(findWallet(wallets, 'UPI').current_balance, 575);
  } finally {
    calc?.dispose();
    await server.cleanup();
  }
});
