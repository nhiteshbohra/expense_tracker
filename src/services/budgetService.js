'use strict';

const { AppError } = require('../utils/errors');
const { getMonthBounds } = require('../utils/dateUtils');
const { OVERALL_BUDGET_CATEGORY } = require('../config/constants');
const { createBudgetModel } = require('../models/budgetModel');
const { createCategoryModel } = require('../models/categoryModel');

function createBudgetService(db) {
  const budgetModel = createBudgetModel(db);
  const categoryModel = createCategoryModel(db);

  function list(refDate = new Date()) {
    const { monthStart, nextMonthStart } = getMonthBounds(refDate);
    return budgetModel.findAllWithSpent(monthStart, nextMonthStart);
  }

  function upsert(payload = {}) {
    const category =
      payload.category !== undefined && payload.category !== null
        ? String(payload.category).trim()
        : '';
    if (!category) {
      throw new AppError('Budget category is required', 400, 'INVALID_CATEGORY');
    }

    if (
      payload.monthly_limit === undefined ||
      payload.monthly_limit === null ||
      payload.monthly_limit === ''
    ) {
      throw new AppError('monthly_limit is required', 400, 'INVALID_AMOUNT');
    }
    const monthlyLimit = Number(payload.monthly_limit);
    if (!Number.isFinite(monthlyLimit) || monthlyLimit <= 0) {
      throw new AppError('monthly_limit must be a positive number', 400, 'INVALID_AMOUNT');
    }

    if (category !== OVERALL_BUDGET_CATEGORY) {
      const cat = categoryModel.findByName(category);
      if (cat && cat.type === 'Income') {
        throw new AppError(
          'Budgets can only be set for Expense categories or Overall',
          400,
          'INVALID_BUDGET_CATEGORY'
        );
      }
    }

    const saved = budgetModel.upsert({ category, monthly_limit: monthlyLimit });
    const enriched = list().find((b) => b.id === saved.id);
    return enriched || saved;
  }

  function remove(id) {
    const deleted = budgetModel.remove(id);
    if (!deleted) {
      throw new AppError('Budget not found', 404, 'NOT_FOUND');
    }
    return { ok: true, id };
  }

  return {
    list,
    upsert,
    remove
  };
}

module.exports = { createBudgetService };
