'use strict';

const { AppError } = require('../utils/errors');
const { createGoalModel } = require('../models/goalModel');

function createGoalService(db) {
  const goalModel = createGoalModel(db);

  function list() {
    return goalModel.findAll();
  }

  function create(payload = {}) {
    const name = payload.name !== undefined && payload.name !== null ? String(payload.name).trim() : '';
    if (!name) {
      throw new AppError('Goal name is required', 400, 'INVALID_NAME');
    }

    const targetAmount = Number(payload.target_amount);
    if (
      payload.target_amount === undefined ||
      payload.target_amount === null ||
      payload.target_amount === '' ||
      !Number.isFinite(targetAmount) ||
      targetAmount <= 0
    ) {
      throw new AppError('target_amount must be a positive number', 400, 'INVALID_AMOUNT');
    }

    let savedAmount = 0;
    if (
      payload.saved_amount !== undefined &&
      payload.saved_amount !== null &&
      payload.saved_amount !== ''
    ) {
      savedAmount = Number(payload.saved_amount);
      if (!Number.isFinite(savedAmount) || savedAmount < 0) {
        throw new AppError('saved_amount must be a non-negative number', 400, 'INVALID_AMOUNT');
      }
    }

    return goalModel.create({
      name,
      target_amount: targetAmount,
      saved_amount: savedAmount,
      target_date: payload.target_date || null,
      image_url: payload.image_url || null
    });
  }

  function addFunds(id, amount) {
    const existing = goalModel.findById(id);
    if (!existing) {
      throw new AppError('Goal not found', 404, 'NOT_FOUND');
    }

    const addAmount = Number(amount);
    if (
      amount === undefined ||
      amount === null ||
      amount === '' ||
      !Number.isFinite(addAmount) ||
      addAmount <= 0
    ) {
      throw new AppError('Fund amount must be a positive number', 400, 'INVALID_AMOUNT');
    }

    const newSaved = Math.round((existing.saved_amount + addAmount) * 100) / 100;
    return goalModel.updateSavedAmount(id, newSaved);
  }

  function remove(id) {
    const deleted = goalModel.remove(id);
    if (!deleted) {
      throw new AppError('Goal not found', 404, 'NOT_FOUND');
    }
    return { ok: true, id };
  }

  return {
    list,
    create,
    addFunds,
    remove
  };
}

module.exports = { createGoalService };
