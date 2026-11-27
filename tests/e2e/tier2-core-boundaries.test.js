import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, assertErrorShape } from './helpers/testServer.js';

/**
 * Ensure a wallet exists with the desired configuration on a clean (seed:false) server.
 */
async function ensureWallet(server, { name, color = '#8b5cf6', icon = 'wallet', initial_balance = 0, exclude_from_total = 0 }) {
  const listRes = await server.request('/api/wallets');
  assert.equal(listRes.status, 200);
  const existing = listRes.body.find((w) => w.name === name);
  if (existing) {
    const putRes = await server.request(`/api/wallets/${existing.id}`, {
      method: 'PUT',
      body: { color, icon, initial_balance, exclude_from_total },
    });
    assert.equal(putRes.status, 200);
    return putRes.body;
  }
  const postRes = await server.request('/api/wallets', {
    method: 'POST',
    body: { name, color, icon, initial_balance, exclude_from_total },
  });
  assert.equal(postRes.status, 201);
  return postRes.body;
}

/**
 * Ensure a category exists with the desired type on a clean (seed:false) server.
 */
async function ensureCategory(server, { name, type = 'Expense', color = '#8b5cf6', icon = 'tag' }) {
  const listRes = await server.request('/api/categories');
  assert.equal(listRes.status, 200);
  const existing = listRes.body.find((c) => c.name === name);
  if (existing) return existing;
  const postRes = await server.request('/api/categories', {
    method: 'POST',
    body: { name, type, color, icon },
  });
  assert.equal(postRes.status, 201);
  return postRes.body;
}

/**
 * Fetch served frontend JS modules strictly over HTTP (no filesystem reads).
 */
async function fetchFrontendJsBundle(server, candidates = ['/assets/js/app.js', '/assets/js/modals.js', '/assets/js/charts.js', '/assets/js/state.js', '/assets/js/api.js']) {
  const files = {};
  for (const urlPath of candidates) {
    const res = await server.rawRequest(urlPath);
    if (res.status === 200) {
      files[urlPath] = res.text;
    }
  }
  return files;
}

