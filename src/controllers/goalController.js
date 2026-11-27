'use strict';

const { AppError, asyncHandler } = require('../utils/errors');
const { createGoalService } = require('../services/goalService');

function parsePositiveId(rawId) {
  if (!/^\d+$/.test(String(rawId)) || Number(rawId) <= 0) {
    throw new AppError('Invalid goal id', 400, 'INVALID_ID');
  }
  return Number(rawId);
}

function createGoalController({ db, sseService }) {
  const goalService = createGoalService(db);

  const list = asyncHandler((req, res) => {
    res.json(goalService.list());
  });

  const create = asyncHandler((req, res) => {
    const created = goalService.create(req.body || {});
    sseService.broadcast('goal_created', created);
    res.status(201).json(created);
  });

  const addFunds = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const body = req.body || {};
    const updated = goalService.addFunds(id, body.amount);
    sseService.broadcast('goal_updated', updated);
    res.json(updated);
  });

  const remove = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const result = goalService.remove(id);
    sseService.broadcast('goal_deleted', { id });
    res.json(result);
  });

  return { list, create, addFunds, remove };
}

module.exports = { createGoalController };
