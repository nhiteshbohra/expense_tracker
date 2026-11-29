'use strict';

const { asyncHandler } = require('../utils/errors');
const { createYearlyService } = require('../services/yearlyService');

function createYearlyController({ db, sseService }) {
  const yearlyService = createYearlyService(db);

  const list = asyncHandler((req, res) => {
    const mode = req.query.mode === 'fy' ? 'fy' : 'calendar';
    res.json(yearlyService.listYears({ mode }));
  });

  const getTransactions = asyncHandler((req, res) => {
    const mode = req.query.mode === 'fy' ? 'fy' : 'calendar';
    res.json(yearlyService.getYearTransactions(req.params.periodKey, { mode }));
  });

  const exportCsv = asyncHandler((req, res) => {
    const mode = req.query.mode === 'fy' ? 'fy' : 'calendar';
    const { fileName, csv } = yearlyService.exportYearCsv(req.params.periodKey, { mode });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(csv);
  });

  const backup = asyncHandler((req, res) => {
    const body = req.body || {};
    const result = yearlyService.backupYear(req.params.periodKey, {
      mode: body.mode === 'fy' ? 'fy' : 'calendar',
      passphrase: body.passphrase,
      backupDir: body.backupDir
    });
    res.status(201).json(result);
  });

  const closeYear = asyncHandler((req, res) => {
    const body = req.body || {};
    const result = yearlyService.closeAndRolloverYear(req.params.periodKey, {
      mode: body.mode === 'fy' ? 'fy' : 'calendar',
      passphrase: body.passphrase,
      backupDir: body.backupDir
    });
    sseService.broadcast('year_closed', result);
    res.json(result);
  });

  const restoreYear = asyncHandler((req, res) => {
    const result = yearlyService.restoreArchivedYear(req.params.periodKey);
    sseService.broadcast('year_restored', result);
    res.json(result);
  });

  return { list, getTransactions, exportCsv, backup, closeYear, restoreYear };
}

module.exports = { createYearlyController };
