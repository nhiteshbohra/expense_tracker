'use strict';

const { AppError } = require('../utils/errors');
const { VALID_CATEGORY_TYPES, DEFAULT_WALLET } = require('../config/constants');
const { createTemplateModel } = require('../models/templateModel');
const { createWalletModel } = require('../models/walletModel');

function createTemplateService(db) {
  const templateModel = createTemplateModel(db);
  const walletModel = createWalletModel(db);

  function list() {
    return templateModel.findAll();
  }

  function validatePayload(payload = {}) {
    const name = payload.name !== undefined && payload.name !== null ? String(payload.name).trim() : '';
    if (!name) {
      throw new AppError('Template name is required', 400, 'INVALID_NAME');
    }

    const type = payload.type !== undefined && payload.type !== null ? String(payload.type).trim() : '';
    if (!VALID_CATEGORY_TYPES.includes(type)) {
      throw new AppError('type must be Expense or Income', 400, 'INVALID_TRANSACTION_TYPE');
    }

    const category =
      payload.category !== undefined && payload.category !== null
        ? String(payload.category).trim()
        : '';
    if (!category) {
      throw new AppError('category is required', 400, 'INVALID_CATEGORY');
    }

    const amount = Number(payload.amount);
    if (
      payload.amount === undefined ||
      payload.amount === null ||
      payload.amount === '' ||
      !Number.isFinite(amount) ||
      amount <= 0
    ) {
      throw new AppError('amount must be a positive number', 400, 'INVALID_AMOUNT');
    }

    const wallet =
      payload.wallet !== undefined && payload.wallet !== null && String(payload.wallet).trim()
        ? String(payload.wallet).trim()
        : DEFAULT_WALLET;
    if (!walletModel.findByName(wallet)) {
      throw new AppError(`Unknown wallet: "${wallet}"`, 400, 'UNKNOWN_WALLET');
    }

    return {
      name,
      type,
      category,
      amount,
      wallet,
      memo: payload.memo !== undefined && payload.memo !== null ? String(payload.memo) : ''
    };
  }

  function create(payload = {}) {
    return templateModel.create(validatePayload(payload));
  }

  function update(id, payload = {}) {
    if (!templateModel.findById(id)) {
      throw new AppError('Template not found', 404, 'NOT_FOUND');
    }
    return templateModel.update(id, validatePayload(payload));
  }

  function remove(id) {
    const deleted = templateModel.remove(id);
    if (!deleted) {
      throw new AppError('Template not found', 404, 'NOT_FOUND');
    }
    return { ok: true, id };
  }

  return {
    list,
    create,
    update,
    remove
  };
}

module.exports = { createTemplateService };
