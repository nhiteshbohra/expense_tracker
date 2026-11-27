'use strict';

const express = require('express');
const { createBudgetController } = require('../controllers/budgetController');

function createBudgetRoutes({ db, sseService }) {
  const router = express.Router();
  const controller = createBudgetController({ db, sseService });

  router.get('/', controller.list);
  router.post('/', controller.upsert);
  router.delete('/:id', controller.remove);

  return router;
}

module.exports = { createBudgetRoutes };
