'use strict';

const { AppError } = require('../utils/errors');
const { toIsoDate } = require('../utils/dateUtils');
const { VALID_TRANSACTION_TYPES, DEFAULT_CURRENCY } = require('../config/constants');
const { createTransactionModel } = require('../models/transactionModel');
const { createWalletModel } = require('../models/walletModel');
const { createDebtModel } = require('../models/debtModel');

function createTransactionService(db) {
  const transactionModel = createTransactionModel(db);
  const walletModel = createWalletModel(db);
  const debtModel = createDebtModel(db);

  function validateTransactionInput(payload, { isUpdate = false } = {}) {
    const type = payload.type !== undefined ? String(payload.type).trim() : '';
    if (!VALID_TRANSACTION_TYPES.includes(type)) {
      throw new AppError(
        'type must be Expense, Income, or Transfer',
        400,
        'INVALID_TRANSACTION_TYPE'
      );
    }

    if (payload.amount === undefined || payload.amount === null || payload.amount === '') {
      throw new AppError('amount is required', 400, 'INVALID_AMOUNT');
    }
    const amount = Number(payload.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new AppError('amount must be a positive finite number', 400, 'INVALID_AMOUNT');
    }

    const dateProvided =
      payload.date !== undefined && payload.date !== null && String(payload.date).trim() !== '';
    const isoDate = toIsoDate(payload.date, { fallbackNow: !dateProvided && !isUpdate });
    if (!isoDate) {
      throw new AppError('Invalid transaction date', 400, 'INVALID_DATE');
    }

    const wallet = payload.wallet !== undefined && payload.wallet !== null
      ? String(payload.wallet).trim()
      : '';
    if (!wallet) {
      throw new AppError('wallet is required', 400, 'MISSING_WALLET');
    }
    if (!walletModel.findByName(wallet)) {
      throw new AppError(`Unknown wallet: "${wallet}"`, 400, 'UNKNOWN_WALLET');
    }

    let transferWallet = null;
    let category =
      payload.category !== undefined && payload.category !== null
        ? String(payload.category).trim()
        : '';

    if (type === 'Transfer') {
      transferWallet =
        payload.transfer_wallet !== undefined && payload.transfer_wallet !== null
          ? String(payload.transfer_wallet).trim()
          : '';
      if (!transferWallet) {
        throw new AppError(
          'Transfer requires a destination transfer_wallet',
          400,
          'INVALID_TRANSFER'
        );
      }
      if (transferWallet === wallet) {
        throw new AppError(
          'Transfer source and destination wallets must be distinct',
          400,
          'INVALID_TRANSFER'
        );
      }
      if (!walletModel.findByName(transferWallet)) {
        throw new AppError(
          `Unknown destination wallet: "${transferWallet}"`,
          400,
          'UNKNOWN_WALLET'
        );
      }
      category = category || 'Transfer';
    } else {
      transferWallet = null;
      category = category || 'Miscellaneous';
    }

    const currency =
      payload.currency !== undefined && payload.currency !== null && String(payload.currency).trim()
        ? String(payload.currency).trim()
        : DEFAULT_CURRENCY;

    const memo =
      payload.memo !== undefined && payload.memo !== null ? String(payload.memo) : '';
    const notes =
      payload.notes !== undefined && payload.notes !== null ? String(payload.notes) : '';
    const fee =
      type === 'Transfer' && payload.fee !== undefined && payload.fee !== null && payload.fee !== ''
        ? Number(payload.fee)
        : 0;
    if (!Number.isFinite(fee) || fee < 0) {
      throw new AppError('fee must be a non-negative finite number', 400, 'INVALID_AMOUNT');
    }
    const receipt_image =
      typeof payload.receipt_image === 'string' && payload.receipt_image.startsWith('data:image/')
        ? payload.receipt_image.slice(0, 500000)
        : null;

    return {
      date: isoDate,
      type,
      category,
      amount,
      currency,
      memo,
      notes,
      fee,
      receipt_image,
      wallet,
      transfer_wallet: transferWallet
    };
  }

  function list(query = {}) {
    const clean = (v) => (v !== undefined && v !== null && String(v).trim() !== '' ? String(v).trim() : undefined);

    const type = clean(query.type);
    if (type && !VALID_TRANSACTION_TYPES.includes(type)) {
      throw new AppError('Invalid transaction type filter', 400, 'INVALID_TRANSACTION_TYPE');
    }

    const category = clean(query.category);
    const wallet = clean(query.wallet);
    const tag = clean(query.tag);
    const search =
      query.search !== undefined && query.search !== null && String(query.search) !== ''
        ? String(query.search)
        : undefined;

    const rawFrom = clean(query.from);
    const rawTo = clean(query.to);
    let from;
    let to;

    if (rawFrom) {
      from = toIsoDate(rawFrom, { fallbackNow: false, endOfDay: false });
      if (!from) throw new AppError('Invalid from date', 400, 'INVALID_DATE');
    }
    if (rawTo) {
      to = toIsoDate(rawTo, { fallbackNow: false, endOfDay: true });
      if (!to) throw new AppError('Invalid to date', 400, 'INVALID_DATE');
    }

    let limit;
    let offset;

    if (clean(query.limit) !== undefined) {
      const rawLimit = clean(query.limit);
      if (!/^\d+$/.test(rawLimit) || parseInt(rawLimit, 10) <= 0) {
        throw new AppError('limit must be a positive integer', 400, 'INVALID_PAGINATION');
      }
      limit = parseInt(rawLimit, 10);
    }

    if (clean(query.offset) !== undefined) {
      const rawOffset = clean(query.offset);
      if (!/^\d+$/.test(rawOffset) || parseInt(rawOffset, 10) < 0) {
        throw new AppError('offset must be a non-negative integer', 400, 'INVALID_PAGINATION');
      }
      offset = parseInt(rawOffset, 10);
    }

    if (clean(query.page) !== undefined) {
      const rawPage = clean(query.page);
      if (!/^\d+$/.test(rawPage) || parseInt(rawPage, 10) <= 0) {
        throw new AppError('page must be a positive integer', 400, 'INVALID_PAGINATION');
      }
      const page = parseInt(rawPage, 10);
      if (limit === undefined) {
        limit = 50;
      }
      offset = (page - 1) * limit;
    }

    return transactionModel.findAll({
      type,
      category,
      wallet,
      from,
      to,
      search,
      tag,
      limit,
      offset
    });
  }

  function create(payload = {}) {
    const validated = validateTransactionInput(payload, { isUpdate: false });
    return transactionModel.create(validated);
  }

  function createSplitExpense(payload = {}) {
    const totalAmount = Number(payload.total_amount ?? payload.amount);
    if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
      throw new AppError('total_amount must be a positive number', 400, 'INVALID_AMOUNT');
    }

    const split = payload.split || {};
    const person = String(split.person || payload.person || '').trim();
    if (!person) {
      throw new AppError('Split person name is required', 400, 'INVALID_NAME');
    }

    let myShare = Number(split.my_share ?? payload.my_share);
    const splitWays = Number(split.ways ?? payload.ways);
    if ((!Number.isFinite(myShare) || myShare <= 0) && Number.isFinite(splitWays) && splitWays >= 2) {
      myShare = Math.round((totalAmount / splitWays) * 100) / 100;
    }
    if (!Number.isFinite(myShare) || myShare <= 0 || myShare >= totalAmount) {
      throw new AppError('my_share must be greater than 0 and less than total_amount', 400, 'INVALID_SPLIT');
    }

    const lentAmount = Math.round((totalAmount - myShare) * 100) / 100;
    const baseMemo = payload.memo !== undefined && payload.memo !== null ? String(payload.memo).trim() : '';
    const splitMemo = baseMemo ? `${baseMemo} (Split w/ ${person})` : `Split bill with ${person}`;
    const validated = validateTransactionInput(
      { ...payload, type: 'Expense', amount: myShare, memo: splitMemo },
      { isUpdate: false }
    );

    db.exec('BEGIN IMMEDIATE');
    try {
      const transaction = transactionModel.create(validated);
      const debt = debtModel.create({
        person,
        type: 'Lent',
        amount: lentAmount,
        due_date: split.due_date || null,
        note: split.note || `Split from ${validated.category}: ${baseMemo || 'Shared expense'} (Total ${totalAmount})`
      });
      db.exec('COMMIT');
      return { transaction, debt, total_amount: totalAmount, my_share: myShare, lent_amount: lentAmount };
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }
  }

  function bulkAction({ action, ids, category, tag } = {}) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new AppError('ids must be a non-empty array', 400, 'INVALID_INPUT');
    }
    const cleanIds = [...new Set(ids.map((n) => parseInt(n, 10)).filter((n) => Number.isInteger(n) && n > 0))];
    if (cleanIds.length === 0) {
      throw new AppError('No valid transaction ids provided', 400, 'INVALID_ID');
    }

    if (!['delete', 'category', 'tag'].includes(action)) {
      throw new AppError('action must be delete, category, or tag', 400, 'INVALID_ACTION');
    }
    if (action === 'category' && (!category || !String(category).trim())) {
      throw new AppError('category is required for bulk category update', 400, 'INVALID_CATEGORY');
    }
    if (action === 'tag' && (!tag || !String(tag).replace(/^#/, '').trim())) {
      throw new AppError('tag is required for bulk tag action', 400, 'INVALID_TAG');
    }

    let affected = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (action === 'delete') {
        for (const id of cleanIds) {
          if (transactionModel.remove(id)) affected += 1;
        }
      } else if (action === 'category') {
        const nextCat = String(category).trim();
        for (const id of cleanIds) {
          const existing = transactionModel.findById(id);
          if (!existing || existing.type === 'Transfer') continue;
          transactionModel.update(id, { ...existing, category: nextCat });
          affected += 1;
        }
      } else if (action === 'tag') {
        const cleanTag = String(tag).replace(/^#/, '').trim();
        const now = new Date().toISOString();
        db.prepare('INSERT OR IGNORE INTO tags (name, color, created_at) VALUES (?, ?, ?)').run(cleanTag, '#059669', now);
        const tagRow = db.prepare('SELECT id FROM tags WHERE LOWER(name) = LOWER(?)').get(cleanTag);
        const linkStmt = db.prepare('INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id) VALUES (?, ?)');
        for (const id of cleanIds) {
          const existing = transactionModel.findById(id);
          if (!existing) continue;
          if (tagRow) linkStmt.run(id, tagRow.id);
          const tagToken = `#${cleanTag}`;
          if (!String(existing.memo || '').toLowerCase().includes(tagToken.toLowerCase())) {
            const nextMemo = `${existing.memo ? `${existing.memo} ` : ''}${tagToken}`.trim();
            transactionModel.update(id, { ...existing, memo: nextMemo });
          }
          affected += 1;
        }
      }
      db.exec('COMMIT');
      return { ok: true, action, affected };
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }
  }

  function update(id, payload = {}) {
    const existing = transactionModel.findById(id);
    if (!existing) {
      throw new AppError('Transaction not found', 404, 'NOT_FOUND');
    }

    const merged = {
      date: payload.date !== undefined ? payload.date : existing.date,
      type: payload.type !== undefined ? payload.type : existing.type,
      category: payload.category !== undefined ? payload.category : existing.category,
      amount: payload.amount !== undefined ? payload.amount : existing.amount,
      currency: payload.currency !== undefined ? payload.currency : existing.currency,
      memo: payload.memo !== undefined ? payload.memo : existing.memo,
      notes: payload.notes !== undefined ? payload.notes : (existing.notes || ''),
      fee: payload.fee !== undefined ? payload.fee : (existing.fee || 0),
      receipt_image: payload.receipt_image !== undefined ? payload.receipt_image : (existing.receipt_image || null),
      wallet: payload.wallet !== undefined ? payload.wallet : existing.wallet,
      transfer_wallet:
        payload.transfer_wallet !== undefined ? payload.transfer_wallet : existing.transfer_wallet
    };

    const validated = validateTransactionInput(merged, { isUpdate: true });
    return transactionModel.update(id, validated);
  }

  function remove(id) {
    const deleted = transactionModel.remove(id);
    if (!deleted) {
      throw new AppError('Transaction not found', 404, 'NOT_FOUND');
    }
    return { ok: true, id };
  }

  return {
    list,
    create,
    createSplitExpense,
    bulkAction,
    update,
    remove
  };
}

module.exports = { createTransactionService };
