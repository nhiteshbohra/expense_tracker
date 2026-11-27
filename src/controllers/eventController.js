'use strict';

const { asyncHandler } = require('../utils/errors');
const { createTransactionModel } = require('../models/transactionModel');

function createEventController({ db, sseService }) {
  const transactionModel = createTransactionModel(db);

  const stream = (req, res) => {
    sseService.addClient(req, res);
  };

  const health = asyncHandler((req, res) => {
    res.json({
      ok: true,
      uptime: process.uptime(),
      transactions: transactionModel.countAll()
    });
  });

  return { stream, health };
}

module.exports = { createEventController };
