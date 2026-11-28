'use strict';

const { AppError } = require('../utils/errors');
const { createWalletModel } = require('../models/walletModel');
const { createTransactionModel } = require('../models/transactionModel');
const { createRecurringModel } = require('../models/recurringModel');
const { createTemplateModel } = require('../models/templateModel');

function parseFlag(value) {
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    return lower === 'true' || lower === '1';
  }
  return Boolean(value);
}

function createWalletService(db) {
  const walletModel = createWalletModel(db);
  const transactionModel = createTransactionModel(db);
  const recurringModel = createRecurringModel(db);
  const templateModel = createTemplateModel(db);

  function list() {
    return walletModel.findAllWithBalances();
  }

  function create(payload = {}) {
    const name = payload.name !== undefined && payload.name !== null ? String(payload.name).trim() : '';
    if (!name) {
      throw new AppError('Wallet name is required', 400, 'INVALID_NAME');
    }

    let initialBalance = 0;
    if (payload.initial_balance !== undefined && payload.initial_balance !== null && payload.initial_balance !== '') {
      initialBalance = Number(payload.initial_balance);
      if (!Number.isFinite(initialBalance)) {
        throw new AppError('initial_balance must be a finite number', 400, 'INVALID_AMOUNT');
      }
    }

    if (walletModel.findByName(name)) {
      throw new AppError(`Wallet "${name}" already exists`, 409, 'CONFLICT');
    }

    const creditLimit = payload.credit_limit !== undefined && payload.credit_limit !== null && payload.credit_limit !== ''
      ? Number(payload.credit_limit)
      : 0;
    if (!Number.isFinite(creditLimit) || creditLimit < 0) {
      throw new AppError('credit_limit must be a non-negative number', 400, 'INVALID_AMOUNT');
    }
    const billingDay = payload.billing_day ? Math.max(1, Math.min(31, parseInt(payload.billing_day, 10) || 1)) : null;
    const dueDay = payload.due_day ? Math.max(1, Math.min(31, parseInt(payload.due_day, 10) || 1)) : null;

    return walletModel.create({
      name,
      color: payload.color || '#8b5cf6',
      icon: payload.icon || 'wallet',
      initial_balance: initialBalance,
      exclude_from_total: parseFlag(payload.exclude_from_total) ? 1 : 0,
      credit_limit: creditLimit,
      billing_day: billingDay,
      due_day: dueDay
    });
  }

  function update(id, payload = {}) {
    const existing = walletModel.findById(id);
    if (!existing) {
      throw new AppError('Wallet not found', 404, 'NOT_FOUND');
    }

    let nextName = existing.name;
    if (payload.name !== undefined) {
      nextName = payload.name !== null ? String(payload.name).trim() : '';
      if (!nextName) {
        throw new AppError('Wallet name cannot be empty', 400, 'INVALID_NAME');
      }
      if (nextName !== existing.name && walletModel.findByName(nextName)) {
        throw new AppError(`Wallet "${nextName}" already exists`, 409, 'CONFLICT');
      }
    }

    let nextBalance = existing.initial_balance;
    if (payload.initial_balance !== undefined && payload.initial_balance !== null && payload.initial_balance !== '') {
      nextBalance = Number(payload.initial_balance);
      if (!Number.isFinite(nextBalance)) {
        throw new AppError('initial_balance must be a finite number', 400, 'INVALID_AMOUNT');
      }
    }

    const nextColor = payload.color !== undefined ? payload.color : existing.color;
    const nextIcon = payload.icon !== undefined ? payload.icon : existing.icon;
    const nextExclude =
      payload.exclude_from_total !== undefined
        ? parseFlag(payload.exclude_from_total)
          ? 1
          : 0
        : existing.exclude_from_total;
    const nextArchived =
      payload.archived !== undefined
        ? parseFlag(payload.archived)
          ? 1
          : 0
        : (existing.archived || 0);
    const nextCreditLimit =
      payload.credit_limit !== undefined && payload.credit_limit !== null && payload.credit_limit !== ''
        ? Math.max(0, Number(payload.credit_limit) || 0)
        : (existing.credit_limit || 0);
    const nextBillingDay =
      payload.billing_day !== undefined
        ? (payload.billing_day ? Math.max(1, Math.min(31, parseInt(payload.billing_day, 10) || 1)) : null)
        : (existing.billing_day || null);
    const nextDueDay =
      payload.due_day !== undefined
        ? (payload.due_day ? Math.max(1, Math.min(31, parseInt(payload.due_day, 10) || 1)) : null)
        : (existing.due_day || null);

    db.exec('BEGIN IMMEDIATE');
    try {
      const updated = walletModel.update(id, {
        name: nextName,
        color: nextColor,
        icon: nextIcon,
        initial_balance: nextBalance,
        exclude_from_total: nextExclude,
        archived: nextArchived,
        credit_limit: nextCreditLimit,
        billing_day: nextBillingDay,
        due_day: nextDueDay
      });

      if (nextName !== existing.name) {
        transactionModel.renameWalletRefs(existing.name, nextName);
        recurringModel.renameWalletRefs(existing.name, nextName);
        templateModel.renameWalletRefs(existing.name, nextName);
      }

      db.exec('COMMIT');
      return walletModel.findByIdWithBalance(id) || updated;
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }
  }

  function remove(id) {
    const existing = walletModel.findById(id);
    if (!existing) {
      throw new AppError('Wallet not found', 404, 'NOT_FOUND');
    }

    const refs =
      transactionModel.countByWalletName(existing.name) +
      recurringModel.countByWalletName(existing.name) +
      templateModel.countByWalletName(existing.name);

    if (refs > 0) {
      throw new AppError(
        `Cannot delete wallet "${existing.name}" because it is referenced by existing records`,
        409,
        'WALLET_IN_USE'
      );
    }

    walletModel.remove(id);
    return { ok: true, id };
  }

  function adjustBalance(id, targetBalanceRaw) {
    const existing = walletModel.findByIdWithBalance(id);
    if (!existing) {
      throw new AppError('Wallet not found', 404, 'NOT_FOUND');
    }
    const targetBalance = Number(targetBalanceRaw);
    if (!Number.isFinite(targetBalance)) {
      throw new AppError('target_balance must be a finite number', 400, 'INVALID_AMOUNT');
    }
    const diff = Math.round((targetBalance - Number(existing.current_balance || 0)) * 100) / 100;
    let adjustmentTxn = null;
    if (Math.abs(diff) >= 0.01) {
      adjustmentTxn = transactionModel.create({
        date: new Date().toISOString(),
        type: diff > 0 ? 'Income' : 'Expense',
        category: 'Miscellaneous',
        amount: Math.abs(diff),
        currency: 'INR',
        memo: 'Balance Adjustment',
        wallet: existing.name
      });
    }
    return {
      wallet: walletModel.findByIdWithBalance(id),
      adjustment: adjustmentTxn
    };
  }

  return {
    list,
    create,
    update,
    adjustBalance,
    remove
  };
}

module.exports = { createWalletService };
