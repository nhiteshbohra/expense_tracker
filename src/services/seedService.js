'use strict';

const fs = require('fs');
const {
  DEFAULT_WALLETS,
  DEFAULT_CATEGORIES,
  DEFAULT_TEMPLATES,
  DEFAULT_GOALS,
  DEFAULT_BUDGETS
} = require('../config/constants');
const { createWalletModel } = require('../models/walletModel');
const { createCategoryModel } = require('../models/categoryModel');
const { createTemplateModel } = require('../models/templateModel');
const { createGoalModel } = require('../models/goalModel');
const { createBudgetModel } = require('../models/budgetModel');
const { createTransactionModel } = require('../models/transactionModel');
const { createCsvService } = require('./csvService');

/**
 * Idempotently seed default wallets, categories, templates, goals, budgets,
 * and import csvPath only when transactions table is empty.
 */
function seedDatabase(db, { csvPath, seed = true } = {}) {
  if (!seed) {
    return { seeded: false, transactionsImported: 0 };
  }

  const walletModel = createWalletModel(db);
  const categoryModel = createCategoryModel(db);
  const templateModel = createTemplateModel(db);
  const goalModel = createGoalModel(db);
  const budgetModel = createBudgetModel(db);
  const transactionModel = createTransactionModel(db);
  const csvService = createCsvService(db);

  if (walletModel.countAll() === 0) {
    for (const w of DEFAULT_WALLETS) {
      walletModel.createIfNotExists(w);
    }
  }

  if (categoryModel.countAll() === 0) {
    for (const c of DEFAULT_CATEGORIES) {
      categoryModel.createIfNotExists(c);
    }
  }

  if (templateModel.countAll() === 0) {
    for (const t of DEFAULT_TEMPLATES) {
      templateModel.create(t);
    }
  }

  if (goalModel.countAll() === 0) {
    for (const g of DEFAULT_GOALS) {
      goalModel.create(g);
    }
  }

  if (budgetModel.countAll() === 0) {
    for (const b of DEFAULT_BUDGETS) {
      budgetModel.upsert(b);
    }
  }

  let transactionsImported = 0;
  if (transactionModel.countAll() === 0 && csvPath && fs.existsSync(csvPath)) {
    const csvText = fs.readFileSync(csvPath, 'utf-8');
    const result = csvService.importCsv(csvText);
    transactionsImported = result.imported;
  }

  return { seeded: true, transactionsImported };
}

module.exports = { seedDatabase };
