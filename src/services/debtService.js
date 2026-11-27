'use strict';

const { AppError } = require('../utils/errors');
const { VALID_DEBT_TYPES } = require('../config/constants');
const { createDebtModel } = require('../models/debtModel');

function createDebtService(db) {
  const debtModel = createDebtModel(db);

  function list() {
    return debtModel.findAll();
  }

  function create(payload = {}) {
    const person =
      payload.person !== undefined && payload.person !== null ? String(payload.person).trim() : '';
    if (!person) {
      throw new AppError('Person name is required', 400, 'INVALID_NAME');
    }

    const type = payload.type !== undefined && payload.type !== null ? String(payload.type).trim() : '';
    if (!VALID_DEBT_TYPES.includes(type)) {
      throw new AppError('type must be Lent or Borrowed', 400, 'INVALID_DEBT_TYPE');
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

    return debtModel.create({
      person,
      type,
      amount,
      due_date: payload.due_date || null,
      note: payload.note !== undefined && payload.note !== null ? String(payload.note) : ''
    });
  }

  function pay(id, amount) {
    const existing = debtModel.findById(id);
    if (!existing) {
      throw new AppError('Debt record not found', 404, 'NOT_FOUND');
    }

    const payment = Number(amount);
    if (amount === undefined || amount === null || amount === '' || !Number.isFinite(payment) || payment <= 0) {
      throw new AppError('Payment amount must be a positive number', 400, 'INVALID_AMOUNT');
    }

    const newPaid = Math.min(
      existing.amount,
      Math.round((existing.paid_amount + payment) * 100) / 100
    );
    const status = newPaid >= existing.amount ? 'Settled' : 'Partially Paid';

    return debtModel.updatePayment(id, newPaid, status);
  }

  function remove(id) {
    const deleted = debtModel.remove(id);
    if (!deleted) {
      throw new AppError('Debt record not found', 404, 'NOT_FOUND');
    }
    return { ok: true, id };
  }

  return {
    list,
    create,
    pay,
    remove
  };
}

module.exports = { createDebtService };
