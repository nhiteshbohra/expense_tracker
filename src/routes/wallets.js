'use strict';

const express = require('express');
const { createWalletController } = require('../controllers/walletController');

function createWalletRoutes({ db, sseService }) {
  const router = express.Router();
  const controller = createWalletController({ db, sseService });

  router.get('/', controller.list);
  router.post('/', controller.create);
  router.put('/:id', controller.update);
  router.post('/:id/adjust', controller.adjustBalance);
  router.delete('/:id', controller.remove);

  return router;
}

module.exports = { createWalletRoutes };
