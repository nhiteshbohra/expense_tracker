import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/testServer.js';

function currentMonthIsoDate(dayOffset = 0) {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 15 + dayOffset, 12, 0, 0));
  return d.toISOString();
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

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

test('T4-01: Seeded 417-row audit followed by monthly payday, wallet transfers, expenses, and budget delta tracking', async () => {
  const server = await startTestServer({ seed: true });
  try {
    const health = (await server.request('/api/health')).body;
    assert.equal(health.ok, true);
    assert.equal(health.transactions, 417);

    const initialSummary = (await server.request('/api/summary')).body;
    assert.equal(initialSummary.totalIncome, 12670);
    assert.equal(initialSummary.totalExpense, 361232);
    assert.equal(initialSummary.netBalance, -348562);

    const initialWallets = (await server.request('/api/wallets')).body;
    assert.equal(findWallet(initialWallets, 'UPI').current_balance, -234984);
    assert.equal(findWallet(initialWallets, 'Cash').current_balance, -113578);
    assert.equal(findWallet(initialWallets, 'Bank Account').current_balance, 0);
    assert.equal(findWallet(initialWallets, 'Card').current_balance, 0);

    const overallBudgetRes = await server.request('/api/budgets', {
      method: 'POST',
      body: { category: 'Overall', monthly_limit: 25000 }
    });
    assert.equal(overallBudgetRes.status, 201);

    const foodBudgetRes = await server.request('/api/budgets', {
      method: 'POST',
      body: { category: 'Food', monthly_limit: 5000 }
    });
    assert.equal(foodBudgetRes.status, 201);

    const baselineBudgets = (await server.request('/api/budgets')).body;
    const baseFoodSpent = findBudget(baselineBudgets, 'Food').spent;
    const baseOverallSpent = findBudget(baselineBudgets, 'Overall').spent;

    const payday = await server.request('/api/transactions', {
      method: 'POST',
      body: {
        type: 'Income',
        category: 'Work',
        amount: 50000,
        wallet: 'Bank Account',
        memo: 'monthly salary',
        date: currentMonthIsoDate(0)
      }
    });
    assert.equal(payday.status, 201);

    const t1 = await server.request('/api/transactions', {
      method: 'POST',
      body: {
        type: 'Transfer',
        amount: 15000,
        wallet: 'Bank Account',
        transfer_wallet: 'UPI',
        memo: 'upi allowance',
        date: currentMonthIsoDate(0)
      }
    });
    assert.equal(t1.status, 201);

    const t2 = await server.request('/api/transactions', {
      method: 'POST',
      body: {
        type: 'Transfer',
        amount: 5000,
        wallet: 'Bank Account',
        transfer_wallet: 'Cash',
        memo: 'cash withdrawal',
        date: currentMonthIsoDate(0)
      }
    });
    assert.equal(t2.status, 201);

    const expFood = await server.request('/api/transactions', {
      method: 'POST',
      body: {
        type: 'Expense',
        category: 'Food',
        amount: 1200,
        wallet: 'UPI',
        memo: 'weekly groceries',
        date: currentMonthIsoDate(1)
      }
    });
    assert.equal(expFood.status, 201);

    const expBills = await server.request('/api/transactions', {
      method: 'POST',
      body: {
        type: 'Expense',
        category: 'Bills',
        amount: 2800,
        wallet: 'Bank Account',
        memo: 'electricity and fiber',
        date: currentMonthIsoDate(1)
      }
    });
    assert.equal(expBills.status, 201);

    const wallets = (await server.request('/api/wallets')).body;
    assert.equal(findWallet(wallets, 'Bank Account').current_balance, 27200);
    assert.equal(findWallet(wallets, 'UPI').current_balance, -221184);
    assert.equal(findWallet(wallets, 'Cash').current_balance, -108578);

    const summary = (await server.request('/api/summary')).body;
    assert.equal(summary.totalIncome, 62670);
    assert.equal(summary.totalExpense, 365232);
    assert.equal(summary.netBalance, -302562);

    const afterBudgets = (await server.request('/api/budgets')).body;
    assert.equal(findBudget(afterBudgets, 'Food').spent - baseFoodSpent, 1200);
    assert.equal(findBudget(afterBudgets, 'Overall').spent - baseOverallSpent, 4000);
  } finally {
    await server.cleanup();
  }
});

