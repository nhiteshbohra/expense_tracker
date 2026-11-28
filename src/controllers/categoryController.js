'use strict';

const { AppError, asyncHandler } = require('../utils/errors');
const { VALID_CATEGORY_TYPES } = require('../config/constants');
const { createCategoryModel } = require('../models/categoryModel');

function parsePositiveId(rawId) {
  if (!/^\d+$/.test(String(rawId)) || Number(rawId) <= 0) {
    throw new AppError('Invalid category id', 400, 'INVALID_ID');
  }
  return Number(rawId);
}

function createCategoryController({ db, sseService }) {
  const categoryModel = createCategoryModel(db);

  const list = asyncHandler((req, res) => {
    const rawType = req.query.type;
    let type;
    if (rawType !== undefined && String(rawType).trim() !== '') {
      type = String(rawType).trim();
      if (!VALID_CATEGORY_TYPES.includes(type)) {
        throw new AppError('type must be Expense or Income', 400, 'INVALID_CATEGORY_TYPE');
      }
    }
    res.json(categoryModel.findAll({ type }));
  });

  const create = asyncHandler((req, res) => {
    const body = req.body || {};
    const name = body.name !== undefined && body.name !== null ? String(body.name).trim() : '';
    const type = body.type !== undefined && body.type !== null ? String(body.type).trim() : '';

    if (!name) {
      throw new AppError('Category name is required', 400, 'INVALID_NAME');
    }
    if (!VALID_CATEGORY_TYPES.includes(type)) {
      throw new AppError('type must be Expense or Income', 400, 'INVALID_CATEGORY_TYPE');
    }

    if (categoryModel.findByName(name)) {
      throw new AppError(`Category "${name}" already exists`, 409, 'CONFLICT');
    }

    const created = categoryModel.create({
      name,
      type,
      color: body.color || '#8b5cf6',
      icon: body.icon || 'tag',
      parent_id: body.parent_id ? Number(body.parent_id) : null
    });
    sseService.broadcast('category_created', created);
    res.status(201).json(created);
  });

  const update = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const body = req.body || {};
    const name = body.name !== undefined ? String(body.name).trim() : undefined;
    if (name !== undefined && !name) {
      throw new AppError('Category name is required', 400, 'INVALID_NAME');
    }
    const existing = categoryModel.findById(id);
    if (!existing) throw new AppError('Category not found', 404, 'NOT_FOUND');
    if (name && name !== existing.name && categoryModel.findByName(name)) {
      throw new AppError(`Category "${name}" already exists`, 409, 'CONFLICT');
    }
    const updated = categoryModel.update(id, {
      name,
      color: body.color,
      icon: body.icon,
      parent_id: body.parent_id !== undefined ? (body.parent_id ? Number(body.parent_id) : null) : undefined
    });
    sseService.broadcast('category_updated', updated);
    res.json(updated);
  });

  const remove = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const deleted = categoryModel.remove(id);
    if (!deleted) {
      throw new AppError('Category not found', 404, 'NOT_FOUND');
    }
    sseService.broadcast('category_deleted', { id });
    res.json({ ok: true, id });
  });

  return { list, create, update, remove };
}

module.exports = { createCategoryController };
