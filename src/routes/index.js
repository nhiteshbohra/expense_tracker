'use strict';

const express = require('express');
const { createEventController } = require('../controllers/eventController');
const { createTransactionRoutes } = require('./transactions');
const { createWalletRoutes } = require('./wallets');
const { createCategoryRoutes } = require('./categories');
const { createBudgetRoutes } = require('./budgets');
const { createRecurringRoutes } = require('./recurring');
const { createDebtRoutes } = require('./debts');
const { createGoalRoutes } = require('./goals');
const { createTemplateRoutes } = require('./templates');
const { createAnalyticsRoutes } = require('./analytics');
const { createCsvRoutes } = require('./csv');
const { createSyncRoutes } = require('./sync');
const { createUpdateRoutes } = require('./updates');
const { createYearlyRoutes } = require('./yearly');

function createApiRouter({ db, sseService }) {
  const router = express.Router();
  const eventController = createEventController({ db, sseService });

  router.get('/', (req, res) => {
    res.json({
      ok: true,
      service: 'Money Manager Expense Tracker API',
      endpoints: [
        '/api/health',
        '/api/events',
        '/api/transactions',
        '/api/transactions/split',
        '/api/transactions/bulk',
        '/api/wallets',
        '/api/categories',
        '/api/budgets',
        '/api/recurring',
        '/api/recurring/upcoming',
        '/api/recurring/process-due',
        '/api/debts',
        '/api/goals',
        '/api/templates',
        '/api/summary',
        '/api/export/csv',
        '/api/import/csv',
        '/api/devices/self',
        '/api/devices',
        '/api/devices/diagnostics',
        '/api/devices/nearby',
        '/api/pairing/create',
        '/api/pairing/request',
        '/api/pairing/pending',
        '/api/pairing/initiate',
        '/api/pairing/join-remote',
        '/api/pairing/pair-nearby',
        '/api/sync/sessions',
        '/api/conflicts',
        '/api/backups',
        '/api/tags',
        '/api/settings',
        '/api/years',
        '/api/app/update-check',
        '/api/app/apply-update'
      ]
    });
  });

  router.get('/health', eventController.health);
  router.get('/events', eventController.stream);

  router.use('/transactions', createTransactionRoutes({ db, sseService }));
  router.use('/wallets', createWalletRoutes({ db, sseService }));
  router.use('/categories', createCategoryRoutes({ db, sseService }));
  router.use('/budgets', createBudgetRoutes({ db, sseService }));
  router.use('/recurring', createRecurringRoutes({ db, sseService }));
  router.use('/debts', createDebtRoutes({ db, sseService }));
  router.use('/goals', createGoalRoutes({ db, sseService }));
  router.use('/templates', createTemplateRoutes({ db, sseService }));
  router.use('/', createAnalyticsRoutes({ db }));
  router.use('/', createCsvRoutes({ db, sseService }));
  router.use('/', createSyncRoutes({ db, sseService }));
  router.use('/years', createYearlyRoutes({ db, sseService }));
  router.use('/app', createUpdateRoutes());

  return router;
}

module.exports = { createApiRouter };