describe('Tier 2A: Core Features Boundary & Corner Cases (F1–F6)', () => {
  // ── F1: Quick Transaction Logging ──────────────────────────────────────────
  describe('F1: Quick Transaction Logging Boundaries', () => {
    it('T2-F1-01: rejects missing required transaction fields with 400 { error, code }', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const baseline = await server.request('/api/health');
        assert.equal(baseline.status, 200);
        const startCount = baseline.body.transactions;

        const r1 = await server.request('/api/transactions', {
          method: 'POST',
          body: { memo: 'only memo' },
        });
        assertErrorShape(r1, 400);

        const r2 = await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Expense', amount: 50, category: 'Food' }, // missing wallet
        });
        assertErrorShape(r2, 400);

        const r3 = await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Expense', wallet: 'UPI', category: 'Food' }, // missing amount
        });
        assertErrorShape(r3, 400);

        const after = await server.request('/api/health');
        assert.equal(after.body.transactions, startCount);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F1-02: rejects invalid transaction type with 400 { error, code }', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const r1 = await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Refund', amount: 50, wallet: 'UPI', category: 'Food' },
        });
        assertErrorShape(r1, 400);

        const r2 = await server.request('/api/transactions', {
          method: 'POST',
          body: { type: '', amount: 50, wallet: 'UPI', category: 'Food' },
        });
        assertErrorShape(r2, 400);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F1-03: rejects zero, negative, and NaN transaction amounts with 400', async () => {
      const server = await startTestServer({ seed: true });
      try {
        for (const badAmount of [0, -25, 'abc', null]) {
          const res = await server.request('/api/transactions', {
            method: 'POST',
            body: { type: 'Expense', category: 'Food', wallet: 'UPI', amount: badAmount },
          });
          assertErrorShape(res, 400);
        }
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F1-04: PUT /api/transactions/:id returns 404 on missing ID and 400 on invalid payload', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const missingRes = await server.request('/api/transactions/999999', {
          method: 'PUT',
          body: { amount: 10 },
        });
        assertErrorShape(missingRes, 404);

        const created = await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Expense', category: 'Food', amount: 100, wallet: 'UPI', memo: 'put-boundary' },
        });
        assert.equal(created.status, 201);
        const id = created.body.id;

        const badAmtRes = await server.request(`/api/transactions/${id}`, {
          method: 'PUT',
          body: { amount: -5 },
        });
        assertErrorShape(badAmtRes, 400);

        const zeroAmtRes = await server.request(`/api/transactions/${id}`, {
          method: 'PUT',
          body: { amount: 0 },
        });
        assertErrorShape(zeroAmtRes, 400);

        const badTypeRes = await server.request(`/api/transactions/${id}`, {
          method: 'PUT',
          body: { type: 'InvalidType' },
        });
        assertErrorShape(badTypeRes, 400);

        const check = await server.request('/api/transactions?search=put-boundary');
        assert.equal(check.status, 200);
        const found = check.body.transactions.find((t) => t.id === id);
        assert.ok(found, 'Original transaction should remain intact');
        assert.equal(found.amount, 100);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F1-05: DELETE /api/transactions/:id returns 404 on missing ID and on double-delete', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const missingRes = await server.request('/api/transactions/999999', { method: 'DELETE' });
        assertErrorShape(missingRes, 404);

        const created = await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Expense', category: 'Food', amount: 55, wallet: 'Cash', memo: 'double-del' },
        });
        assert.equal(created.status, 201);
        const id = created.body.id;

        const firstDel = await server.request(`/api/transactions/${id}`, { method: 'DELETE' });
        assert.equal(firstDel.status, 200);

        const secondDel = await server.request(`/api/transactions/${id}`, { method: 'DELETE' });
        assertErrorShape(secondDel, 404);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F1-06: XSS payload memo round-trips verbatim via API and frontend JS escapes HTML before innerHTML', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const xssMemo = '<img src=x onerror=alert(1)> <script>alert("xss")</script>';
        const created = await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Expense', category: 'Food', amount: 12, wallet: 'UPI', memo: xssMemo },
        });
        assert.equal(created.status, 201);
        assert.equal(created.body.memo, xssMemo);

        const list = await server.request('/api/transactions?search=onerror');
        assert.equal(list.status, 200);
        const row = list.body.transactions.find((t) => t.id === created.body.id);
        assert.ok(row);
        assert.equal(row.memo, xssMemo);

        // Strictly inspect frontend JS over HTTP
        const appRes = await server.rawRequest('/assets/js/app.js');
        assert.equal(appRes.status, 200, 'Expected M2 frontend JS to be served at /assets/js/app.js');
        const jsFiles = await fetchFrontendJsBundle(server);
        const combinedJs = Object.values(jsFiles).join('\n');

        // Verify an HTML-escaping helper or textContent sanitization exists
        const hasEscapeHelper =
          /function\s+(?:escapeHtml|escHtml|escapeHTML|sanitizeHtml)\b/.test(combinedJs) ||
          /const\s+(?:escapeHtml|escHtml|escapeHTML|sanitizeHtml)\s*=/.test(combinedJs) ||
          /replace\(\s*\/[<&]/.test(combinedJs) ||
          /textContent/.test(combinedJs);
        assert.ok(hasEscapeHelper, 'Frontend JS must define/use an HTML escaping mechanism');

        // Verify no raw unescaped .memo / .category / .wallet interpolation directly inside innerHTML templates
        const rawMemoInterpolation = /\$\{\s*[a-zA-Z_$][\w$.]*\.memo\s*(?:\|\|\s*['"`]{2})?\s*\}/;
        for (const [filePath, src] of Object.entries(jsFiles)) {
          if (src.includes('innerHTML')) {
            assert.ok(
              !rawMemoInterpolation.test(src),
              `${filePath} must escape transaction memo before injecting into innerHTML`
            );
          }
        }
      } finally {
        await server.cleanup();
      }
    });
  });

  // ── F2: Wallets / Accounts ─────────────────────────────────────────────────
  describe('F2: Wallets / Accounts Boundaries', () => {
    it('T2-F2-01: rejects duplicate wallet name with 409 { error, code }', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const dupSeeded = await server.request('/api/wallets', {
          method: 'POST',
          body: { name: 'UPI' },
        });
        assertErrorShape(dupSeeded, 409);

        const createVault = await server.request('/api/wallets', {
          method: 'POST',
          body: { name: 'Vault', initial_balance: 500 },
        });
        assert.equal(createVault.status, 201);

        const dupVault = await server.request('/api/wallets', {
          method: 'POST',
          body: { name: 'Vault' },
        });
        assertErrorShape(dupVault, 409);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F2-02: rejects empty, whitespace, or NaN initial_balance wallet creation with 400', async () => {
      const server = await startTestServer({ seed: true });
      try {
        for (const payload of [
          { name: '' },
          { name: '   ' },
          { name: 'TestWallet', initial_balance: 'NaN' },
          {},
        ]) {
          const res = await server.request('/api/wallets', { method: 'POST', body: payload });
          assertErrorShape(res, 400);
        }
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F2-03: PUT /api/wallets/:id returns 404 on missing ID and preserves omitted fields on partial update', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const missing = await server.request('/api/wallets/999999', {
          method: 'PUT',
          body: { color: '#000000' },
        });
        assertErrorShape(missing, 404);

        const created = await server.request('/api/wallets', {
          method: 'POST',
          body: {
            name: 'PartialWallet',
            color: '#ff0000',
            icon: 'landmark',
            initial_balance: 1234,
            exclude_from_total: 0,
          },
        });
        assert.equal(created.status, 201);
        const walletId = created.body.id;

        const updated = await server.request(`/api/wallets/${walletId}`, {
          method: 'PUT',
          body: { color: '#123456' },
        });
        assert.equal(updated.status, 200);
        assert.equal(updated.body.name, 'PartialWallet');
        assert.equal(updated.body.icon, 'landmark');
        assert.equal(updated.body.initial_balance, 1234);
        assert.equal(updated.body.exclude_from_total, 0);
        assert.equal(updated.body.color, '#123456');

        const list = await server.request('/api/wallets');
        const found = list.body.find((w) => w.id === walletId);
        assert.ok(found);
        assert.equal(found.name, 'PartialWallet');
        assert.equal(found.initial_balance, 1234);
        assert.equal(found.color, '#123456');
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F2-04: DELETE /api/wallets/:id returns 404 on missing ID and 409 when referenced by transactions', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const missing = await server.request('/api/wallets/999999', { method: 'DELETE' });
        assertErrorShape(missing, 404);

        const wallets = await server.request('/api/wallets');
        assert.equal(wallets.status, 200);
        const upi = wallets.body.find((w) => w.name === 'UPI');
        assert.ok(upi, 'Seeded UPI wallet must exist');

        const delUpi = await server.request(`/api/wallets/${upi.id}`, { method: 'DELETE' });
        assertErrorShape(delUpi, 409);

        const after = await server.request('/api/wallets');
        assert.ok(after.body.some((w) => w.id === upi.id), 'Referenced UPI wallet must remain');
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F2-05: exclude_from_total=1 wallet computes own current_balance but is excluded from /api/summary netBalance', async () => {
      const server = await startTestServer({ seed: false });
      try {
        await ensureWallet(server, { name: 'UPI', initial_balance: 1000, exclude_from_total: 0 });
        await ensureWallet(server, { name: 'Hidden', initial_balance: 5000, exclude_from_total: 1 });
        await ensureCategory(server, { name: 'Food', type: 'Expense' });

        const txnRes = await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Expense', category: 'Food', amount: 200, wallet: 'Hidden', memo: 'secret' },
        });
        assert.equal(txnRes.status, 201);

        const wallets = await server.request('/api/wallets');
        assert.equal(wallets.status, 200);
        const hidden = wallets.body.find((w) => w.name === 'Hidden');
        const upi = wallets.body.find((w) => w.name === 'UPI');
        assert.equal(hidden.current_balance, 4800);
        assert.equal(upi.current_balance, 1000);

        const summary = await server.request('/api/summary');
        assert.equal(summary.status, 200);
        assert.equal(summary.body.netBalance, 1000);
      } finally {
        await server.cleanup();
      }
    });
  });

  // ── F3: Wallet-to-Wallet Transfers ─────────────────────────────────────────
  describe('F3: Wallet-to-Wallet Transfer Boundaries', () => {
    it('T2-F3-01: rejects same-wallet transfer with 400 { error, code }', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const res = await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Transfer', amount: 100, wallet: 'UPI', transfer_wallet: 'UPI' },
        });
        assertErrorShape(res, 400);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F3-02: rejects transfer with missing or empty destination wallet with 400', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const r1 = await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Transfer', amount: 100, wallet: 'UPI', transfer_wallet: '' },
        });
        assertErrorShape(r1, 400);

        const r2 = await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Transfer', amount: 100, wallet: 'UPI' },
        });
        assertErrorShape(r2, 400);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F3-03: rejects transfer with unknown source or destination wallet without inserting row', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const before = await server.request('/api/health');

        const r1 = await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Transfer', amount: 100, wallet: 'UPI', transfer_wallet: 'NoSuchWallet' },
        });
        assertErrorShape(r1, [400, 404]);

        const r2 = await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Transfer', amount: 100, wallet: 'NoSuchWallet', transfer_wallet: 'UPI' },
        });
        assertErrorShape(r2, [400, 404]);

        const after = await server.request('/api/health');
        assert.equal(after.body.transactions, before.body.transactions);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F3-04: rejects invalid PUT update on an existing transfer and leaves original transfer intact', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const created = await server.request('/api/transactions', {
          method: 'POST',
          body: {
            type: 'Transfer',
            amount: 300,
            wallet: 'Bank Account',
            transfer_wallet: 'UPI',
            memo: 'valid-xfer-put',
          },
        });
        assert.equal(created.status, 201);
        const id = created.body.id;

        const sameWallet = await server.request(`/api/transactions/${id}`, {
          method: 'PUT',
          body: { wallet: 'UPI', transfer_wallet: 'UPI' },
        });
        assertErrorShape(sameWallet, 400);

        const zeroAmt = await server.request(`/api/transactions/${id}`, {
          method: 'PUT',
          body: { amount: 0 },
        });
        assertErrorShape(zeroAmt, 400);

        const missingDest = await server.request(`/api/transactions/${id}`, {
          method: 'PUT',
          body: { transfer_wallet: '' },
        });
        assertErrorShape(missingDest, 400);

        const check = await server.request('/api/transactions?search=valid-xfer-put');
        const row = check.body.transactions.find((t) => t.id === id);
        assert.ok(row);
        assert.equal(row.amount, 300);
        assert.equal(row.wallet, 'Bank Account');
        assert.equal(row.transfer_wallet, 'UPI');
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F3-05: transfer causing negative source balance preserves total netBalance invariance', async () => {
      const server = await startTestServer({ seed: false });
      try {
        await ensureWallet(server, { name: 'UPI', initial_balance: 100 });
        await ensureWallet(server, { name: 'Cash', initial_balance: 100 });

        const xfer = await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Transfer', amount: 250, wallet: 'UPI', transfer_wallet: 'Cash', memo: 'overdraft-xfer' },
        });
        assert.equal(xfer.status, 201);

        const wallets = await server.request('/api/wallets');
        const upi = wallets.body.find((w) => w.name === 'UPI');
        const cash = wallets.body.find((w) => w.name === 'Cash');
        assert.equal(upi.current_balance, -150);
        assert.equal(cash.current_balance, 350);

        const summary = await server.request('/api/summary');
        assert.equal(summary.status, 200);
        assert.equal(summary.body.totalIncome, 0);
        assert.equal(summary.body.totalExpense, 0);
        assert.equal(summary.body.netBalance, 200);
      } finally {
        await server.cleanup();
      }
    });
  });

  // ── F4: Analytics & Charts ─────────────────────────────────────────────────
  describe('F4: Analytics & Charts Boundaries', () => {
    it('T2-F4-01: GET /api/summary on empty DB (seed:false) returns zeroed totals and empty arrays', async () => {
      const server = await startTestServer({ seed: false });
      try {
        const res = await server.request('/api/summary');
        assert.equal(res.status, 200);
        assert.equal(res.body.totalIncome, 0);
        assert.equal(res.body.totalExpense, 0);
        assert.equal(res.body.netBalance, 0);
        assert.deepEqual(res.body.byCategory, []);
        assert.deepEqual(res.body.monthlyTrend, []);
        assert.equal(res.body.debts.lentPending, 0);
        assert.equal(res.body.debts.borrowedPending, 0);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F4-02: GET /api/summary handles inverted or empty date windows cleanly without 500', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const inverted = await server.request('/api/summary?from=2026-12-01&to=2026-01-01');
        assert.notEqual(inverted.status, 500);
        if (inverted.status === 200) {
          assert.equal(inverted.body.totalIncome, 0);
          assert.equal(inverted.body.totalExpense, 0);
        } else {
          assertErrorShape(inverted, 400);
        }

        const future = await server.request('/api/summary?from=2099-01-01&to=2099-01-31');
        assert.equal(future.status, 200);
        assert.equal(future.body.totalIncome, 0);
        assert.equal(future.body.totalExpense, 0);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F4-03: transfers are excluded from totalIncome, totalExpense, and byCategory', async () => {
      const server = await startTestServer({ seed: false });
      try {
        await ensureWallet(server, { name: 'UPI', initial_balance: 0 });
        await ensureWallet(server, { name: 'Cash', initial_balance: 0 });
        await ensureCategory(server, { name: 'Work', type: 'Income' });
        await ensureCategory(server, { name: 'Food', type: 'Expense' });

        await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Income', category: 'Work', amount: 1000, wallet: 'UPI' },
        });
        await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Expense', category: 'Food', amount: 300, wallet: 'UPI' },
        });
        await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Transfer', amount: 500, wallet: 'UPI', transfer_wallet: 'Cash' },
        });

        const summary = await server.request('/api/summary');
        assert.equal(summary.status, 200);
        assert.equal(summary.body.totalIncome, 1000);
        assert.equal(summary.body.totalExpense, 300);
        assert.equal(summary.body.netBalance, 700);
        assert.ok(!summary.body.byCategory.some((c) => c.category === 'Transfer'));
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F4-04: excluded wallet transactions are omitted from summary netBalance', async () => {
      const server = await startTestServer({ seed: false });
      try {
        await ensureWallet(server, { name: 'Main', initial_balance: 0, exclude_from_total: 0 });
        await ensureWallet(server, { name: 'Secret', initial_balance: 0, exclude_from_total: 1 });
        await ensureCategory(server, { name: 'Work', type: 'Income' });
        await ensureCategory(server, { name: 'Food', type: 'Expense' });

        await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Income', category: 'Work', amount: 9000, wallet: 'Secret' },
        });
        await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Expense', category: 'Food', amount: 1000, wallet: 'Secret' },
        });
        await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Income', category: 'Work', amount: 500, wallet: 'Main' },
        });

        const summary = await server.request('/api/summary');
        assert.equal(summary.status, 200);
        assert.equal(summary.body.netBalance, 500);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F4-05: summary totals avoid IEEE-754 floating-point drift (10.1 + 20.2 === 30.3)', async () => {
      const server = await startTestServer({ seed: false });
      try {
        await ensureWallet(server, { name: 'UPI', initial_balance: 0 });
        await ensureCategory(server, { name: 'Food', type: 'Expense' });
        await ensureCategory(server, { name: 'Work', type: 'Income' });

        await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Expense', category: 'Food', amount: 10.1, wallet: 'UPI' },
        });
        await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Expense', category: 'Food', amount: 20.2, wallet: 'UPI' },
        });
        await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Income', category: 'Work', amount: 50.3, wallet: 'UPI' },
        });

        const summary = await server.request('/api/summary');
        assert.equal(summary.status, 200);
        assert.equal(summary.body.totalExpense, 30.3);
        assert.equal(summary.body.totalIncome, 50.3);
        assert.equal(summary.body.netBalance, 20);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F4-06: /api/summary returns >6 expense categories and served charts.js groups beyond top 6 into Other', async () => {
      const server = await startTestServer({ seed: false });
      try {
        await ensureWallet(server, { name: 'UPI', initial_balance: 0 });
        const cats = ['Cat1', 'Cat2', 'Cat3', 'Cat4', 'Cat5', 'Cat6', 'Cat7', 'Cat8'];
        for (let i = 0; i < cats.length; i++) {
          await ensureCategory(server, { name: cats[i], type: 'Expense' });
          const txRes = await server.request('/api/transactions', {
            method: 'POST',
            body: { type: 'Expense', category: cats[i], amount: (8 - i) * 100, wallet: 'UPI' },
          });
          assert.equal(txRes.status, 201);
        }

        const summary = await server.request('/api/summary');
        assert.equal(summary.status, 200);
        assert.equal(summary.body.byCategory.length, 8);

        // Inspect served charts.js over HTTP
        const chartsRes = await server.rawRequest('/assets/js/charts.js');
        assert.equal(chartsRes.status, 200, 'Expected M2 charts module at /assets/js/charts.js');
        assert.match(chartsRes.text, /CAT_COLORS/, 'charts.js must define/use CAT_COLORS');
        assert.match(chartsRes.text, /['"`]Other['"`]/, 'charts.js must aggregate overflow categories into Other');
        assert.match(chartsRes.text, /6/, 'charts.js must slice/group top 6 categories');
      } finally {
        await server.cleanup();
      }
    });
  });

  // ── F5: History & Search ───────────────────────────────────────────────────
  describe('F5: History & Search Boundaries', () => {
    it('T2-F5-01: escapes SQL LIKE wildcards (% and _) in search query', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const pctRes = await server.request('/api/transactions?search=%25');
        assert.equal(pctRes.status, 200);
        assert.equal(pctRes.body.total, 0);
        assert.deepEqual(pctRes.body.transactions, []);

        const underRes = await server.request('/api/transactions?search=_');
        assert.equal(underRes.status, 200);
        assert.equal(underRes.body.total, 0);
        assert.deepEqual(underRes.body.transactions, []);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F5-02: non-matching search returns empty array and total=0', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const res = await server.request('/api/transactions?search=__NO_MATCH_999__');
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.transactions, []);
        assert.equal(res.body.total, 0);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F5-03: out-of-range pagination (page=999, offset=5000) returns empty list with accurate total', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const byPage = await server.request('/api/transactions?limit=50&page=999');
        assert.equal(byPage.status, 200);
        assert.deepEqual(byPage.body.transactions, []);
        assert.equal(byPage.body.total, 417);

        const byOffset = await server.request('/api/transactions?limit=50&offset=5000');
        assert.equal(byOffset.status, 200);
        assert.deepEqual(byOffset.body.transactions, []);
        assert.equal(byOffset.body.total, 417);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F5-04: same-day from & to inclusive boundary includes all timestamps on that day', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const res = await server.request('/api/transactions?from=2026-08-06&to=2026-08-06&limit=50');
        assert.equal(res.status, 200);
        // Ground truth CSV has 11 transactions on 06/08/2026 (19:53..19:58)
        assert.equal(res.body.total, 11);
        assert.equal(res.body.transactions.length, 11);
        assert.ok(res.body.transactions.some((t) => t.memo === 'bada pav , dahi bada'));
        for (const t of res.body.transactions) {
          assert.ok(t.date.startsWith('2026-08-06'), `Expected date on 2026-08-06, got ${t.date}`);
        }
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F5-05: wallet filter includes incoming Transfers where wallet matches transfer_wallet', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const xfer = await server.request('/api/transactions', {
          method: 'POST',
          body: {
            type: 'Transfer',
            amount: 300,
            wallet: 'Bank Account',
            transfer_wallet: 'Card',
            memo: 'card-incoming-xfer',
          },
        });
        assert.equal(xfer.status, 201);

        const cardTxns = await server.request('/api/transactions?wallet=Card');
        assert.equal(cardTxns.status, 200);
        assert.ok(
          cardTxns.body.transactions.some((t) => t.id === xfer.body.id && t.transfer_wallet === 'Card'),
          'Filtering by destination wallet Card must include incoming Transfer'
        );
      } finally {
        await server.cleanup();
      }
    });
  });

  // ── F6: CSV Import & Export ────────────────────────────────────────────────
  describe('F6: CSV Import & Export Boundaries', () => {
    it('T2-F6-01: RFC-4180 empty memo row preserves empty string on import and "" on export', async () => {
      const server = await startTestServer({ seed: false });
      try {
        const csv = [
          '"Date","Type","Category","Amount","Currency","Memo","Wallet"',
          '"06/01/2026, 15:06","Expense","College","-50.00","INR","","UPI"',
        ].join('\n');

        const imp = await server.request('/api/import/csv', {
          method: 'POST',
          body: { csv },
        });
        assert.ok([200, 201].includes(imp.status));
        assert.equal(imp.body.imported, 1);
        assert.equal(imp.body.skipped, 0);

        const list = await server.request('/api/transactions');
        assert.equal(list.body.transactions.length, 1);
        assert.equal(list.body.transactions[0].memo, '');

        const exp = await server.rawRequest('/api/export/csv');
        assert.equal(exp.status, 200);
        assert.ok(
          exp.text.includes('"Expense","College","-50.00","INR","","UPI"'),
          `Expected empty memo serialized as "", got:\n${exp.text}`
        );
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F6-02: RFC-4180 embedded commas and escaped quotes ("") round-trip intact', async () => {
      const server = await startTestServer({ seed: false });
      try {
        const csv = [
          '"Date","Type","Category","Amount","Currency","Memo","Wallet"',
          '"06/08/2026, 19:56","Expense","Food","-190.00","INR","bada ""special"" pav , dahi bada","Cash"',
        ].join('\n');

        const imp = await server.request('/api/import/csv', {
          method: 'POST',
          body: { csv },
        });
        assert.ok([200, 201].includes(imp.status));
        assert.equal(imp.body.imported, 1);

        const list = await server.request('/api/transactions');
        assert.equal(list.body.transactions[0].memo, 'bada "special" pav , dahi bada');

        const exp = await server.rawRequest('/api/export/csv');
        assert.equal(exp.status, 200);
        assert.ok(
          exp.text.includes('"bada ""special"" pav , dahi bada"'),
          `Expected RFC-4180 escaped quotes in export:\n${exp.text}`
        );
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F6-03: tolerates UTF-8 BOM, CRLF (\\r\\n) line endings, and 4-byte UTF-8 emojis', async () => {
      const server = await startTestServer({ seed: false });
      try {
        const csvWithBomAndCrlf =
          '\uFEFF' +
          [
            '"Date","Type","Category","Amount","Currency","Memo","Wallet"',
            '"03/09/2026, 15:00","Expense","Food","-40.00","INR","banana 🍌 fruit","UPI"',
            '"23/06/2026, 18:10","Expense","Personal","-250.00","INR","meesho birthday 🎊","Cash"',
          ].join('\r\n');

        const imp = await server.request('/api/import/csv', {
          method: 'POST',
          body: { csv: csvWithBomAndCrlf },
        });
        assert.ok([200, 201].includes(imp.status));
        assert.equal(imp.body.imported, 2);
        assert.equal(imp.body.skipped, 0);

        const list = await server.request('/api/transactions');
        const memos = list.body.transactions.map((t) => t.memo);
        assert.ok(memos.includes('banana 🍌 fruit'));
        assert.ok(memos.includes('meesho birthday 🎊'));
        for (const t of list.body.transactions) {
          assert.ok(!t.date.includes('\uFEFF'), 'BOM must be stripped before date parsing');
        }
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F6-04: rejects empty CSV payload with 400 and skips malformed rows while importing valid ones', async () => {
      const server = await startTestServer({ seed: false });
      try {
        const emptyRes = await server.request('/api/import/csv', {
          method: 'POST',
          body: { csv: '' },
        });
        assertErrorShape(emptyRes, 400);

        const blankRes = await server.request('/api/import/csv', {
          method: 'POST',
          body: { csv: '   \n  ' },
        });
        assertErrorShape(blankRes, 400);

        const mixedCsv = [
          '"Date","Type","Category","Amount","Currency","Memo","Wallet"',
          '"10/11/2026, 10:00","Expense","Food","-75.00","INR","valid row","UPI"',
          '"only,two,cols"',
          '"11/11/2026, 10:00","Expense","Food","not-a-number","INR","bad amt","UPI"',
        ].join('\n');

        const mixedRes = await server.request('/api/import/csv', {
          method: 'POST',
          body: { csv: mixedCsv },
        });
        assert.ok([200, 201].includes(mixedRes.status));
        assert.equal(mixedRes.body.imported, 1);
        assert.equal(mixedRes.body.skipped, 2);
        assert.ok(Array.isArray(mixedRes.body.errors) && mixedRes.body.errors.length === 2);

        const list = await server.request('/api/transactions');
        assert.equal(list.body.total, 1);
        assert.equal(list.body.transactions[0].memo, 'valid row');
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F6-05: CSV import auto-creates missing wallet & category; empty filtered export returns header-only CSV', async () => {
      const server = await startTestServer({ seed: false });
      try {
        const csv = [
          '"Date","Type","Category","Amount","Currency","Memo","Wallet"',
          '"12/11/2026, 11:30","Expense","Gadgets","-999.00","INR","earbuds","Paytm"',
        ].join('\n');

        const imp = await server.request('/api/import/csv', {
          method: 'POST',
          body: { csv },
        });
        assert.ok([200, 201].includes(imp.status));
        assert.equal(imp.body.imported, 1);

        const wallets = await server.request('/api/wallets');
        const paytm = wallets.body.find((w) => w.name === 'Paytm');
        assert.ok(paytm, 'Paytm wallet should be auto-created on import');
        assert.equal(paytm.current_balance, -999);

        const categories = await server.request('/api/categories');
        assert.ok(
          categories.body.some((c) => c.name === 'Gadgets'),
          'Gadgets category should be auto-created on import'
        );

        const emptyExp = await server.rawRequest('/api/export/csv?search=__NO_MATCH_ANYWHERE__');
        assert.equal(emptyExp.status, 200);
        assert.match(emptyExp.headers.get('content-type') || '', /text\/csv/i);
        const lines = emptyExp.text.trim().split(/\r?\n/);
        assert.equal(lines.length, 1);
        assert.equal(lines[0], '"Date","Type","Category","Amount","Currency","Memo","Wallet"');
      } finally {
        await server.cleanup();
      }
    });
  });
});
