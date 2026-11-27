'use strict';

const { AppError, asyncHandler } = require('../utils/errors');
const { createRecurringService } = require('../services/recurringService');

function parsePositiveId(rawId) {
  if (!/^\d+$/.test(String(rawId)) || Number(rawId) <= 0) {
    throw new AppError('Invalid recurring id', 400, 'INVALID_ID');
  }
  return Number(rawId);
}

function createRecurringController({ db, sseService }) {
  const recurringService = createRecurringService(db);

  const list = asyncHandler((req, res) => {
    res.json(recurringService.list());
  });

  const create = asyncHandler((req, res) => {
    const created = recurringService.create(req.body || {});
    sseService.broadcast('recurring_created', created);
    res.status(201).json(created);
  });

  const execute = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const result = recurringService.execute(id);
    sseService.broadcast('recurring_executed', result);
    res.json(result);
  });

  const toggle = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const body = req.body || {};
    const updated = recurringService.toggle(id, body.active);
    sseService.broadcast('recurring_toggled', updated);
    res.json(updated);
  });

  const remove = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const result = recurringService.remove(id);
    sseService.broadcast('recurring_deleted', { id });
    res.json(result);
  });

  return { list, create, execute, toggle, remove };
}

module.exports = { createRecurringController };
