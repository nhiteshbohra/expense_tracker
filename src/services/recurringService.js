'use strict';

const { AppError } = require('../utils/errors');
const { addIntervalSafe } = require('../utils/dateUtils');
const {
  VALID_CATEGORY_TYPES,
  VALID_RECURRING_FREQUENCIES,
  DEFAULT_WALLET,
  DEFAULT_CURRENCY
} = require('../config/constants');
const { createRecurringModel } = require('../models/recurringModel');
const { createTransactionModel } = require('../models/transactionModel');
const { createWalletModel } = require('../models/walletModel');

function createRecurringService(db) {
  const recurringModel = createRecurringModel(db);
  const transactionModel = createTransactionModel(db);
  const walletModel = createWalletModel(db);

  function list() {
    return recurringModel.findAll();
  }

  function getUpcoming(days = 3, asOfDate = null) {
    const parsedDays = Math.max(0, Math.min(90, Number.isFinite(Number(days)) ? Number(days) : 3));
    const base = asOfDate ? new Date(`${String(asOfDate).slice(0, 10)}T00:00:00Z`) : new Date();
    const todayStr = base.toISOString().slice(0, 10);
    const until = new Date(base.getTime() + parsedDays * 24 * 60 * 60 * 1000);
    const untilStr = until.toISOString().slice(0, 10);

    return recurringModel.findUpcoming(untilStr).map((item) => {
      const dueMs = new Date(`${item.next_run_date}T00:00:00Z`).getTime();
      const todayMs = new Date(`${todayStr}T00:00:00Z`).getTime();
      const daysUntil = Math.round((dueMs - todayMs) / (24 * 60 * 60 * 1000));
      return {
        ...item,
        days_until: daysUntil,
        overdue: daysUntil < 0
      };
    });
  }

  function create(payload = {}) {
    const name = payload.name !== undefined && payload.name !== null ? String(payload.name).trim() : '';
    if (!name) {
      throw new AppError('Recurring transaction name is required', 400, 'INVALID_NAME');
    }

    const type = payload.type !== undefined && payload.type !== null ? String(payload.type).trim() : '';
    if (!VALID_CATEGORY_TYPES.includes(type)) {
      throw new AppError('type must be Expense or Income', 400, 'INVALID_TRANSACTION_TYPE');
    }

    const category =
      payload.category !== undefined && payload.category !== null
        ? String(payload.category).trim()
        : '';
    if (!category) {
      throw new AppError('category is required', 400, 'INVALID_CATEGORY');
    }

    const amount = Number(payload.amount);
    if (
      payload.amount === undefined ||
      payload.amount === null ||
      payload.amount === '' ||
      !Number.isFinite(amount) ||
      amount <= 0
    ) {
      throw new AppError('amount must be a positive number', 400, 'INVALID_AMOUNT');
    }

    const frequency =
      payload.frequency !== undefined && payload.frequency !== null && String(payload.frequency).trim()
        ? String(payload.frequency).trim()
        : 'monthly';
    if (!VALID_RECURRING_FREQUENCIES.includes(frequency)) {
      throw new AppError(
        'frequency must be daily, weekly, monthly, or yearly',
        400,
        'INVALID_FREQUENCY'
      );
    }

    const wallet =
      payload.wallet !== undefined && payload.wallet !== null && String(payload.wallet).trim()
        ? String(payload.wallet).trim()
        : DEFAULT_WALLET;
    if (!walletModel.findByName(wallet)) {
      throw new AppError(`Unknown wallet: "${wallet}"`, 400, 'UNKNOWN_WALLET');
    }

    const nextRunDate =
      payload.next_run_date !== undefined &&
      payload.next_run_date !== null &&
      String(payload.next_run_date).trim()
        ? String(payload.next_run_date).trim().slice(0, 10)
        : new Date().toISOString().slice(0, 10);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextRunDate)) {
      throw new AppError('next_run_date must be YYYY-MM-DD', 400, 'INVALID_DATE');
    }

    const memo = payload.memo !== undefined && payload.memo !== null ? String(payload.memo) : '';
    const active = payload.active !== undefined ? Boolean(payload.active) : true;
    const autoPost = Boolean(payload.auto_post);

    return recurringModel.create({
      name,
      type,
      category,
      amount,
      wallet,
      memo,
      frequency,
      next_run_date: nextRunDate,
      active,
      auto_post: autoPost
    });
  }

  function execute(id, { runDateIso = null } = {}) {
    const existing = recurringModel.findById(id);
    if (!existing) {
      throw new AppError('Recurring item not found', 404, 'NOT_FOUND');
    }

    const nextRun = addIntervalSafe(existing.next_run_date, existing.frequency);
    const nowIso = runDateIso || new Date().toISOString();
    const memoText = `[Recurring] ${existing.name}${existing.memo ? ': ' + existing.memo : ''}`.trim();

    db.exec('BEGIN IMMEDIATE');
    try {
      const transaction = transactionModel.create({
        date: nowIso,
        type: existing.type,
        category: existing.category,
        amount: existing.amount,
        currency: DEFAULT_CURRENCY,
        memo: memoText,
        wallet: existing.wallet,
        transfer_wallet: null
      });

      const recurring = recurringModel.updateRunDates(id, nextRun, nowIso);
      db.exec('COMMIT');
      return { transaction, recurring };
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }
  }

  /**
   * Automatically post all due active recurring items with auto_post = 1.
   * Caps catch-up runs at 12 occurrences per schedule to prevent runaway loops.
   */
  function processDueAutoPost(asOfDate = null) {
    const todayStr = asOfDate ? String(asOfDate).slice(0, 10) : new Date().toISOString().slice(0, 10);
    const dueItems = recurringModel.findDueAutoPost(todayStr);
    const posted = [];

    for (const item of dueItems) {
      let current = item;
      let guard = 0;
      while (current && current.active && current.auto_post && current.next_run_date <= todayStr && guard < 12) {
        const scheduledIso = `${current.next_run_date}T09:00:00.000Z`;
        const res = execute(current.id, { runDateIso: scheduledIso });
        posted.push(res.transaction);
        current = res.recurring;
        guard += 1;
      }
    }

    return { postedCount: posted.length, transactions: posted };
  }

  function toggle(id, active, autoPost) {
    const existing = recurringModel.findById(id);
    if (!existing) {
      throw new AppError('Recurring item not found', 404, 'NOT_FOUND');
    }

    const nextActive = active !== undefined ? Boolean(active) : !Boolean(existing.active);
    const nextAutoPost = autoPost !== undefined ? Boolean(autoPost) : undefined;
    return recurringModel.updateActive(id, nextActive, nextAutoPost);
  }

  function remove(id) {
    const deleted = recurringModel.remove(id);
    if (!deleted) {
      throw new AppError('Recurring item not found', 404, 'NOT_FOUND');
    }
    return { ok: true, id };
  }

  return {
    list,
    getUpcoming,
    create,
    execute,
    processDueAutoPost,
    toggle,
    remove
  };
}

module.exports = { createRecurringService };
