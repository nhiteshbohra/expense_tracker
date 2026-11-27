'use strict';

const express = require('express');
const { createCsvController } = require('../controllers/csvController');

function createCsvRoutes({ db, sseService }) {
  const router = express.Router();
  const controller = createCsvController({ db, sseService });

  router.get('/export/csv', controller.exportCsv);
  router.post('/import/csv', controller.importCsv);

  return router;
}

module.exports = { createCsvRoutes };
