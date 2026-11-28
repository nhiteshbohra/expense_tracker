'use strict';

const { AppError, asyncHandler } = require('../utils/errors');
const { createTemplateService } = require('../services/templateService');

function parsePositiveId(rawId) {
  if (!/^\d+$/.test(String(rawId)) || Number(rawId) <= 0) {
    throw new AppError('Invalid template id', 400, 'INVALID_ID');
  }
  return Number(rawId);
}

function createTemplateController({ db, sseService }) {
  const templateService = createTemplateService(db);

  const list = asyncHandler((req, res) => {
    res.json(templateService.list());
  });

  const create = asyncHandler((req, res) => {
    const created = templateService.create(req.body || {});
    sseService.broadcast('template_created', created);
    res.status(201).json(created);
  });

  const update = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const updated = templateService.update(id, req.body || {});
    sseService.broadcast('template_updated', updated);
    res.json(updated);
  });

  const remove = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const result = templateService.remove(id);
    sseService.broadcast('template_deleted', { id });
    res.json(result);
  });

  return { list, create, update, remove };
}

module.exports = { createTemplateController };
