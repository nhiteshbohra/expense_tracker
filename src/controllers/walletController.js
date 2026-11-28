'use strict';

const { AppError, asyncHandler } = require('../utils/errors');
const { createWalletService } = require('../services/walletService');

function parsePositiveId(rawId) {
  if (!/^\d+$/.test(String(rawId)) || Number(rawId) <= 0) {
    throw new AppError('Invalid wallet id', 400, 'INVALID_ID');
  }
  return Number(rawId);
}

function createWalletController({ db, sseService }) {
  const walletService = createWalletService(db);

  const list = asyncHandler((req, res) => {
    res.json(walletService.list());
  });

  const create = asyncHandler((req, res) => {
    const created = walletService.create(req.body || {});
    sseService.broadcast('wallet_created', created);
    res.status(201).json(created);
  });

  const update = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const updated = walletService.update(id, req.body || {});
    sseService.broadcast('wallet_updated', updated);
    res.json(updated);
  });

  const adjustBalance = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const result = walletService.adjustBalance(id, req.body?.target_balance);
    sseService.broadcast('wallet_updated', result.wallet);
    res.json(result);
  });

  const remove = asyncHandler((req, res) => {
    const id = parsePositiveId(req.params.id);
    const result = walletService.remove(id);
    sseService.broadcast('wallet_deleted', { id });
    res.json(result);
  });

  return { list, create, update, adjustBalance, remove };
}

module.exports = { createWalletController };
