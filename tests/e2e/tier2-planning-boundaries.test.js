import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, assertErrorShape } from './helpers/testServer.js';
import { loadCalculatorDriver } from './helpers/calcDriver.js';

/**
 * Ensure a wallet exists on a clean (seed:false) server.
 */
async function ensureWallet(server, { name, color = '#8b5cf6', icon = 'wallet', initial_balance = 0, exclude_from_total = 0 }) {
  const listRes = await server.request('/api/wallets');
  assert.equal(listRes.status, 200);
  const existing = listRes.body.find((w) => w.name === name);
  if (existing) return existing;
  const postRes = await server.request('/api/wallets', {
    method: 'POST',
    body: { name, color, icon, initial_balance, exclude_from_total },
  });
  assert.equal(postRes.status, 201);
  return postRes.body;
}

/**
 * Ensure a category exists on a clean (seed:false) server.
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
async function fetchFrontendJsBundle(server, candidates = ['/assets/js/app.js', '/assets/js/modals.js', '/assets/js/state.js', '/assets/js/api.js']) {
  const files = {};
  for (const urlPath of candidates) {
    const res = await server.rawRequest(urlPath);
    if (res.status === 200) {
      files[urlPath] = res.text;
    }
  }
  return files;
}

describe('Tier 2B: Planning & Tools Boundary & Corner Cases (F7–F12)', () => {
  // ── F7: Monthly Category Budgets ───────────────────────────────────────────
  describe('F7: Monthly Category Budgets Boundaries', () => {
    it('T2-F7-01: rejects invalid budget limit (<= 0, NaN) or missing category with 400', async () => {
      const server = await startTestServer({ seed: true });
      try {
        for (const payload of [
          { category: 'Food', monthly_limit: 0 },
          { category: 'Food', monthly_limit: -500 },
          { category: 'Food', monthly_limit: 'abc' },
          { monthly_limit: 1000 },
        ]) {
          const res = await server.request('/api/budgets', { method: 'POST', body: payload });
          assertErrorShape(res, 400);
        }
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F7-02: rejects Income categories for budgets with 400 while allowing Overall', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const workRes = await server.request('/api/budgets', {
          method: 'POST',
          body: { category: 'Work', monthly_limit: 5000 },
        });
        assertErrorShape(workRes, 400);

        const retRes = await server.request('/api/budgets', {
          method: 'POST',
          body: { category: 'Return', monthly_limit: 5000 },
        });
        assertErrorShape(retRes, 400);

        const overallRes = await server.request('/api/budgets', {
          method: 'POST',
          body: { category: 'Overall', monthly_limit: 5000 },
        });
        assert.equal(overallRes.status, 201);
        assert.equal(overallRes.body.category, 'Overall');
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F7-03: enforces exact [monthStart, nextMonthStart) bounds relative to current month', async () => {
      const server = await startTestServer({ seed: false });
      try {
        await ensureWallet(server, { name: 'UPI', initial_balance: 0 });
        await ensureCategory(server, { name: 'Food', type: 'Expense' });

        const budgetRes = await server.request('/api/budgets', {
          method: 'POST',
          body: { category: 'Food', monthly_limit: 1000 },
        });
        assert.equal(budgetRes.status, 201);

        const now = new Date();
        const year = now.getFullYear();
        const monthIdx = now.getMonth();
        const monthStartMs = Date.UTC(year, monthIdx, 1, 0, 0, 0, 0);
        const nextMonthStartMs = Date.UTC(year, monthIdx + 1, 1, 0, 0, 0, 0);

        const prevMonthLastMs = new Date(monthStartMs - 1).toISOString();
        const monthStartIso = new Date(monthStartMs).toISOString();
        const currMonthLastMs = new Date(nextMonthStartMs - 1).toISOString();
        const nextMonthStartIso = new Date(nextMonthStartMs).toISOString();

        const points = [
          { date: prevMonthLastMs, amount: 200, memo: 'prev-month-edge' },
          { date: monthStartIso, amount: 300, memo: 'curr-month-start' },
          { date: currMonthLastMs, amount: 400, memo: 'curr-month-end' },
          { date: nextMonthStartIso, amount: 500, memo: 'next-month-start' },
        ];

        for (const p of points) {
          const tx = await server.request('/api/transactions', {
            method: 'POST',
            body: { type: 'Expense', category: 'Food', amount: p.amount, wallet: 'UPI', date: p.date, memo: p.memo },
          });
          assert.equal(tx.status, 201);
        }

        const budgets = await server.request('/api/budgets');
        assert.equal(budgets.status, 200);
        const foodBudget = budgets.body.find((b) => b.category === 'Food');
        assert.ok(foodBudget);
        assert.equal(foodBudget.spent, 700, 'Only transactions in [monthStart, nextMonthStart) should count');
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F7-04: over-budget spending clamps remaining to 0 and reports percentage > 100', async () => {
      const server = await startTestServer({ seed: false });
      try {
        await ensureWallet(server, { name: 'UPI', initial_balance: 0 });
        await ensureCategory(server, { name: 'Food', type: 'Expense' });

        await server.request('/api/budgets', {
          method: 'POST',
          body: { category: 'Food', monthly_limit: 1000 },
        });
        await server.request('/api/transactions', {
          method: 'POST',
          body: {
            type: 'Expense',
            category: 'Food',
            amount: 1500,
            wallet: 'UPI',
            date: new Date().toISOString(),
            memo: 'over-budget',
          },
        });

        const budgets = await server.request('/api/budgets');
        const food = budgets.body.find((b) => b.category === 'Food');
        assert.ok(food);
        assert.equal(food.spent, 1500);
        assert.equal(food.remaining, 0);
        assert.equal(food.percentage, 150);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F7-05: DELETE /api/budgets/:id on non-existent ID returns 404 { error, code }', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const res = await server.request('/api/budgets/999999', { method: 'DELETE' });
        assertErrorShape(res, 404);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F7-06: Income and Transfer transactions do not count toward Overall budget spent', async () => {
      const server = await startTestServer({ seed: false });
      try {
        await ensureWallet(server, { name: 'UPI', initial_balance: 0 });
        await ensureWallet(server, { name: 'Cash', initial_balance: 0 });
        await ensureCategory(server, { name: 'Work', type: 'Income' });
        await ensureCategory(server, { name: 'Food', type: 'Expense' });

        await server.request('/api/budgets', {
          method: 'POST',
          body: { category: 'Overall', monthly_limit: 5000 },
        });

        const nowIso = new Date().toISOString();
        await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Income', category: 'Work', amount: 4000, wallet: 'UPI', date: nowIso },
        });
        await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Transfer', amount: 1000, wallet: 'UPI', transfer_wallet: 'Cash', date: nowIso },
        });
        await server.request('/api/transactions', {
          method: 'POST',
          body: { type: 'Expense', category: 'Food', amount: 250, wallet: 'UPI', date: nowIso },
        });

        const budgets = await server.request('/api/budgets');
        const overall = budgets.body.find((b) => b.category === 'Overall');
        assert.ok(overall);
        assert.equal(overall.spent, 250);
      } finally {
        await server.cleanup();
      }
    });
  });

  // ── F8: Recurring Transactions ─────────────────────────────────────────────
  describe('F8: Recurring Transactions Boundaries', () => {
    it('T2-F8-01: rejects invalid recurring payloads with 400 { error, code }', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const badPayloads = [
          { name: 'BadFreq', type: 'Expense', category: 'Bills', amount: 100, wallet: 'UPI', frequency: 'hourly', next_run_date: '2026-12-01' },
          { name: 'BadType', type: 'Transfer', category: 'Bills', amount: 100, wallet: 'UPI', frequency: 'monthly', next_run_date: '2026-12-01' },
          { name: 'ZeroAmt', type: 'Expense', category: 'Bills', amount: 0, wallet: 'UPI', frequency: 'monthly', next_run_date: '2026-12-01' },
          { name: 'NegAmt', type: 'Expense', category: 'Bills', amount: -10, wallet: 'UPI', frequency: 'monthly', next_run_date: '2026-12-01' },
          { type: 'Expense', category: 'Bills', amount: 100, wallet: 'UPI', frequency: 'monthly', next_run_date: '2026-12-01' },
        ];
        for (const payload of badPayloads) {
          const res = await server.request('/api/recurring', { method: 'POST', body: payload });
          assertErrorShape(res, 400);
        }
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F8-02: clamps non-leap month-end recurring rollover (2026-01-31 -> 2026-02-28)', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const created = await server.request('/api/recurring', {
          method: 'POST',
          body: {
            name: 'MonthEndRent',
            type: 'Expense',
            category: 'Rent',
            amount: 5000,
            wallet: 'UPI',
            frequency: 'monthly',
            next_run_date: '2026-01-31',
          },
        });
        assert.equal(created.status, 201);

        const execRes = await server.request(`/api/recurring/${created.body.id}/execute`, { method: 'POST' });
        assert.equal(execRes.status, 200);
        assert.equal(execRes.body.recurring.next_run_date, '2026-02-28');
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F8-03: handles leap-year month-end (2024-01-31 -> 2024-02-29) and yearly rollover (2024-02-29 -> 2025-02-28)', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const monthly = await server.request('/api/recurring', {
          method: 'POST',
          body: {
            name: 'LeapMonth',
            type: 'Expense',
            category: 'Bills',
            amount: 100,
            wallet: 'UPI',
            frequency: 'monthly',
            next_run_date: '2024-01-31',
          },
        });
        assert.equal(monthly.status, 201);
        const execMonth = await server.request(`/api/recurring/${monthly.body.id}/execute`, { method: 'POST' });
        assert.equal(execMonth.status, 200);
        assert.equal(execMonth.body.recurring.next_run_date, '2024-02-29');

        const yearly = await server.request('/api/recurring', {
          method: 'POST',
          body: {
            name: 'LeapYear',
            type: 'Expense',
            category: 'Bills',
            amount: 1200,
            wallet: 'UPI',
            frequency: 'yearly',
            next_run_date: '2024-02-29',
          },
        });
        assert.equal(yearly.status, 201);
        const execYear = await server.request(`/api/recurring/${yearly.body.id}/execute`, { method: 'POST' });
        assert.equal(execYear.status, 200);
        assert.equal(execYear.body.recurring.next_run_date, '2025-02-28');
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F8-04: returns 404 { error, code } for missing ID on recurring execute, toggle, and delete', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const execRes = await server.request('/api/recurring/999999/execute', { method: 'POST' });
        assertErrorShape(execRes, 404);

        const toggleRes = await server.request('/api/recurring/999999/toggle', {
          method: 'PUT',
          body: { active: 0 },
        });
        assertErrorShape(toggleRes, 404);

        const delRes = await server.request('/api/recurring/999999', { method: 'DELETE' });
        assertErrorShape(delRes, 404);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F8-05: toggling recurring item persists active=0 and restores active=1', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const created = await server.request('/api/recurring', {
          method: 'POST',
          body: {
            name: 'ToggleItem',
            type: 'Expense',
            category: 'Bills',
            amount: 299,
            wallet: 'UPI',
            frequency: 'monthly',
            next_run_date: '2026-12-01',
          },
        });
        assert.equal(created.status, 201);
        const id = created.body.id;

        const pauseRes = await server.request(`/api/recurring/${id}/toggle`, {
          method: 'PUT',
          body: { active: false },
        });
        assert.equal(pauseRes.status, 200);
        assert.equal(pauseRes.body.active, 0);

        const listPaused = await server.request('/api/recurring');
        assert.equal(listPaused.body.find((r) => r.id === id).active, 0);

        const resumeRes = await server.request(`/api/recurring/${id}/toggle`, {
          method: 'PUT',
          body: { active: true },
        });
        assert.equal(resumeRes.status, 200);
        assert.equal(resumeRes.body.active, 1);

        const listResumed = await server.request('/api/recurring');
        assert.equal(listResumed.body.find((r) => r.id === id).active, 1);
      } finally {
        await server.cleanup();
      }
    });
  });

  // ── F9: Debts & Loans Tracker ──────────────────────────────────────────────
  describe('F9: Debts & Loans Tracker Boundaries', () => {
    it('T2-F9-01: rejects invalid debt creation (missing person, invalid type, amount <= 0) with 400', async () => {
      const server = await startTestServer({ seed: true });
      try {
        for (const payload of [
          { person: '', type: 'Lent', amount: 100 },
          { person: '   ', type: 'Lent', amount: 100 },
          { person: 'Alex', type: 'Other', amount: 100 },
          { person: 'Alex', type: 'Lent', amount: 0 },
          { person: 'Alex', type: 'Borrowed', amount: -50 },
        ]) {
          const res = await server.request('/api/debts', { method: 'POST', body: payload });
          assertErrorShape(res, 400);
        }
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F9-02: rejects debt payment <= 0 or NaN with 400 and leaves paid_amount=0, status=Pending', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const created = await server.request('/api/debts', {
          method: 'POST',
          body: { person: 'Dev', type: 'Lent', amount: 500 },
        });
        assert.equal(created.status, 201);
        const id = created.body.id;

        for (const badPay of [0, -100, 'abc']) {
          const res = await server.request(`/api/debts/${id}/pay`, {
            method: 'POST',
            body: { amount: badPay },
          });
          assertErrorShape(res, 400);
        }

        const list = await server.request('/api/debts');
        const debt = list.body.find((d) => d.id === id);
        assert.ok(debt);
        assert.equal(debt.paid_amount, 0);
        assert.equal(debt.status, 'Pending');
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F9-03: clamps debt overpayment to debt.amount and sets status=Settled', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const created = await server.request('/api/debts', {
          method: 'POST',
          body: { person: 'Sam', type: 'Borrowed', amount: 1000 },
        });
        assert.equal(created.status, 201);
        const id = created.body.id;

        const payRes = await server.request(`/api/debts/${id}/pay`, {
          method: 'POST',
          body: { amount: 1500 },
        });
        assert.equal(payRes.status, 200);
        assert.equal(payRes.body.paid_amount, 1000);
        assert.equal(payRes.body.status, 'Settled');
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F9-04: returns 404 { error, code } for missing ID on debt pay and delete', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const payRes = await server.request('/api/debts/999999/pay', {
          method: 'POST',
          body: { amount: 50 },
        });
        assertErrorShape(payRes, 404);

        const delRes = await server.request('/api/debts/999999', { method: 'DELETE' });
        assertErrorShape(delRes, 404);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F9-05: settled debt contributes 0 to summary.debts and further pay never exceeds amount', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const created = await server.request('/api/debts', {
          method: 'POST',
          body: { person: 'Kiran', type: 'Lent', amount: 1000 },
        });
        assert.equal(created.status, 201);
        const id = created.body.id;

        const settleRes = await server.request(`/api/debts/${id}/pay`, {
          method: 'POST',
          body: { amount: 1000 },
        });
        assert.equal(settleRes.status, 200);
        assert.equal(settleRes.body.status, 'Settled');

        const summary = await server.request('/api/summary');
        assert.equal(summary.status, 200);
        assert.equal(summary.body.debts.lentPending, 0);

        const extraPay = await server.request(`/api/debts/${id}/pay`, {
          method: 'POST',
          body: { amount: 50 },
        });
        if (extraPay.status === 200) {
          assert.equal(extraPay.body.paid_amount, 1000);
          assert.equal(extraPay.body.status, 'Settled');
        } else {
          assertErrorShape(extraPay, [400, 409]);
        }
      } finally {
        await server.cleanup();
      }
    });
  });

  // ── F10: Savings Goals ─────────────────────────────────────────────────────
  describe('F10: Savings Goals Boundaries', () => {
    it('T2-F10-01: rejects invalid goal creation (empty name, target_amount <= 0, saved_amount < 0) with 400', async () => {
      const server = await startTestServer({ seed: true });
      try {
        for (const payload of [
          { name: '', target_amount: 1000 },
          { name: '   ', target_amount: 1000 },
          { name: 'Car', target_amount: 0 },
          { name: 'Car', target_amount: -100 },
          { name: 'Car', target_amount: 1000, saved_amount: -50 },
        ]) {
          const res = await server.request('/api/goals', { method: 'POST', body: payload });
          assertErrorShape(res, 400);
        }
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F10-02: rejects goal add-funds <= 0 or NaN with 400 and preserves saved_amount', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const created = await server.request('/api/goals', {
          method: 'POST',
          body: { name: 'Phone', target_amount: 20000, saved_amount: 100 },
        });
        assert.equal(created.status, 201);
        const id = created.body.id;

        for (const badAmt of [0, -50, 'x']) {
          const res = await server.request(`/api/goals/${id}/add-funds`, {
            method: 'POST',
            body: { amount: badAmt },
          });
          assertErrorShape(res, 400);
        }

        const list = await server.request('/api/goals');
        const phone = list.body.find((g) => g.id === id);
        assert.ok(phone);
        assert.equal(phone.saved_amount, 100);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F10-03: returns 404 { error, code } for missing ID on goal add-funds and delete', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const addRes = await server.request('/api/goals/999999/add-funds', {
          method: 'POST',
          body: { amount: 100 },
        });
        assertErrorShape(addRes, 404);

        const delRes = await server.request('/api/goals/999999', { method: 'DELETE' });
        assertErrorShape(delRes, 404);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F10-04: over-funded goal preserves saved_amount and caps percentage at 100', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const created = await server.request('/api/goals', {
          method: 'POST',
          body: { name: 'Watch', target_amount: 1000, saved_amount: 500 },
        });
        assert.equal(created.status, 201);
        const id = created.body.id;

        const addRes = await server.request(`/api/goals/${id}/add-funds`, {
          method: 'POST',
          body: { amount: 800 },
        });
        assert.equal(addRes.status, 200);

        const list = await server.request('/api/goals');
        const watch = list.body.find((g) => g.id === id);
        assert.ok(watch);
        assert.equal(watch.saved_amount, 1300);
        assert.equal(watch.percentage, 100);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F10-05: assigns default Unsplash cover image_url when omitted on goal creation', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const created = await server.request('/api/goals', {
          method: 'POST',
          body: { name: 'Bike', target_amount: 60000 },
        });
        assert.equal(created.status, 201);
        assert.equal(typeof created.body.image_url, 'string');
        assert.ok(
          created.body.image_url.startsWith('https://images.unsplash.com/'),
          `Expected Unsplash fallback URL, got: ${created.body.image_url}`
        );
      } finally {
        await server.cleanup();
      }
    });
  });

  // ── F11: Quick Transaction Templates ───────────────────────────────────────
  describe('F11: Quick Transaction Templates Boundaries', () => {
    it('T2-F11-01: rejects invalid template creation (missing name, invalid type, amount <= 0) with 400', async () => {
      const server = await startTestServer({ seed: true });
      try {
        for (const payload of [
          { name: '', type: 'Expense', category: 'Food', amount: 10, wallet: 'UPI' },
          { name: 'X', type: 'Transfer', category: 'Food', amount: 10, wallet: 'UPI' },
          { name: 'X', type: 'Expense', category: 'Food', amount: 0, wallet: 'UPI' },
          { name: 'X', type: 'Expense', category: 'Food', amount: -20, wallet: 'UPI' },
        ]) {
          const res = await server.request('/api/templates', { method: 'POST', body: payload });
          assertErrorShape(res, 400);
        }
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F11-02: DELETE /api/templates/:id on non-existent ID returns 404 { error, code }', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const res = await server.request('/api/templates/999999', { method: 'DELETE' });
        assertErrorShape(res, 404);
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F11-03: frontend JS uses + sign for Income templates instead of hardcoding -₹', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const appRes = await server.rawRequest('/assets/js/app.js');
        assert.equal(appRes.status, 200, 'Expected M2 frontend JS to be served at /assets/js/app.js');
        const jsFiles = await fetchFrontendJsBundle(server);
        const combinedJs = Object.values(jsFiles).join('\n');

        // Confirm template execution logic handles Income '+' vs Expense '-'
        const hasSignBranch =
          /['"]Income['"]\s*\?\s*['"`]\+['"`]\s*:\s*['"`]-['"`]/.test(combinedJs) ||
          /type\s*===\s*['"]Income['"][\s\S]{0,160}\+/.test(combinedJs);
        assert.ok(hasSignBranch, 'Template execution toast must branch on Income to display + instead of hardcoding -₹');

        // Ensure no unconditional hardcoded '-₹' inside a template execution toast
        const hardcodedMinusInTemplate = /executeTemplate[\s\S]{0,400}showToast\([^)]*-₹(?![^)]*Income)/;
        assert.ok(
          !hardcodedMinusInTemplate.test(combinedJs),
          'executeTemplate must not hardcode -₹ without checking Income type'
        );
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F11-04: deleting a template preserves transactions previously logged from it', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const tplRes = await server.request('/api/templates', {
          method: 'POST',
          body: {
            name: 'Gym Pass',
            type: 'Expense',
            category: 'Personal',
            amount: 300,
            wallet: 'UPI',
            memo: 'tpl-gym-preserved',
          },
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
            memo: tpl.memo,
          },
        });
        assert.equal(txnRes.status, 201);

        const delRes = await server.request(`/api/templates/${tpl.id}`, { method: 'DELETE' });
        assert.equal(delRes.status, 200);

        const list = await server.request('/api/transactions?search=tpl-gym-preserved');
        assert.equal(list.status, 200);
        assert.ok(list.body.transactions.some((t) => t.id === txnRes.body.id && t.amount === 300));
      } finally {
        await server.cleanup();
      }
    });

    it('T2-F11-05: template special chars & emoji store verbatim in API and frontend JS escapes chips before innerHTML', async () => {
      const server = await startTestServer({ seed: true });
      try {
        const specialName = '<b>Tea</b> 🍵';
        const created = await server.request('/api/templates', {
          method: 'POST',
          body: {
            name: specialName,
            type: 'Expense',
            category: 'Food',
            amount: 30,
            wallet: 'Cash',
            memo: 'chai <script>1</script>',
          },
        });
        assert.equal(created.status, 201);
        assert.equal(created.body.name, specialName);

        const appRes = await server.rawRequest('/assets/js/app.js');
        assert.equal(appRes.status, 200, 'Expected M2 frontend JS to be served at /assets/js/app.js');
        const jsFiles = await fetchFrontendJsBundle(server);
        const rawTplNameInterpolation = /\$\{\s*(?:tpl|t|template|item)\.name\s*\}/;
        for (const [filePath, src] of Object.entries(jsFiles)) {
          if (src.includes('innerHTML')) {
            assert.ok(
              !rawTplNameInterpolation.test(src),
              `${filePath} must escape template name before injecting into innerHTML`
            );
          }
        }
      } finally {
        await server.cleanup();
      }
    });
  });

  // ── F12: Built-in In-App Calculator ────────────────────────────────────────
  describe('F12: Built-in In-App Calculator Boundaries', () => {
    it('T2-F12-01: division by zero (100/0 and 0/0) returns 0 safely without Infinity, NaN, or throw', async () => {
      const server = await startTestServer({ seed: false });
      let calc;
      try {
        calc = await loadCalculatorDriver(server);

        calc.setValue('100/0');
        const r1 = calc.evaluate();
        assert.equal(Number(r1), 0);
        assert.ok(Number.isFinite(Number(r1)));

        calc.setValue('0/0');
        const r2 = calc.evaluate();
        assert.equal(Number(r2), 0);
        assert.ok(Number.isFinite(Number(r2)));

        calc.setValue('');
        calc.pressSequence(['1', '0', '0', '/', '0', '=']);
        const disp = calc.getValue();
        assert.ok(!/infinity|nan/i.test(String(disp)), `Display must not show Infinity/NaN, got: ${disp}`);
      } finally {
        calc?.dispose?.();
        await server.cleanup();
      }
    });

    it('T2-F12-02: consecutive operator presses replace previous operator rather than stacking', async () => {
      const server = await startTestServer({ seed: false });
      let calc;
      try {
        calc = await loadCalculatorDriver(server);

        calc.setValue('');
        calc.pressSequence(['5', '+', '-']);
        assert.equal(calc.getValue(), '5-');
        calc.press('2');
        assert.equal(Number(calc.evaluate()), 3);

        calc.setValue('');
        calc.pressSequence(['8', '*', '/']);
        assert.equal(calc.getValue(), '8/');
        calc.press('2');
        assert.equal(Number(calc.evaluate()), 4);
      } finally {
        calc?.dispose?.();
        await server.cleanup();
      }
    });

    it('T2-F12-03: strips trailing operators safely and treats empty or lone dot as 0', async () => {
      const server = await startTestServer({ seed: false });
      let calc;
      try {
        calc = await loadCalculatorDriver(server);

        const cases = [
          ['100+', 100],
          ['50*', 50],
          ['25-', 25],
          ['', 0],
          ['.', 0],
        ];
        for (const [expr, expected] of cases) {
          calc.setValue(expr);
          const result = calc.evaluate();
          assert.equal(Number(result), expected, `Expected "${expr}" to evaluate to ${expected}, got ${result}`);
        }
      } finally {
        calc?.dispose?.();
        await server.cleanup();
      }
    });

    it('T2-F12-04: rejects duplicate decimal point in same operand and sanitizes non-math injection to 0', async () => {
      const server = await startTestServer({ seed: false });
      let calc;
      try {
        calc = await loadCalculatorDriver(server);

        calc.setValue('');
        calc.pressSequence(['1', '2', '.', '3', '.', '4']);
        const val = String(calc.getValue());
        assert.ok(!val.includes('12.3.4'), `Duplicate decimal must be rejected, got "${val}"`);
        assert.equal(val, '12.34');

        calc.setValue('process.exit(1)');
        assert.equal(Number(calc.evaluate()), 0);

        calc.setValue('alert(1)');
        assert.equal(Number(calc.evaluate()), 0);
      } finally {
        calc?.dispose?.();
        await server.cleanup();
      }
    });

    it('T2-F12-05: Backspace (⌫) and Clear (C) handle empty and single-char states cleanly without "undefined"', async () => {
      const server = await startTestServer({ seed: false });
      let calc;
      try {
        calc = await loadCalculatorDriver(server);

        calc.setValue('');
        calc.press('⌫');
        assert.equal(calc.getValue(), '');

        calc.press('9');
        calc.press('⌫');
        calc.press('⌫');
        assert.equal(calc.getValue(), '');
        assert.ok(!String(calc.getValue()).includes('undefined'));

        calc.setValue('123+45');
        calc.press('C');
        assert.equal(calc.getValue(), '');
      } finally {
        calc?.dispose?.();
        await server.cleanup();
      }
    });
  });
});
