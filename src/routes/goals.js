'use strict';

const express = require('express');
const { createGoalController } = require('../controllers/goalController');

function createGoalRoutes({ db, sseService }) {
  const router = express.Router();
  const controller = createGoalController({ db, sseService });

  router.get('/', controller.list);
  router.post('/', controller.create);
  router.post('/:id/add-funds', controller.addFunds);
  router.delete('/:id', controller.remove);

  return router;
}

module.exports = { createGoalRoutes };
