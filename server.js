'use strict';
require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const path    = require('path');

const db     = require('./db');
const parser = require('./parser');

const app  = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(__dirname)); // serves index.html

// ── SSE — Server-Sent Events ──────────────────────────────────────────────────
const sseClients = new Set();

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(msg);
    } catch (e) {
      sseClients.delete(res);
    }
  }
}

app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.flushHeaders();

  const hb = setInterval(() => {
    try { res.write(': heartbeat\n\n'); } catch (e) { clearInterval(hb); }
  }, 30000);

  sseClients.add(res);

  req.on('close', () => {
    sseClients.delete(res);
    clearInterval(hb);
  });
});

// Endpoint for external processes (e.g. standalone Discord Bot) to broadcast SSE
app.post('/api/events-internal', (req, res) => {
  try {
    const { event, data } = req.body;
    if (event && data) {
      broadcast(event, data);
    } else if (req.body) {
      broadcast('new_transaction', req.body);
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── REST API Routes ───────────────────────────────────────────────────────────
app.get('/api/transactions', (req, res) => {
  try {
    const { type, category, wallet, from, to, search, limit, page } = req.query;
    
    let offset = req.query.offset;
    if (page && limit) {
      offset = (parseInt(page, 10) - 1) * parseInt(limit, 10);
    }

    const result = db.getAll({
      type, category, wallet, from, to, search,
      limit: limit ? parseInt(limit, 10) : undefined,
      offset: offset ? parseInt(offset, 10) : undefined
    });

    if (result && typeof result === 'object' && result.total !== undefined) {
      return res.json({ ok: true, data: result.data, total: result.total, limit: result.limit, offset: result.offset });
    }

    res.json({ ok: true, data: result, count: result.length });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/transactions', (req, res) => {
  try {
    const { date, type, category, amount, currency, memo, wallet } = req.body;

    if (!type || !category || amount === undefined || !wallet) {
      return res.status(400).json({
        ok: false,
        error: 'Missing required fields: type, category, amount, wallet'
      });
    }
    if (!['Expense', 'Income'].includes(type)) {
      return res.status(400).json({ ok: false, error: 'type must be Expense or Income' });
    }

    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount)) {
      return res.status(400).json({ ok: false, error: 'amount must be a valid number' });
    }

    const row = db.insert({
      date,
      type,
      category,
      amount: parsedAmount,
      currency: currency || 'INR',
      memo: memo || '',
      wallet
    });

    broadcast('new_transaction', row);
    res.status(201).json({ ok: true, data: row });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.put('/api/transactions/:id', (req, res) => {
  try {
    const updated = db.updateById(req.params.id, req.body);
    if (!updated) {
      return res.status(404).json({ ok: false, error: 'Transaction not found' });
    }
    broadcast('update_transaction', updated);
    res.json({ ok: true, data: updated });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/transactions/batch', (req, res) => {
  try {
    const { transactions } = req.body;
    if (!Array.isArray(transactions) || transactions.length === 0) {
      return res.status(400).json({ ok: false, error: 'transactions must be a non-empty array' });
    }

    const insertedRows = db.insertBatch(transactions);
    for (const r of insertedRows) {
      broadcast('new_transaction', r);
    }

    res.status(201).json({ ok: true, count: insertedRows.length, data: insertedRows });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get('/api/summary', (req, res) => {
  try {
    res.json({ ok: true, data: db.getSummary() });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.delete('/api/transactions/:id', (req, res) => {
  try {
    db.deleteById(req.params.id);
    broadcast('delete_transaction', { id: req.params.id });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get('/api/health', (req, res) => res.json({ ok: true, uptime: process.uptime() }));

// Start HTTP Server
app.listen(PORT, () => {
  console.log(`\n============================================================`);
  console.log(`⚡ Hermes Web Dashboard & API running at: http://localhost:${PORT}`);
  console.log(`============================================================\n`);
});
