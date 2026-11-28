'use strict';

const express = require('express');
const { asyncHandler } = require('../utils/errors');
const { checkForUpdate, applyDesktopUpdate } = require('../services/updateService');

function createUpdateRoutes() {
  const router = express.Router();

  router.get(
    '/update-check',
    asyncHandler(async (_req, res) => {
      const info = await checkForUpdate();
      res.json(info);
    })
  );

  router.post(
    '/apply-update',
    asyncHandler(async (req, res) => {
      const { downloadUrl, assetName } = req.body || {};
      const result = await applyDesktopUpdate({ downloadUrl, assetName });
      res.json(result);
    })
  );

  return router;
}

module.exports = { createUpdateRoutes };
