'use strict';

const express = require('express');
const { createRecurringController } = require('../controllers/recurringController');

function createRecurringRoutes({ db, sseService }) {
  const router = express.Router();
  const controller = createRecurringController({ db, sseService });

  router.get('/', controller.list);
  router.post('/', controller.create);
  router.post('/:id/execute', controller.execute);
  router.put('/:id/toggle', controller.toggle);
  router.delete('/:id', controller.remove);

  return router;
}

module.exports = { createRecurringRoutes };