test('T4-02: Full lifecycle across recurring bills, debt repayments, and savings goal completion', async () => {
  const server = await startTestServer({ seed: false });
  try {
    await ensureWallet(server, 'Bank Account', { initial_balance: 20000 });
    await ensureCategory(server, 'Rent', 'Expense');

    const recRes = await server.request('/api/recurring', {
      method: 'POST',
      body: {
        name: 'Apartment Rent',
        type: 'Expense',
        category: 'Rent',
        amount: 12000,
        wallet: 'Bank Account',
        memo: 'Monthly rent',
        frequency: 'monthly',
        next_run_date: '2026-01-31'
      }
    });
    assert.equal(recRes.status, 201);

    const execRes = await server.request(`/api/recurring/${recRes.body.id}/execute`, {
      method: 'POST'
    });
    assert.equal(execRes.status, 200);
    assert.equal(execRes.body.transaction.amount, 12000);
    assert.equal(execRes.body.recurring.next_run_date, '2026-02-28');

    const walletsAfterRent = (await server.request('/api/wallets')).body;
    assert.equal(findWallet(walletsAfterRent, 'Bank Account').current_balance, 8000);

    const toggleRes = await server.request(`/api/recurring/${recRes.body.id}/toggle`, {
      method: 'PUT',
      body: { active: 0 }
    });
    assert.equal(toggleRes.status, 200);
    assert.equal(toggleRes.body.active, 0);

    const lentRes = await server.request('/api/debts', {
      method: 'POST',
      body: { person: 'Kiran', type: 'Lent', amount: 2000, due_date: '2026-12-20', note: 'concert ticket' }
    });
    assert.equal(lentRes.status, 201);

    const borrowedRes = await server.request('/api/debts', {
      method: 'POST',
      body: { person: 'Vikram', type: 'Borrowed', amount: 1000, due_date: '2026-12-25', note: 'cab' }
    });
    assert.equal(borrowedRes.status, 201);

    const partialPay = await server.request(`/api/debts/${lentRes.body.id}/pay`, {
      method: 'POST',
      body: { amount: 1200 }
    });
    assert.equal(partialPay.status, 200);
    assert.equal(partialPay.body.paid_amount, 1200);
    assert.equal(partialPay.body.status, 'Partially Paid');

    const overPay = await server.request(`/api/debts/${lentRes.body.id}/pay`, {
      method: 'POST',
      body: { amount: 1000 }
    });
    assert.equal(overPay.status, 200);
    assert.equal(overPay.body.paid_amount, 2000);
    assert.equal(overPay.body.status, 'Settled');

    const goalRes = await server.request('/api/goals', {
      method: 'POST',
      body: { name: 'Emergency Cushion', target_amount: 10000, saved_amount: 0 }
    });
    assert.equal(goalRes.status, 201);

    const add1 = await server.request(`/api/goals/${goalRes.body.id}/add-funds`, {
      method: 'POST',
      body: { amount: 4000 }
    });
    assert.equal(add1.status, 200);
    assert.equal(add1.body.saved_amount, 4000);

    const add2 = await server.request(`/api/goals/${goalRes.body.id}/add-funds`, {
      method: 'POST',
      body: { amount: 6000 }
    });
    assert.equal(add2.status, 200);
    assert.equal(add2.body.saved_amount, 10000);

    const goals = (await server.request('/api/goals')).body;
    const cushion = goals.find((g) => g.id === goalRes.body.id);
    assert.ok(cushion);
    assert.equal(cushion.percentage, 100);

    const summary = (await server.request('/api/summary')).body;
    assert.equal(summary.debts.lentPending, 0);
    assert.equal(summary.debts.borrowedPending, 1000);
  } finally {
    await server.cleanup();
  }
});

