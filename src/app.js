'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');

const { initDatabase } = require('./config/database');
const { seedDatabase } = require('./services/seedService');
const { createSseService } = require('./services/sseService');
const { createApiRouter } = require('./routes');
const { AppError, errorHandler } = require('./utils/errors');

/**
 * Resolve default CSV seed path (prefers CSV_2026_11_28_01_18_50.csv or latest CSV_*.csv in rootDir).
 */
function resolveDefaultCsvPath(rootDir) {
  const preferred = path.join(rootDir, 'CSV_2026_11_28_01_18_50.csv');
  if (fs.existsSync(preferred)) return preferred;
  const csvFiles = fs.readdirSync(rootDir).filter((f) => /^CSV_.*\.csv$/i.test(f)).sort().reverse();
  return csvFiles.length > 0 ? path.join(rootDir, csvFiles[0]) : path.join(rootDir, 'CSV_2026_11_28_12_27_20.csv');
}

/**
 * Create isolated Express application instance backed by SQLite + SSE.
 * @param {{ dbPath?: string, csvPath?: string, seed?: boolean }} [options]
 * @returns {{ app: import('express').Express, db: import('node:sqlite').DatabaseSync, close: () => void }}
 */
function createApp({ dbPath, csvPath, seed = true } = {}) {
  const rootDir = path.resolve(__dirname, '..');
  const resolvedDbPath = dbPath || path.join(rootDir, 'expenses.db');
  const resolvedCsvPath =
    csvPath !== undefined ? csvPath : resolveDefaultCsvPath(rootDir);

  const db = initDatabase(resolvedDbPath);
  if (seed) {
    seedDatabase(db, { csvPath: resolvedCsvPath, seed: true });
  }

  const sseService = createSseService();
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '10mb' }));
  app.use(express.text({ type: ['text/csv', 'text/plain'], limit: '10mb' }));

  app.use('/api', createApiRouter({ db, sseService }));
  app.use('/api', (req, res, next) => {
    next(new AppError('API endpoint not found', 404, 'NOT_FOUND'));
  });

  const publicDir = path.join(rootDir, 'public');
  if (fs.existsSync(publicDir)) {
    app.use(express.static(publicDir));
  } else {
    const serveRootFile = (routePath, fileName) => {
      app.get(routePath, (req, res, next) => {
        const target = path.join(rootDir, fileName);
        if (fs.existsSync(target)) {
          return res.sendFile(target);
        }
        return next();
      });
    };

    serveRootFile('/', 'index.html');
    serveRootFile('/index.html', 'index.html');
    serveRootFile('/manifest.json', 'manifest.json');
    serveRootFile('/sw.js', 'sw.js');
  }

  app.use(errorHandler);

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    sseService.close();
    try {
      db.close();
    } catch (_) {}
  }

  return { app, db, close };
}

module.exports = { createApp };
