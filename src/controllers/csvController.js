'use strict';

const { AppError, asyncHandler } = require('../utils/errors');
const { createCsvService } = require('../services/csvService');

function createCsvController({ db, sseService }) {
  const csvService = createCsvService(db);

  const exportCsv = asyncHandler((req, res) => {
    const csv = csvService.exportCsv({
      type: req.query.type,
      category: req.query.category,
      wallet: req.query.wallet,
      from: req.query.from,
      to: req.query.to,
      search: req.query.search
    });

    const filename = `CSV_${new Date().toISOString().replace(/[-:T.]/g, '_').slice(0, 19)}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  });

  const importCsv = asyncHandler((req, res) => {
    let csvText = '';
    if (typeof req.body === 'string') {
      csvText = req.body;
    } else if (req.body && typeof req.body.csv === 'string') {
      csvText = req.body.csv;
    }

    if (!csvText.trim()) {
      throw new AppError('CSV content is required', 400, 'INVALID_CSV');
    }

    const result = csvService.importCsv(csvText);
    if (result.imported > 0) {
      sseService.broadcast('csv_imported', result);
    }
    res.json(result);
  });

  return { exportCsv, importCsv };
}

module.exports = { createCsvController };