test('T4-03: Full CSV export from seeded DB with transfers, quotes, and emojis re-imports with 100% parity', async () => {
  const server1 = await startTestServer({ seed: true });
  let server2 = null;
  try {
    const tRes = await server1.request('/api/transactions', {
      method: 'POST',
      body: {
        type: 'Transfer',
        amount: 1000,
        wallet: 'UPI',
        transfer_wallet: 'Cash',
        memo: 'roundtrip transfer'
      }
    });
    assert.equal(tRes.status, 201);

    const qRes = await server1.request('/api/transactions', {
      method: 'POST',
      body: {
        type: 'Expense',
        category: 'Food',
        amount: 250,
        wallet: 'UPI',
        memo: 'coffee "special", large'
      }
    });
    assert.equal(qRes.status, 201);

    const eRes = await server1.request('/api/transactions', {
      method: 'POST',
      body: {
        type: 'Expense',
        category: 'Personal',
        amount: 500,
        wallet: 'Cash',
        memo: 'gift 🎁'
      }
    });
    assert.equal(eRes.status, 201);

    const txns1 = (await server1.request('/api/transactions?limit=1')).body;
    assert.equal(txns1.total, 420);

    const summary1 = (await server1.request('/api/summary')).body;
    const wallets1 = (await server1.request('/api/wallets')).body;

    const exportRes = await server1.rawRequest('/api/export/csv');
    assert.equal(exportRes.status, 200);
    assert.match(exportRes.headers.get('content-type') || '', /text\/csv/i);

    server2 = await startTestServer({ seed: false });
    const impRes = await server2.request('/api/import/csv', {
      method: 'POST',
      body: { csv: exportRes.text }
    });
    assert.ok([200, 201].includes(impRes.status));
    assert.equal(impRes.body.imported, 420);
    assert.equal(impRes.body.skipped, 0);

    const txns2 = (await server2.request('/api/transactions?limit=1')).body;
    assert.equal(txns2.total, 420);

    const summary2 = (await server2.request('/api/summary')).body;
    assert.equal(summary2.totalIncome, summary1.totalIncome);
    assert.equal(summary2.totalExpense, summary1.totalExpense);
    assert.equal(summary2.netBalance, summary1.netBalance);

    const wallets2 = (await server2.request('/api/wallets')).body;
    for (const wName of ['UPI', 'Cash']) {
      assert.equal(
        findWallet(wallets2, wName).current_balance,
        findWallet(wallets1, wName).current_balance,
        `Wallet balance mismatch for ${wName}`
      );
    }
    for (const wName of ['Bank Account', 'Card']) {
      const w2Balance = wallets2.find((w) => w.name === wName)?.current_balance ?? 0;
      assert.equal(
        w2Balance,
        findWallet(wallets1, wName).current_balance,
        `Wallet balance mismatch for ${wName}`
      );
    }

    const catMap1 = new Map(summary1.byCategory.map((c) => [c.category, c.total ?? c.amount]));
    const catMap2 = new Map(summary2.byCategory.map((c) => [c.category, c.total ?? c.amount]));
    assert.deepEqual(catMap2, catMap1);

    const quoteSearch = (await server2.request('/api/transactions?search=special')).body;
    assert.ok(quoteSearch.transactions.some((t) => t.memo === 'coffee "special", large'));

    const emojiSearch = (await server2.request('/api/transactions?search=gift')).body;
    assert.ok(emojiSearch.transactions.some((t) => t.memo === 'gift 🎁'));
  } finally {
    if (server2) await server2.cleanup();
    await server1.cleanup();
  }
});

