'use strict';

const express = require('express');
const { createYearlyController } = require('../controllers/yearlyController');

function createYearlyRoutes({ db, sseService }) {
  const router = express.Router();
  const controller = createYearlyController({ db, sseService });

  router.get('/', controller.list);
  router.get('/:periodKey/transactions', controller.getTransactions);
  router.get('/:periodKey/export/csv', controller.exportCsv);
  router.post('/:periodKey/backup', controller.backup);
  router.post('/:periodKey/close', controller.closeYear);
  router.post('/:periodKey/restore', controller.restoreYear);

  return router;
}

module.exports = { createYearlyRoutes };
