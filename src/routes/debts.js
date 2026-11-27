'use strict';

const express = require('express');
const { createDebtController } = require('../controllers/debtController');

function createDebtRoutes({ db, sseService }) {
  const router = express.Router();
  const controller = createDebtController({ db, sseService });

  router.get('/', controller.list);
  router.post('/', controller.create);
  router.post('/:id/pay', controller.pay);
  router.delete('/:id', controller.remove);

  return router;
}

module.exports = { createDebtRoutes };