test('T4-04: Multi-device concurrent live sync delivers SSE updates and identical state across clients', async () => {
  const server = await startTestServer({ seed: false });
  let sseA = null;
  let sseB = null;
  try {
    await ensureWallet(server, 'UPI', { initial_balance: 5000 });
    await ensureCategory(server, 'Food', 'Expense');

    const tplRes = await server.request('/api/templates', {
      method: 'POST',
      body: { name: 'Snack', type: 'Expense', category: 'Food', amount: 100, wallet: 'UPI', memo: 'evening snack' }
    });
    assert.equal(tplRes.status, 201);

    const goalRes = await server.request('/api/goals', {
      method: 'POST',
      body: { name: 'Tablet', target_amount: 20000, saved_amount: 0 }
    });
    assert.equal(goalRes.status, 201);

    sseA = await server.connectSSE('/api/events');
    sseB = await server.connectSSE('/api/events');

    const bStart1 = sseB.events.length;
    const txnRes = await server.request('/api/transactions', {
      method: 'POST',
      body: {
        type: tplRes.body.type,
        category: tplRes.body.category,
        amount: tplRes.body.amount,
        wallet: tplRes.body.wallet,
        memo: tplRes.body.memo
      }
    });
    assert.equal(txnRes.status, 201);
    await sseB.waitForEvent((ev) => sseB.events.indexOf(ev) >= bStart1 && ev.event === 'update', 4000);

    const bStart2 = sseB.events.length;
    const editRes = await server.request(`/api/transactions/${txnRes.body.id}`, {
      method: 'PUT',
      body: { amount: 150, memo: 'edited on phone' }
    });
    assert.equal(editRes.status, 200);
    await sseB.waitForEvent((ev) => sseB.events.indexOf(ev) >= bStart2 && ev.event === 'update', 4000);

    const bStart3 = sseB.events.length;
    const fundRes = await server.request(`/api/goals/${goalRes.body.id}/add-funds`, {
      method: 'POST',
      body: { amount: 3000 }
    });
    assert.equal(fundRes.status, 200);
    await sseB.waitForEvent((ev) => sseB.events.indexOf(ev) >= bStart3 && ev.event === 'update', 4000);

    const summaryB = (await server.request('/api/summary')).body;
    const walletsB = (await server.request('/api/wallets')).body;
    const goalsB = (await server.request('/api/goals')).body;

    assert.equal(summaryB.totalExpense, 150);
    assert.equal(summaryB.netBalance, 4850);
    assert.equal(findWallet(walletsB, 'UPI').current_balance, 4850);
    assert.equal(goalsB.find((g) => g.id === goalRes.body.id).saved_amount, 3000);
    assert.ok(sseA.events.length >= 3);
    assert.ok(sseB.events.length >= 3);
  } finally {
    if (sseA) await sseA.close();
    if (sseB) await sseB.close();
    await server.cleanup();
  }
});

