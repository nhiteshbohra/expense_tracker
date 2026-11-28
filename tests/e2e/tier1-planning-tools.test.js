import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/testServer.js';
import { loadCalculatorDriver } from './helpers/calcDriver.js';

function currentMonthIso(day = 15, hour = 12) {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  const h = String(hour).padStart(2, '0');
  return `${y}-${m}-${d}T${h}:00:00.000Z`;
}

async function ensureWallet(server, name, opts = {}) {
  const res = await server.request('/api/wallets');
  assert.equal(res.status, 200);
  const existing = res.body.find((w) => w.name === name);
  if (existing) return existing;
  const created = await server.request('/api/wallets', {
    method: 'POST',
    body: {
      name,
      color: opts.color ?? '#3b82f6',
      icon: opts.icon ?? 'wallet',
      initial_balance: opts.initial_balance ?? 0
    }
  });
  assert.equal(created.status, 201);
  return created.body;
}

async function ensureCategory(server, name, type) {
  const res = await server.request(`/api/categories?type=${encodeURIComponent(type)}`);
  assert.equal(res.status, 200);
  const existing = res.body.find((c) => c.name === name);
  if (existing) return existing;
  const created = await server.request('/api/categories', {
    method: 'POST',
    body: { name, type, color: '#3b82f6', icon: 'tag' }
  });
  assert.equal(created.status, 201);
  return created.body;
}

