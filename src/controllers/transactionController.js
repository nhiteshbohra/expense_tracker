'use strict';

const { AppError, asyncHandler } = require('../utils/errors');
const { createTransactionService } = require('../services/transactionService');

function parsePositiveId(rawId) {
  if (!/^\d+$/.test(String(rawId))) {
    throw new AppError('Invalid transaction id', 400, 'INVALID_ID');
  }
  const id = Number(rawId);
  if (id <= 0) {
    throw new AppError('Invalid transaction id', 400, 'INVALID_ID');
  }
  return id;
}

function createTransactionController({ db, sseService }) {
  const transactionService = createTransactionService(db);

  const list = asyncHandler((req, res) => {
    const result = transactionService.list(req.query);
    res.json(result);
  });

  const create = asyncHandler((req, res) => {
    const created = transactionService.create(req.body || {});
    sseService.broadcast('transaction_created', created);
    res.status(201).json(created);
  });

  const createSplit = asyncHandler((req, res) => {
    const result = transactionService.createSplitExpense(req.body || {});
    sseService.broadcast('transaction_created', result.transaction);
    sseService.broadcast('debt_created', result.debt);
    res.status(201).json(result);
  });

  const bulk = asyncHandler((req, res) => {
    const result = transactionService.bulkAction(req.body || {});
    sseService.broadcast('transactions_bulk_updated', result);
    res.json(result);
  });

  const update = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const updated = transactionService.update(id, req.body || {});
    sseService.broadcast('transaction_updated', updated);
    res.json(updated);
  });

  const remove = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const result = transactionService.remove(id);
    sseService.broadcast('transaction_deleted', { id });
    res.json(result);
  });

  return { list, create, createSplit, bulk, update, remove };
}

module.exports = { createTransactionController };
