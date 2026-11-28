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

  const upcoming = asyncHandler((req, res) => {
    const days = req.query.days !== undefined ? Number(req.query.days) : 3;
    res.json(recurringService.getUpcoming(days));
  });

  const processDue = asyncHandler((req, res) => {
    const result = recurringService.processDueAutoPost(req.body && req.body.asOfDate);
    if (result.postedCount > 0) {
      sseService.broadcast('recurring_auto_posted', result);
    }
    res.json(result);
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
    const updated = recurringService.toggle(id, body.active, body.auto_post);
    sseService.broadcast('recurring_toggled', updated);
    res.json(updated);
  });

  const remove = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const result = recurringService.remove(id);
    sseService.broadcast('recurring_deleted', { id });
    res.json(result);
  });

  return { list, upcoming, processDue, create, execute, toggle, remove };
}

module.exports = { createRecurringController };
