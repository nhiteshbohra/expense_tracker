'use strict';

const { AppError, asyncHandler } = require('../utils/errors');
const { createDebtService } = require('../services/debtService');

function parsePositiveId(rawId) {
  if (!/^\d+$/.test(String(rawId)) || Number(rawId) <= 0) {
    throw new AppError('Invalid debt id', 400, 'INVALID_ID');
  }
  return Number(rawId);
}

function createDebtController({ db, sseService }) {
  const debtService = createDebtService(db);

  const list = asyncHandler((req, res) => {
    res.json(debtService.list());
  });

  const create = asyncHandler((req, res) => {
    const created = debtService.create(req.body || {});
    sseService.broadcast('debt_created', created);
    res.status(201).json(created);
  });

  const pay = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const body = req.body || {};
    const updated = debtService.pay(id, body.amount);
    sseService.broadcast('debt_payment', updated);
    res.json(updated);
  });

  const remove = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const result = debtService.remove(id);
    sseService.broadcast('debt_deleted', { id });
    res.json(result);
  });

  return { list, create, pay, remove };
}

module.exports = { createDebtController };
