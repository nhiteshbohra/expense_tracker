'use strict';

const express = require('express');
const { createTransactionController } = require('../controllers/transactionController');

function createTransactionRoutes({ db, sseService }) {
  const router = express.Router();
  const controller = createTransactionController({ db, sseService });

  router.get('/', controller.list);
  router.post('/', controller.create);
  router.post('/split', controller.createSplit);
  router.post('/bulk', controller.bulk);
  router.put('/:id', controller.update);
  router.delete('/:id', controller.remove);

  return router;
}

module.exports = { createTransactionRoutes };
