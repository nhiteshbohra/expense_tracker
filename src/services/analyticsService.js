'use strict';

const { AppError } = require('../utils/errors');
const { toIsoDate, getMonthBounds } = require('../utils/dateUtils');
const { createTransactionModel } = require('../models/transactionModel');
const { createWalletModel } = require('../models/walletModel');
const { createBudgetModel } = require('../models/budgetModel');
const { createDebtModel } = require('../models/debtModel');

function createAnalyticsService(db) {
  const transactionModel = createTransactionModel(db);
  const walletModel = createWalletModel(db);
  const budgetModel = createBudgetModel(db);
  const debtModel = createDebtModel(db);

  function getSummary({ from, to } = {}) {
    let parsedFrom;
    let parsedTo;

    if (from !== undefined && from !== null && String(from).trim() !== '') {
      parsedFrom = toIsoDate(String(from).trim(), { fallbackNow: false, endOfDay: false });
      if (!parsedFrom) {
        throw new AppError('Invalid from date', 400, 'INVALID_DATE');
      }
    }

    if (to !== undefined && to !== null && String(to).trim() !== '') {
      parsedTo = toIsoDate(String(to).trim(), { fallbackNow: false, endOfDay: true });
      if (!parsedTo) {
        throw new AppError('Invalid to date', 400, 'INVALID_DATE');
      }
    }

    const wallets = walletModel.findAllWithBalances();
    const excludedWallets = wallets
      .filter((w) => Number(w.exclude_from_total) === 1)
      .map((w) => w.name);

    const { totalIncome, totalExpense } = transactionModel.getTotals({
      from: parsedFrom,
      to: parsedTo,
      excludedWallets
    });

    let netBalance;
    if (!parsedFrom && !parsedTo) {
      const includedSum = wallets
        .filter((w) => Number(w.exclude_from_total) !== 1)
        .reduce((acc, w) => acc + (Number(w.current_balance) || 0), 0);
      netBalance = Math.round(includedSum * 100) / 100;
    } else {
      netBalance = Math.round((totalIncome - totalExpense) * 100) / 100;
    }

    const byCategory = transactionModel.getCategoryBreakdown({
      from: parsedFrom,
      to: parsedTo,
      excludedWallets
    });

    const monthlyTrend = transactionModel.getMonthlyTrend({
      from: parsedFrom,
      to: parsedTo,
      limit: 6,
      excludedWallets
    });

    const { monthStart, nextMonthStart } = getMonthBounds(new Date());
    const budgets = budgetModel.findAllWithSpent(monthStart, nextMonthStart);
    const debts = debtModel.getPendingSummary();

    return {
      totalIncome,
      totalExpense,
      netBalance,
      byCategory,
      monthlyTrend,
      wallets,
      budgets,
      debts
    };
  }

  return { getSummary };
}

module.exports = { createAnalyticsService };
