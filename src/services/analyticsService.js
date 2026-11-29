'use strict';

const { AppError } = require('../utils/errors');
const { toIsoDate, getMonthBounds } = require('../utils/dateUtils');
const { createTransactionModel } = require('../models/transactionModel');
const { createWalletModel } = require('../models/walletModel');
const { createBudgetModel } = require('../models/budgetModel');
const { createDebtModel } = require('../models/debtModel');
const { createRecurringService } = require('./recurringService');

function createAnalyticsService(db) {
  const transactionModel = createTransactionModel(db);
  const walletModel = createWalletModel(db);
  const budgetModel = createBudgetModel(db);
  const debtModel = createDebtModel(db);
  const recurringService = createRecurringService(db);

  function computeInsights({ wallets, excludedWallets, monthlyTrend, tag }) {
    const now = new Date();
    const { monthStart, nextMonthStart } = getMonthBounds(now);
    const curEndInclusive = new Date(Date.parse(nextMonthStart) - 1).toISOString();
    const prevDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const { monthStart: prevStart, nextMonthStart: prevEnd } = getMonthBounds(prevDate);
    const prevEndInclusive = new Date(Date.parse(prevEnd) - 1).toISOString();

    const curTotals = transactionModel.getTotals({ from: monthStart, to: curEndInclusive, tag, excludedWallets });
    const prevTotals = transactionModel.getTotals({ from: prevStart, to: prevEndInclusive, tag, excludedWallets });

    const currentMonthExpense = curTotals.totalExpense;
    const previousMonthExpense = prevTotals.totalExpense;
    const currentMonthIncome = curTotals.totalIncome;

    const expenseDelta = Math.round((currentMonthExpense - previousMonthExpense) * 100) / 100;
    const expenseDeltaPct = previousMonthExpense > 0
      ? Math.round((expenseDelta / previousMonthExpense) * 1000) / 10
      : null;

    const dayOfMonth = Math.max(1, now.getUTCDate());
    const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    const dailyBurnRate = Math.round((currentMonthExpense / dayOfMonth) * 100) / 100;
    const projectedMonthExpense = Math.round((dailyBurnRate * daysInMonth) * 100) / 100;
    const savingsRatePct = currentMonthIncome > 0
      ? Math.round(((currentMonthIncome - currentMonthExpense) / currentMonthIncome) * 1000) / 10
      : null;

    const curCats = transactionModel.getCategoryBreakdown({ from: monthStart, to: curEndInclusive, tag, excludedWallets });
    const prevCats = transactionModel.getCategoryBreakdown({ from: prevStart, to: prevEndInclusive, tag, excludedWallets });
    const prevMap = new Map(prevCats.map((c) => [c.category, Number(c.total || 0)]));
    const allCatNames = new Set([...curCats.map((c) => c.category), ...prevCats.map((c) => c.category)]);
    const topMovers = [];
    for (const cat of allCatNames) {
      const curVal = Number((curCats.find((c) => c.category === cat) || {}).total || 0);
      const prevVal = prevMap.get(cat) || 0;
      const delta = Math.round((curVal - prevVal) * 100) / 100;
      if (Math.abs(delta) < 0.01) continue;
      const deltaPct = prevVal > 0 ? Math.round((delta / prevVal) * 1000) / 10 : null;
      topMovers.push({ category: cat, current: curVal, previous: prevVal, delta, deltaPct });
    }
    topMovers.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

    // Cumulative net worth trajectory anchored to current included wallet balance
    const currentNetWorth = Math.round(
      wallets
        .filter((w) => Number(w.exclude_from_total) !== 1)
        .reduce((acc, w) => acc + (Number(w.current_balance) || 0), 0) * 100
    ) / 100;

    const netWorthTrend = [];
    let running = currentNetWorth;
    for (let i = monthlyTrend.length - 1; i >= 0; i -= 1) {
      const m = monthlyTrend[i];
      netWorthTrend.unshift({
        month: m.month,
        netWorth: Math.round(running * 100) / 100,
        income: m.income,
        expense: m.expense
      });
      running -= (Number(m.income || 0) - Number(m.expense || 0));
    }

    return {
      currentMonthExpense,
      previousMonthExpense,
      expenseDelta,
      expenseDeltaPct,
      currentMonthIncome,
      savingsRatePct,
      dailyBurnRate,
      projectedMonthExpense,
      topMovers: topMovers.slice(0, 4),
      netWorthTrend
    };
  }

  function getSummary({ from, to, tag } = {}) {
    let parsedFrom;
    let parsedTo;
    const cleanTag = tag !== undefined && tag !== null && String(tag).trim() !== '' ? String(tag).trim() : undefined;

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
      tag: cleanTag,
      excludedWallets
    });

    let netBalance;
    if (!parsedFrom && !parsedTo && !cleanTag) {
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
      tag: cleanTag,
      excludedWallets
    });

    const monthlyTrend = transactionModel.getMonthlyTrend({
      from: parsedFrom,
      to: parsedTo,
      tag: cleanTag,
      limit: 6,
      excludedWallets
    });

    const { monthStart, nextMonthStart } = getMonthBounds(new Date());
    const budgets = budgetModel.findAllWithSpent(monthStart, nextMonthStart);
    const debts = debtModel.getPendingSummary();
    const insights = computeInsights({ wallets, excludedWallets, monthlyTrend, tag: cleanTag });
    const upcomingBills = recurringService.getUpcoming(3);

    return {
      totalIncome,
      totalExpense,
      netBalance,
      byCategory,
      monthlyTrend,
      wallets,
      budgets,
      debts,
      insights,
      upcomingBills
    };
  }

  return { getSummary };
}

module.exports = { createAnalyticsService };
