'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { initDatabase } = require('../../src/config/database');
const { seedDatabase } = require('../../src/services/seedService');
const { createTransactionService } = require('../../src/services/transactionService');
const { createWalletService } = require('../../src/services/walletService');
const { createBudgetService } = require('../../src/services/budgetService');
const { createRecurringService } = require('../../src/services/recurringService');
const { createDebtService } = require('../../src/services/debtService');
const { createGoalService } = require('../../src/services/goalService');
const { createTemplateService } = require('../../src/services/templateService');
const { createAnalyticsService } = require('../../src/services/analyticsService');
const { getMonthBounds } = require('../../src/utils/dateUtils');

function setupSeededMemoryDb() {
  const db = initDatabase(':memory:');
  seedDatabase(db, { seed: true });
  return db;
}

describe('domain models & services', () => {
  it('computes wallet balances across initial_balance, income, expense, transfers, and exclude_from_total', () => {
    const db = setupSeededMemoryDb();
    try {
      const walletService = createWalletService(db);
      const txnService = createTransactionService(db);
      const analyticsService = createAnalyticsService(db);

      const secret = walletService.create({
        name: 'Vault',
        initial_balance: 5000,
        exclude_from_total: true
      });
      assert.equal(secret.exclude_from_total, 1);

      txnService.create({
        type: 'Income',
        category: 'Work',
        amount: 1000,
        wallet: 'UPI',
        date: '2026-11-10T10:00:00.000Z'
      });
      txnService.create({
        type: 'Expense',
        category: 'Food',
        amount: 250,
        wallet: 'UPI',
        date: '2026-11-11T10:00:00.000Z'
      });
      txnService.create({
        type: 'Transfer',
        amount: 300,
        wallet: 'UPI',
        transfer_wallet: 'Cash',
        date: '2026-11-12T10:00:00.000Z'
      });
      txnService.create({
        type: 'Income',
        category: 'Gift',
        amount: 2000,
        wallet: 'Vault',
        date: '2026-11-12T12:00:00.000Z'
      });

      const wallets = walletService.list();
      const upi = wallets.find((w) => w.name === 'UPI');
      const cash = wallets.find((w) => w.name === 'Cash');
      const vault = wallets.find((w) => w.name === 'Vault');

      assert.equal(upi.current_balance, 450);
      assert.equal(cash.current_balance, 300);
      assert.equal(vault.current_balance, 7000);

      const summary = analyticsService.getSummary();
      assert.equal(summary.totalIncome, 1000);
      assert.equal(summary.totalExpense, 250);
      assert.equal(summary.netBalance, 750);
    } finally {
      db.close();
    }
  });

  it('cascades wallet renames atomically and blocks deleting wallets in use', () => {
    const db = setupSeededMemoryDb();
    try {
      const walletService = createWalletService(db);
      const txnService = createTransactionService(db);
      const recurringService = createRecurringService(db);
      const templateService = createTemplateService(db);

      const w = walletService.create({ name: 'Savings', initial_balance: 100 });
      txnService.create({ type: 'Expense', category: 'Food', amount: 25, wallet: 'Savings' });
      recurringService.create({
        name: 'Sub',
        type: 'Expense',
        category: 'Bills',
        amount: 99,
        wallet: 'Savings',
        frequency: 'monthly',
        next_run_date: '2026-01-31'
      });
      templateService.create({
        name: 'QuickSub',
        type: 'Expense',
        category: 'Bills',
        amount: 50,
        wallet: 'Savings'
      });

      assert.throws(() => walletService.remove(w.id), (e) => e.statusCode === 409 && e.code === 'WALLET_IN_USE');

      const renamed = walletService.update(w.id, { name: 'Main Savings' });
      assert.equal(renamed.name, 'Main Savings');
      assert.equal(renamed.initial_balance, 100);
      assert.equal(renamed.current_balance, 75);

      const txns = txnService.list({ wallet: 'Main Savings' }).transactions;
      assert.equal(txns.length, 1);
      assert.equal(recurringService.list()[0].wallet, 'Main Savings');
      assert.ok(templateService.list().some((t) => t.wallet === 'Main Savings'));
    } finally {
      db.close();
    }
  });

  it('enforces transaction update re-validation and LIKE wildcard escaping', () => {
    const db = setupSeededMemoryDb();
    try {
      const txnService = createTransactionService(db);
      const t1 = txnService.create({
        type: 'Transfer',
        amount: 100,
        wallet: 'UPI',
        transfer_wallet: 'Cash',
        memo: '100% legit_transfer'
      });
      assert.equal(t1.transfer_wallet, 'Cash');

      const updated = txnService.update(t1.id, { type: 'Expense', category: 'Food' });
      assert.equal(updated.type, 'Expense');
      assert.equal(updated.transfer_wallet, null);

      txnService.create({
        type: 'Expense',
        category: 'Food',
        amount: 50,
        wallet: 'UPI',
        memo: 'ordinary lunch'
      });

      const pctHits = txnService.list({ search: '100%' }).transactions;
      assert.equal(pctHits.length, 1);
      assert.equal(pctHits[0].id, t1.id);

      const underscoreHits = txnService.list({ search: 'legit_' }).transactions;
      assert.equal(underscoreHits.length, 1);
    } finally {
      db.close();
    }
  });

  it('budgets compute current-month [start, nextStart), support Overall, and reject Income categories', () => {
    const db = setupSeededMemoryDb();
    try {
      const budgetService = createBudgetService(db);
      const txnService = createTransactionService(db);

      assert.throws(
        () => budgetService.upsert({ category: 'Work', monthly_limit: 5000 }),
        (e) => e.statusCode === 400
      );

      budgetService.upsert({ category: 'Overall', monthly_limit: 2000 });
      const { monthStart, nextMonthStart } = getMonthBounds(new Date());
      const inMonth = new Date(Date.parse(monthStart) + 3600_000).toISOString();
      const prevMonth = new Date(Date.parse(monthStart) - 3600_000).toISOString();

      txnService.create({ type: 'Expense', category: 'Food', amount: 400, wallet: 'UPI', date: inMonth });
      txnService.create({ type: 'Expense', category: 'Personal', amount: 300, wallet: 'UPI', date: inMonth });
      txnService.create({ type: 'Expense', category: 'Food', amount: 900, wallet: 'UPI', date: prevMonth });
      txnService.create({ type: 'Expense', category: 'Food', amount: 900, wallet: 'UPI', date: nextMonthStart });

      const budgets = budgetService.list();
      const overall = budgets.find((b) => b.category === 'Overall');
      const food = budgets.find((b) => b.category === 'Food');

      assert.equal(overall.spent, 700);
      assert.equal(overall.remaining, 1300);
      assert.equal(overall.percentage, 35);
      assert.equal(food.spent, 400);
    } finally {
      db.close();
    }
  });

  it('recurring, debts, goals, and templates enforce validation, clamping, and state transitions', () => {
    const db = setupSeededMemoryDb();
    try {
      const recurringService = createRecurringService(db);
      const debtService = createDebtService(db);
      const goalService = createGoalService(db);

      const rec = recurringService.create({
        name: 'Rent',
        type: 'Expense',
        category: 'Rent',
        amount: 5000,
        wallet: 'UPI',
        frequency: 'monthly',
        next_run_date: '2026-01-31'
      });
      const execRes = recurringService.execute(rec.id);
      assert.equal(execRes.recurring.next_run_date, '2026-02-28');
      assert.equal(execRes.transaction.amount, 5000);

      const toggled = recurringService.toggle(rec.id);
      assert.equal(toggled.active, 0);

      const debt = debtService.create({ person: 'Alex', type: 'Lent', amount: 1000 });
      assert.equal(debt.status, 'Pending');
      const partial = debtService.pay(debt.id, 400);
      assert.equal(partial.paid_amount, 400);
      assert.equal(partial.status, 'Partially Paid');
      const settled = debtService.pay(debt.id, 9999);
      assert.equal(settled.paid_amount, 1000);
      assert.equal(settled.status, 'Settled');
      assert.throws(() => debtService.pay(debt.id, -5), (e) => e.statusCode === 400);

      const goal = goalService.create({ name: 'Trip', target_amount: 1000, saved_amount: 200 });
      assert.equal(goal.percentage, 20);
      const funded = goalService.addFunds(goal.id, 300);
      assert.equal(funded.saved_amount, 500);
      assert.equal(funded.percentage, 50);
      assert.throws(() => goalService.addFunds(goal.id, 0), (e) => e.statusCode === 400);
    } finally {
      db.close();
    }
  });
});
