'use strict';

const { AppError, asyncHandler } = require('../utils/errors');
const { createBudgetService } = require('../services/budgetService');

function parsePositiveId(rawId) {
  if (!/^\d+$/.test(String(rawId)) || Number(rawId) <= 0) {
    throw new AppError('Invalid budget id', 400, 'INVALID_ID');
  }
  return Number(rawId);
}

function createBudgetController({ db, sseService }) {
  const budgetService = createBudgetService(db);

  const list = asyncHandler((req, res) => {
    res.json(budgetService.list());
  });

  const upsert = asyncHandler((req, res) => {
    const saved = budgetService.upsert(req.body || {});
    sseService.broadcast('budget_updated', saved);
    res.status(201).json(saved);
  });

  const remove = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const result = budgetService.remove(id);
    sseService.broadcast('budget_deleted', { id });
    res.json(result);
  });

  return { list, upsert, remove };
}

module.exports = { createBudgetController };