describe('Tier 1B — Planning & Tools (F7–F12)', () => {
  describe('F7: Monthly Category Budgets', () => {
    it('T1-F7-01: returns seeded default monthly budgets with progress fields', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/budgets');
      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body));

      const byCat = Object.fromEntries(res.body.map((b) => [b.category, b]));
      assert.equal(byCat['Food'].monthly_limit, 6000);
      assert.equal(byCat['Personal'].monthly_limit, 5000);
      assert.equal(byCat['Transportation'].monthly_limit, 3000);
      assert.equal(byCat['Intership'].monthly_limit, 10000);

      for (const name of ['Food', 'Personal', 'Transportation', 'Intership']) {
        assert.equal(typeof byCat[name].spent, 'number');
        assert.equal(typeof byCat[name].remaining, 'number');
        assert.equal(typeof byCat[name].percentage, 'number');
      }
    });

    it('T1-F7-02: creates expense category budget and computes current-month spent', async (t) => {
      const server = await startTestServer({ seed: false });
      t.after(() => server.cleanup());

      await ensureWallet(server, 'UPI');
      await ensureCategory(server, 'Food', 'Expense');

      const budgetRes = await server.request('/api/budgets', {
        method: 'POST',
        body: { category: 'Food', monthly_limit: 2000 }
      });
      assert.equal(budgetRes.status, 201);

      const txnRes = await server.request('/api/transactions', {
        method: 'POST',
        body: {
          type: 'Expense',
          category: 'Food',
          amount: 500,
          wallet: 'UPI',
          date: currentMonthIso(15, 12)
        }
      });
      assert.equal(txnRes.status, 201);

      const listRes = await server.request('/api/budgets');
      assert.equal(listRes.status, 200);
      const food = listRes.body.find((b) => b.category === 'Food');
      assert.ok(food);
      assert.equal(food.spent, 500);
      assert.equal(food.remaining, 1500);
      assert.equal(food.percentage, 25);
    });

    it('T1-F7-03: upserts existing budget limit without creating duplicates', async (t) => {
      const server = await startTestServer({ seed: false });
      t.after(() => server.cleanup());

      await ensureCategory(server, 'Food', 'Expense');

      const first = await server.request('/api/budgets', {
        method: 'POST',
        body: { category: 'Food', monthly_limit: 2000 }
      });
      assert.equal(first.status, 201);

      const second = await server.request('/api/budgets', {
        method: 'POST',
        body: { category: 'Food', monthly_limit: 4000 }
      });
      assert.equal(second.status, 201);

      const listRes = await server.request('/api/budgets');
      assert.equal(listRes.status, 200);
      const foodBudgets = listRes.body.filter((b) => b.category === 'Food');
      assert.equal(foodBudgets.length, 1);
      assert.equal(foodBudgets[0].monthly_limit, 4000);
    });

    it('T1-F7-04: Overall budget aggregates all current-month expenses across categories', async (t) => {
      const server = await startTestServer({ seed: false });
      t.after(() => server.cleanup());

      await ensureWallet(server, 'UPI');
      await ensureCategory(server, 'Food', 'Expense');
      await ensureCategory(server, 'Rent', 'Expense');

      const overallRes = await server.request('/api/budgets', {
        method: 'POST',
        body: { category: 'Overall', monthly_limit: 10000 }
      });
      assert.equal(overallRes.status, 201);

      await server.request('/api/transactions', {
        method: 'POST',
        body: {
          type: 'Expense',
          category: 'Food',
          amount: 1200,
          wallet: 'UPI',
          date: currentMonthIso(12, 12)
        }
      });
      await server.request('/api/transactions', {
        method: 'POST',
        body: {
          type: 'Expense',
          category: 'Rent',
          amount: 3800,
          wallet: 'UPI',
          date: currentMonthIso(15, 12)
        }
      });

      const listRes = await server.request('/api/budgets');
      assert.equal(listRes.status, 200);
      const overall = listRes.body.find((b) => b.category === 'Overall');
      assert.ok(overall);
      assert.equal(overall.spent, 5000);
      assert.equal(overall.remaining, 5000);
      assert.equal(overall.percentage, 50);
    });

    it('T1-F7-05: deletes an existing budget', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const created = await server.request('/api/budgets', {
        method: 'POST',
        body: { category: 'Bills', monthly_limit: 2500 }
      });
      assert.equal(created.status, 201);

      const delRes = await server.request(`/api/budgets/${created.body.id}`, {
        method: 'DELETE'
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.body.ok, true);

      const listRes = await server.request('/api/budgets');
      assert.ok(!listRes.body.some((b) => b.category === 'Bills'));
    });
  });

  describe('F8: Recurring Transactions', () => {
    it('T1-F8-01: recurring transactions list is initially empty', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/recurring');
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, []);
    });

    it('T1-F8-02: creates recurring items across daily, weekly, monthly, and yearly frequencies', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const netflix = await server.request('/api/recurring', {
        method: 'POST',
        body: {
          name: 'Netflix',
          type: 'Expense',
          category: 'Bills',
          amount: 649,
          wallet: 'Card',
          frequency: 'monthly',
          next_run_date: '2026-12-01'
        }
      });
      assert.equal(netflix.status, 201);
      assert.equal(netflix.body.active, 1);
      assert.equal(netflix.body.frequency, 'monthly');
      assert.equal(netflix.body.next_run_date, '2026-12-01');

      for (const freq of ['daily', 'weekly', 'yearly']) {
        const res = await server.request('/api/recurring', {
          method: 'POST',
          body: {
            name: `Plan-${freq}`,
            type: 'Expense',
            category: 'Bills',
            amount: 100,
            wallet: 'UPI',
            frequency: freq,
            next_run_date: '2026-12-01'
          }
        });
        assert.equal(res.status, 201);
        assert.equal(res.body.frequency, freq);
      }
    });

    it('T1-F8-03: 1-tap execute creates transaction, advances next_run_date, and updates wallet balance', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const beforeCard = (await server.request('/api/wallets')).body.find((w) => w.name === 'Card').current_balance;

      const created = await server.request('/api/recurring', {
        method: 'POST',
        body: {
          name: 'Netflix',
          type: 'Expense',
          category: 'Bills',
          amount: 649,
          wallet: 'Card',
          frequency: 'weekly',
          next_run_date: '2026-11-10'
        }
      });
      assert.equal(created.status, 201);

      const execRes = await server.request(`/api/recurring/${created.body.id}/execute`, {
        method: 'POST'
      });
      assert.equal(execRes.status, 200);
      assert.ok(execRes.body.transaction);
      assert.ok(execRes.body.recurring);
      assert.ok(
        execRes.body.transaction.memo.includes('Netflix'),
        `Expected transaction memo to include 'Netflix', got "${execRes.body.transaction.memo}"`
      );
      assert.equal(execRes.body.recurring.next_run_date, '2026-11-17');
      assert.ok(execRes.body.recurring.last_run_date != null);

      const afterCard = (await server.request('/api/wallets')).body.find((w) => w.name === 'Card').current_balance;
      assert.equal(afterCard, beforeCard - 649);
    });

    it('T1-F8-04: toggles recurring item between paused and active states', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const created = await server.request('/api/recurring', {
        method: 'POST',
        body: {
          name: 'Spotify',
          type: 'Expense',
          category: 'Bills',
          amount: 119,
          wallet: 'UPI',
          frequency: 'monthly',
          next_run_date: '2026-12-01'
        }
      });
      assert.equal(created.status, 201);

      const pauseRes = await server.request(`/api/recurring/${created.body.id}/toggle`, {
        method: 'PUT',
        body: { active: 0 }
      });
      assert.equal(pauseRes.status, 200);
      assert.equal(pauseRes.body.active, 0);

      const resumeRes = await server.request(`/api/recurring/${created.body.id}/toggle`, {
        method: 'PUT',
        body: { active: 1 }
      });
      assert.equal(resumeRes.status, 200);
      assert.equal(resumeRes.body.active, 1);
    });

    it('T1-F8-05: deletes a recurring item', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const created = await server.request('/api/recurring', {
        method: 'POST',
        body: {
          name: 'Gym',
          type: 'Expense',
          category: 'Personal',
          amount: 1500,
          wallet: 'UPI',
          frequency: 'monthly',
          next_run_date: '2026-12-01'
        }
      });
      assert.equal(created.status, 201);

      const delRes = await server.request(`/api/recurring/${created.body.id}`, {
        method: 'DELETE'
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.body.ok, true);

      const listRes = await server.request('/api/recurring');
      assert.ok(!listRes.body.some((r) => r.id === created.body.id));
    });
  });

  describe('F9: Debts & Loans Tracker', () => {
    it('T1-F9-01: creates a Lent debt record with Pending status', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/debts', {
        method: 'POST',
        body: {
          person: 'Abhay',
          type: 'Lent',
          amount: 2000,
          due_date: '2026-12-15',
          note: 'trip'
        }
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.person, 'Abhay');
      assert.equal(res.body.type, 'Lent');
      assert.equal(res.body.amount, 2000);
      assert.equal(res.body.paid_amount, 0);
      assert.equal(res.body.status, 'Pending');
    });

    it('T1-F9-02: creates a Borrowed debt record with Pending status', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/debts', {
        method: 'POST',
        body: {
          person: 'Rahul',
          type: 'Borrowed',
          amount: 1500
        }
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.person, 'Rahul');
      assert.equal(res.body.type, 'Borrowed');
      assert.equal(res.body.amount, 1500);
      assert.equal(res.body.paid_amount, 0);
      assert.equal(res.body.status, 'Pending');
    });

    it('T1-F9-03: partial debt payment transitions status to Partially Paid', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const created = await server.request('/api/debts', {
        method: 'POST',
        body: { person: 'Abhay', type: 'Lent', amount: 2000 }
      });
      assert.equal(created.status, 201);

      const payRes = await server.request(`/api/debts/${created.body.id}/pay`, {
        method: 'POST',
        body: { amount: 750 }
      });
      assert.equal(payRes.status, 200);
      assert.equal(payRes.body.paid_amount, 750);
      assert.equal(payRes.body.status, 'Partially Paid');
    });

    it('T1-F9-04: full debt payment transitions status to Settled', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const created = await server.request('/api/debts', {
        method: 'POST',
        body: { person: 'Abhay', type: 'Lent', amount: 2000 }
      });
      assert.equal(created.status, 201);

      await server.request(`/api/debts/${created.body.id}/pay`, {
        method: 'POST',
        body: { amount: 750 }
      });

      const finalPay = await server.request(`/api/debts/${created.body.id}/pay`, {
        method: 'POST',
        body: { amount: 1250 }
      });
      assert.equal(finalPay.status, 200);
      assert.equal(finalPay.body.paid_amount, 2000);
      assert.equal(finalPay.body.status, 'Settled');
    });

    it('T1-F9-05: deletes a debt record', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const created = await server.request('/api/debts', {
        method: 'POST',
        body: { person: 'Rohan', type: 'Lent', amount: 300 }
      });
      assert.equal(created.status, 201);

      const delRes = await server.request(`/api/debts/${created.body.id}`, {
        method: 'DELETE'
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.body.ok, true);

      const listRes = await server.request('/api/debts');
      assert.ok(!listRes.body.some((d) => d.id === created.body.id));
    });
  });

  describe('F10: Savings Goals', () => {
    it('T1-F10-01: returns seeded default savings goals with percentages and Unsplash images', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/goals');
      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body));

      const byName = Object.fromEntries(res.body.map((g) => [g.name, g]));
      assert.equal(byName['Emergency Fund'].percentage, 30);
      assert.ok(byName['Emergency Fund'].image_url.startsWith('https://images.unsplash.com/'));

      assert.equal(byName['New Laptop / Gadget'].percentage, 38);
      assert.ok(byName['New Laptop / Gadget'].image_url.startsWith('https://images.unsplash.com/'));
    });

    it('T1-F10-02: creates a custom savings goal and computes initial percentage', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/goals', {
        method: 'POST',
        body: {
          name: 'Japan Trip',
          target_amount: 100000,
          saved_amount: 25000,
          target_date: '2027-10-01',
          image_url: 'https://images.unsplash.com/photo-1493976040374-85c8e12f0c0e'
        }
      });
      assert.equal(res.status, 201);

      const listRes = await server.request('/api/goals');
      const goal = listRes.body.find((g) => g.name === 'Japan Trip');
      assert.ok(goal);
      assert.equal(goal.percentage, 25);
    });

    it('T1-F10-03: adds funds to a savings goal and updates percentage', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const created = await server.request('/api/goals', {
        method: 'POST',
        body: {
          name: 'Japan Trip',
          target_amount: 100000,
          saved_amount: 25000
        }
      });
      assert.equal(created.status, 201);

      const addRes = await server.request(`/api/goals/${created.body.id}/add-funds`, {
        method: 'POST',
        body: { amount: 25000 }
      });
      assert.equal(addRes.status, 200);
      assert.equal(addRes.body.saved_amount, 50000);

      const listRes = await server.request('/api/goals');
      const goal = listRes.body.find((g) => g.id === created.body.id);
      assert.equal(goal.percentage, 50);
    });

    it('T1-F10-04: adding remaining funds reaches 100% goal completion', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const created = await server.request('/api/goals', {
        method: 'POST',
        body: {
          name: 'Japan Trip',
          target_amount: 100000,
          saved_amount: 50000
        }
      });
      assert.equal(created.status, 201);

      const addRes = await server.request(`/api/goals/${created.body.id}/add-funds`, {
        method: 'POST',
        body: { amount: 50000 }
      });
      assert.equal(addRes.status, 200);
      assert.equal(addRes.body.saved_amount, 100000);

      const listRes = await server.request('/api/goals');
      const goal = listRes.body.find((g) => g.id === created.body.id);
      assert.equal(goal.percentage, 100);
    });

    it('T1-F10-05: deletes a savings goal', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const created = await server.request('/api/goals', {
        method: 'POST',
        body: { name: 'Temp Goal', target_amount: 5000 }
      });
      assert.equal(created.status, 201);

      const delRes = await server.request(`/api/goals/${created.body.id}`, {
        method: 'DELETE'
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.body.ok, true);

      const listRes = await server.request('/api/goals');
      assert.ok(!listRes.body.some((g) => g.id === created.body.id));
    });
  });

  describe('F11: Quick Transaction Templates', () => {
    it('T1-F11-01: returns seeded 2 default quick templates', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/templates');
      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body));
      assert.equal(res.body.length, 2);
      const names = res.body.map((tpl) => tpl.name);
      for (const expected of ['Chai / Tea', 'Metro / Taxi']) {
        assert.ok(names.includes(expected), `Missing seeded template "${expected}"`);
      }
    });

    it('T1-F11-06: updates an existing quick template name, amount, and wallet via PUT /api/templates/:id', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const listRes = await server.request('/api/templates');
      const target = listRes.body[0];
      const res = await server.request(`/api/templates/${target.id}`, {
        method: 'PUT',
        body: {
          name: 'Filter Coffee',
          type: 'Expense',
          category: 'Food',
          amount: 35,
          wallet: 'Cash',
          memo: 'coffee'
        }
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.name, 'Filter Coffee');
      assert.equal(res.body.amount, 35);
      assert.equal(res.body.wallet, 'Cash');
    });

    it('T1-F11-02: creates an Expense quick template', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/templates', {
        method: 'POST',
        body: {
          name: 'Cold Coffee',
          type: 'Expense',
          category: 'Food',
          amount: 60,
          wallet: 'UPI',
          memo: 'coffee'
        }
      });
      assert.equal(res.status, 201);

      const listRes = await server.request('/api/templates');
      assert.ok(listRes.body.some((tpl) => tpl.name === 'Cold Coffee' && tpl.amount === 60));
    });

    it('T1-F11-03: creates an Income quick template', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const res = await server.request('/api/templates', {
        method: 'POST',
        body: {
          name: 'Tutoring',
          type: 'Income',
          category: 'Work',
          amount: 1200,
          wallet: 'Bank Account',
          memo: '1hr class'
        }
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.type, 'Income');
      assert.equal(res.body.amount, 1200);
    });

    it('T1-F11-04: executing Expense and Income templates logs transactions and updates wallet balances accurately', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const incTpl = await server.request('/api/templates', {
        method: 'POST',
        body: {
          name: 'Freelance Quick',
          type: 'Income',
          category: 'Work',
          amount: 1200,
          wallet: 'Bank Account',
          memo: 'quick gig'
        }
      });
      assert.equal(incTpl.status, 201);

      const beforeWallets = Object.fromEntries((await server.request('/api/wallets')).body.map((w) => [w.name, w]));
      const templates = (await server.request('/api/templates')).body;
      const chaiTpl = templates.find((tpl) => tpl.name === 'Chai / Tea');
      const freelanceTpl = templates.find((tpl) => tpl.name === 'Freelance Quick');
      assert.ok(chaiTpl && freelanceTpl);

      const expTxn = await server.request('/api/transactions', {
        method: 'POST',
        body: {
          type: chaiTpl.type,
          category: chaiTpl.category,
          amount: chaiTpl.amount,
          wallet: chaiTpl.wallet,
          memo: chaiTpl.memo
        }
      });
      assert.equal(expTxn.status, 201);

      const incTxn = await server.request('/api/transactions', {
        method: 'POST',
        body: {
          type: freelanceTpl.type,
          category: freelanceTpl.category,
          amount: freelanceTpl.amount,
          wallet: freelanceTpl.wallet,
          memo: freelanceTpl.memo
        }
      });
      assert.equal(incTxn.status, 201);

      const afterWallets = Object.fromEntries((await server.request('/api/wallets')).body.map((w) => [w.name, w]));
      assert.equal(afterWallets['UPI'].current_balance, beforeWallets['UPI'].current_balance - chaiTpl.amount);
      assert.equal(
        afterWallets['Bank Account'].current_balance,
        beforeWallets['Bank Account'].current_balance + freelanceTpl.amount
      );
    });

    it('T1-F11-05: deletes a quick template', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const created = await server.request('/api/templates', {
        method: 'POST',
        body: {
          name: 'Temp Snack',
          type: 'Expense',
          category: 'Food',
          amount: 45,
          wallet: 'Cash'
        }
      });
      assert.equal(created.status, 201);

      const delRes = await server.request(`/api/templates/${created.body.id}`, {
        method: 'DELETE'
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.body.ok, true);

      const listRes = await server.request('/api/templates');
      assert.ok(!listRes.body.some((tpl) => tpl.id === created.body.id));
    });
  });

  describe('F12: Built-in In-App Calculator', () => {
    it('T1-F12-01: serves static calculator HTML landmarks and /assets/js/calculator.js module', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const htmlRes = await server.rawRequest('/');
      assert.equal(htmlRes.status, 200);
      assert.match(htmlRes.headers.get('content-type') || '', /text\/html/i);
      assert.match(htmlRes.text, /id=["']calc-input["']/);
      assert.match(htmlRes.text, /class=["'][^"']*calc-pad[^"']*["']/);

      const jsRes = await server.rawRequest('/assets/js/calculator.js');
      assert.equal(jsRes.status, 200);
      assert.match(jsRes.headers.get('content-type') || '', /javascript/i);
      assert.ok(jsRes.text.trim().length > 0);
    });

    it('T1-F12-02: served HTML calculator keypad contains 0-9, ., +, -, *, /, =, backspace, and C', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const htmlRes = await server.rawRequest('/');
      assert.equal(htmlRes.status, 200);

      const padStart = htmlRes.text.indexOf('calc-pad');
      assert.notEqual(padStart, -1, 'Expected .calc-pad container in served HTML');
      const padSlice = htmlRes.text.slice(padStart, padStart + 4000);

      for (const digit of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '.']) {
        assert.ok(
          padSlice.includes(`>${digit}<`) || padSlice.includes(`"${digit}"`) || padSlice.includes(`'${digit}'`),
          `Calculator keypad missing button "${digit}"`
        );
      }

      assert.ok(padSlice.includes('+'), 'Calculator keypad missing +');
      assert.ok(padSlice.includes('-'), 'Calculator keypad missing -');
      assert.ok(padSlice.includes('*') || padSlice.includes('×'), 'Calculator keypad missing * / ×');
      assert.ok(padSlice.includes('/') || padSlice.includes('÷'), 'Calculator keypad missing / / ÷');
      assert.ok(padSlice.includes('='), 'Calculator keypad missing =');
      assert.ok(
        padSlice.includes('⌫') || /backspace/i.test(padSlice),
        'Calculator keypad missing backspace (⌫)'
      );
      assert.ok(padSlice.includes('C'), 'Calculator keypad missing clear (C)');
    });

    it('T1-F12-03: evaluates basic arithmetic (+, -, *, /) via served calculator.js', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const calc = await loadCalculatorDriver(server);
      t.after(() => calc.dispose());

      calc.setValue('125+75');
      assert.equal(calc.evaluate(), 200);

      calc.setValue('500-125.5');
      assert.equal(calc.evaluate(), 374.5);

      calc.setValue('12*8');
      assert.equal(calc.evaluate(), 96);

      calc.setValue('100/4');
      assert.equal(calc.evaluate(), 25);
    });

    it('T1-F12-04: evaluates compound expression respecting operator precedence', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const calc = await loadCalculatorDriver(server);
      t.after(() => calc.dispose());

      calc.setValue('100+50*2-25/5');
      assert.equal(calc.evaluate(), 195);
    });

    it('T1-F12-05: rounds repeating and fractional results cleanly to 2 decimal places', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const calc = await loadCalculatorDriver(server);
      t.after(() => calc.dispose());

      calc.setValue('10/3');
      assert.equal(calc.evaluate(), 3.33);

      calc.setValue('19.99*1.05');
      assert.equal(calc.evaluate(), 20.99);
    });

    it('T1-F12-06: supports key input, Backspace (⌫), and Clear (C) interactions', async (t) => {
      const server = await startTestServer({ seed: true });
      t.after(() => server.cleanup());

      const calc = await loadCalculatorDriver(server);
      t.after(() => calc.dispose());

      calc.pressSequence(['1', '2', '3', '⌫']);
      assert.equal(calc.getValue(), '12');

      calc.press('C');
      assert.equal(calc.getValue(), '');
    });
  });
});
