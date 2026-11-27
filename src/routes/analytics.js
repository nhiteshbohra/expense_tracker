'use strict';

const express = require('express');
const { createAnalyticsController } = require('../controllers/analyticsController');

function createAnalyticsRoutes({ db }) {
  const router = express.Router();
  const controller = createAnalyticsController({ db });

  router.get('/summary', controller.summary);

  return router;
}

module.exports = { createAnalyticsRoutes };
