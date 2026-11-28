'use strict';

const { asyncHandler } = require('../utils/errors');
const { createAnalyticsService } = require('../services/analyticsService');

function createAnalyticsController({ db }) {
  const analyticsService = createAnalyticsService(db);

  const summary = asyncHandler((req, res) => {
    const data = analyticsService.getSummary({
      from: req.query.from,
      to: req.query.to,
      tag: req.query.tag
    });
    res.json(data);
  });

  return { summary };
}

module.exports = { createAnalyticsController };