test('T4-05: Modular static asset serving and PWA manifest/service-worker contract over HTTP', async () => {
  const server = await startTestServer({ seed: false });
  try {
    const htmlRoutes = ['/', '/index.html'];
    let indexHtml = '';
    for (const route of htmlRoutes) {
      const res = await server.rawRequest(route);
      assert.equal(res.status, 200, `Expected 200 for ${route}`);
      assert.match(res.headers.get('content-type') || '', /text\/html/i);
      assert.ok(res.text.trim().length > 0);
      if (route === '/') indexHtml = res.text;
    }

    assert.match(indexHtml, /<link[^>]+rel=["']manifest["'][^>]+href=["']\/manifest\.json["']/i);
    assert.match(indexHtml, /<link[^>]+href=["']\/assets\/css\/styles\.css["']/i);
    assert.match(indexHtml, /<script[^>]+type=["']module["'][^>]+src=["']\/assets\/js\/app\.js["']/i);
    assert.ok(!/<style[\s>]/i.test(indexHtml), 'index.html must not embed monolithic inline <style>');
    assert.ok(!/let\s+state\s*=\s*\{/.test(indexHtml), 'index.html must not embed monolithic inline state script');

    const manifestRes = await server.rawRequest('/manifest.json');
    assert.equal(manifestRes.status, 200);
    assert.match(manifestRes.headers.get('content-type') || '', /json/i);
    const manifest = JSON.parse(manifestRes.text);
    assert.ok(typeof manifest.name === 'string' && manifest.name.length > 0);
    assert.ok(typeof manifest.short_name === 'string' && manifest.short_name.length > 0);
    assert.equal(manifest.start_url, '/');
    assert.ok(typeof manifest.display === 'string' && manifest.display.length > 0);
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0);
    assert.ok(
      manifest.icons.some((icon) => String(icon.type || '').includes('svg') || String(icon.src || '').includes('svg')),
      'manifest.json icons should include SVG icon'
    );

    const swRes = await server.rawRequest('/sw.js');
    assert.equal(swRes.status, 200);
    assert.match(swRes.headers.get('content-type') || '', /javascript/i);
    assert.ok(swRes.text.includes('/api/'), 'sw.js must bypass /api/ caching');
    assert.ok(swRes.text.includes('/assets/'), 'sw.js must reference modular /assets/ files');

    const cssRes = await server.rawRequest('/assets/css/styles.css');
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get('content-type') || '', /text\/css/i);
    assert.ok(cssRes.text.includes('.modal-overlay'));
    assert.ok(cssRes.text.includes('.calc-pad'));
    assert.ok(cssRes.text.includes('.toast'));

    const jsModules = ['api', 'state', 'calculator', 'charts', 'modals', 'app'];
    for (const modName of jsModules) {
      const jsRes = await server.rawRequest(`/assets/js/${modName}.js`);
      assert.equal(jsRes.status, 200, `Expected 200 for /assets/js/${modName}.js`);
      assert.match(jsRes.headers.get('content-type') || '', /javascript/i);
      assert.ok(jsRes.text.trim().length > 0, `/assets/js/${modName}.js must be non-empty`);
    }
  } finally {
    await server.cleanup();
  }
});

test('T4-06: Frontend DOM landmarks, interactive modal IDs, XSS escaping, and non-blocking UI contracts', async () => {
  const server = await startTestServer({ seed: false });
  try {
    const htmlRes = await server.rawRequest('/index.html');
    assert.equal(htmlRes.status, 200);
    const html = htmlRes.text;

    const requiredViews = [
      'view-dashboard',
      'view-transactions',
      'view-wallets',
      'view-budgets-goals',
      'view-debts-recurring'
    ];
    for (const viewId of requiredViews) {
      assert.ok(html.includes(`id="${viewId}"`) || html.includes(`id='${viewId}'`), `Missing view panel #${viewId}`);
    }

    const requiredIds = [
      'stat-net',
      'stat-income',
      'stat-expense',
      'dashboard-wallets',
      'categoryChart',
      'trendChart',
      'recent-txn-list',
      'all-txn-list',
      'btn-add-txn',
      'search-input',
      'filter-type',
      'filter-wallet',
      'filter-cat',
      'btn-clear-filters',
      'full-wallets-grid',
      'btn-add-wallet',
      'btn-open-transfer',
      'btn-tab-transfer',
      'txn-wallet',
      'txn-transfer-wallet',
      'btn-export-csv',
      'budgets-container',
      'btn-add-budget',
      'modal-budget',
      'budget-category',
      'budget-limit',
      'goals-container',
      'btn-add-goal',
      'modal-goal',
      'debts-container',
      'btn-add-debt',
      'modal-debt',
      'recurring-container',
      'btn-add-recurring',
      'txn-quick-chips-container',
      'btn-txn-add-preset',
      'modal-txn',
      'calc-input'
    ];
    for (const id of requiredIds) {
      assert.ok(html.includes(`id="${id}"`) || html.includes(`id='${id}'`), `Missing required DOM id #${id}`);
    }
    assert.ok(html.includes('calc-pad'), 'Missing .calc-pad container');
    const txnViewStart = html.indexOf('id="view-transactions"');
    const txnViewEnd = html.indexOf('id="view-wallets"');
    const txnViewHtml = txnViewStart !== -1 && txnViewEnd > txnViewStart
      ? html.slice(txnViewStart, txnViewEnd)
      : html;
    assert.ok(
      /type=["']date["']/i.test(txnViewHtml) || /filter-from|from-date|date-from/i.test(txnViewHtml),
      'Missing date range filter inputs in #view-transactions'
    );

    const jsModules = ['api', 'state', 'calculator', 'charts', 'modals', 'app'];
    const jsSources = {};
    for (const modName of jsModules) {
      const res = await server.rawRequest(`/assets/js/${modName}.js`);
      assert.equal(res.status, 200);
      jsSources[modName] = res.text;
    }
    const combinedJs = Object.values(jsSources).join('\n');

    assert.ok(
      /import[-_]?csv|csv[-_]?import|btn-import/i.test(html) || combinedJs.includes('/api/import/csv'),
      'Missing CSV import UI control or /api/import/csv integration'
    );

    for (const [modName, src] of Object.entries(jsSources)) {
      const stripped = stripJsComments(src);
      assert.ok(
        !/\b(?:alert|prompt)\s*\(/.test(stripped),
        `Found blocking alert()/prompt() call in /assets/js/${modName}.js`
      );
    }

    assert.ok(
      combinedJs.includes('Overall') || html.includes('Overall'),
      'Budget UI must support Overall category'
    );
    assert.ok(
      /escapeHtml|escHtml|sanitizeHtml|encodeHtml|textContent/i.test(combinedJs),
      'Frontend JS must implement HTML/XSS escaping for dynamic content'
    );
    assert.ok(
      combinedJs.includes('PUT') && combinedJs.includes('DELETE'),
      'Frontend JS must wire edit (PUT) and delete (DELETE) transaction actions'
    );
  } finally {
    await server.cleanup();
  }
});

test('T4-07: Deep pagination across all 417 seeded rows and multi-facet filter parity with CSV export', async () => {
  const server = await startTestServer({ seed: true });
  try {
    const allRows = [];
    const seenIds = new Set();

    for (let page = 1; page <= 9; page += 1) {
      const res = await server.request(`/api/transactions?limit=50&page=${page}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.total, 417);
      const expectedCount = page < 9 ? 50 : 17;
      assert.equal(res.body.transactions.length, expectedCount, `Unexpected count on page ${page}`);

      for (const txn of res.body.transactions) {
        assert.ok(!seenIds.has(txn.id), `Duplicate transaction id ${txn.id} across pages`);
        seenIds.add(txn.id);
        allRows.push(txn);
      }
    }

    assert.equal(seenIds.size, 417);

    for (let i = 1; i < allRows.length; i += 1) {
      const prev = allRows[i - 1];
      const curr = allRows[i];
      const inOrder = prev.date > curr.date || (prev.date === curr.date && prev.id > curr.id);
      assert.ok(
        inOrder,
        `Pagination order violation at index ${i}: prev=(${prev.date}, ${prev.id}) curr=(${curr.date}, ${curr.id})`
      );
    }

    const qs = 'type=Expense&wallet=UPI&category=Intership&from=2026-06-01&to=2026-09-30';
    const filteredRes = await server.request(`/api/transactions?${qs}&limit=500`);
    assert.equal(filteredRes.status, 200);
    assert.ok(filteredRes.body.total > 0);
    assert.equal(filteredRes.body.transactions.length, filteredRes.body.total);

    for (const txn of filteredRes.body.transactions) {
      assert.equal(txn.type, 'Expense');
      assert.equal(txn.wallet, 'UPI');
      assert.equal(txn.category, 'Intership');
      const ymd = String(txn.date).slice(0, 10);
      assert.ok(ymd >= '2026-06-01' && ymd <= '2026-09-30', `Date ${txn.date} outside filter window`);
    }

    const exportRes = await server.rawRequest(`/api/export/csv?${qs}`);
    assert.equal(exportRes.status, 200);
    const { rows } = parseCsvRows(exportRes.text);
    assert.equal(rows.length, filteredRes.body.total);
  } finally {
    await server.cleanup();
  }
});
