'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { generateUuid, generateDeviceKeys } = require('../services/cryptoService');

const TRANSACTIONS_DDL = `
  CREATE TABLE IF NOT EXISTS transactions (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    uuid                    TEXT UNIQUE,
    date                    TEXT    NOT NULL,
    type                    TEXT    NOT NULL CHECK(type IN ('Expense', 'Income', 'Transfer')),
    category                TEXT    NOT NULL,
    amount                  REAL    NOT NULL,
    amount_paise            INTEGER,
    currency                TEXT    NOT NULL DEFAULT 'INR',
    memo                    TEXT    NOT NULL DEFAULT '',
    notes                   TEXT    NOT NULL DEFAULT '',
    fee                     REAL    NOT NULL DEFAULT 0,
    receipt_image           TEXT    DEFAULT NULL,
    wallet                  TEXT    NOT NULL DEFAULT 'UPI',
    transfer_wallet         TEXT    DEFAULT NULL,
    origin_device_id        TEXT,
    last_modified_device_id TEXT,
    revision                INTEGER NOT NULL DEFAULT 1,
    updated_at              TEXT,
    deleted_at              TEXT    DEFAULT NULL,
    created_at              INTEGER NOT NULL DEFAULT (strftime('%s','now'))
  );
`;

const INDEX_DDL = `
  CREATE INDEX IF NOT EXISTS idx_txn_date ON transactions(date);
  CREATE INDEX IF NOT EXISTS idx_txn_type ON transactions(type);
  CREATE INDEX IF NOT EXISTS idx_txn_cat  ON transactions(category);
  CREATE INDEX IF NOT EXISTS idx_txn_wal  ON transactions(wallet);
  CREATE INDEX IF NOT EXISTS idx_txn_transfer_wal ON transactions(transfer_wallet);
  CREATE INDEX IF NOT EXISTS idx_txn_uuid ON transactions(uuid);
  CREATE INDEX IF NOT EXISTS idx_txn_deleted ON transactions(deleted_at);
`;

function createSchema(db) {
  db.exec(`
    ${TRANSACTIONS_DDL}

    CREATE TABLE IF NOT EXISTS wallets (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      name               TEXT UNIQUE NOT NULL,
      color              TEXT DEFAULT '#059669',
      icon               TEXT DEFAULT 'wallet',
      initial_balance    REAL NOT NULL DEFAULT 0.0,
      initial_paise      INTEGER NOT NULL DEFAULT 0,
      exclude_from_total INTEGER NOT NULL DEFAULT 0,
      archived           INTEGER NOT NULL DEFAULT 0,
      credit_limit       REAL NOT NULL DEFAULT 0.0,
      billing_day        INTEGER DEFAULT NULL,
      due_day            INTEGER DEFAULT NULL,
      created_at         INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS categories (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT UNIQUE NOT NULL,
      type       TEXT NOT NULL CHECK(type IN ('Expense', 'Income')),
      color      TEXT DEFAULT '#059669',
      icon       TEXT DEFAULT 'tag',
      parent_id  INTEGER DEFAULT NULL,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS budgets (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      category      TEXT UNIQUE NOT NULL,
      monthly_limit REAL NOT NULL,
      limit_paise   INTEGER NOT NULL DEFAULT 0,
      created_at    INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS recurring (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      name          TEXT NOT NULL,
      type          TEXT NOT NULL CHECK(type IN ('Expense', 'Income')),
      category      TEXT NOT NULL,
      amount        REAL NOT NULL,
      amount_paise  INTEGER NOT NULL DEFAULT 0,
      wallet        TEXT NOT NULL DEFAULT 'UPI',
      memo          TEXT DEFAULT '',
      frequency     TEXT NOT NULL CHECK(frequency IN ('daily', 'weekly', 'monthly', 'yearly')),
      next_run_date TEXT NOT NULL,
      active        INTEGER NOT NULL DEFAULT 1,
      auto_post     INTEGER NOT NULL DEFAULT 0,
      last_run_date TEXT,
      created_at    INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS debts (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      person      TEXT NOT NULL,
      type        TEXT NOT NULL CHECK(type IN ('Lent', 'Borrowed')),
      amount      REAL NOT NULL,
      amount_paise INTEGER NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0.0,
      paid_paise  INTEGER NOT NULL DEFAULT 0,
      due_date    TEXT,
      note        TEXT DEFAULT '',
      status      TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Partially Paid', 'Settled')),
      created_at  INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS goals (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      name          TEXT NOT NULL,
      target_amount REAL NOT NULL,
      target_paise  INTEGER NOT NULL DEFAULT 0,
      saved_amount  REAL NOT NULL DEFAULT 0.0,
      saved_paise   INTEGER NOT NULL DEFAULT 0,
      target_date   TEXT,
      image_url     TEXT,
      created_at    INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS templates (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      name         TEXT NOT NULL,
      type         TEXT NOT NULL CHECK(type IN ('Expense', 'Income')),
      category     TEXT NOT NULL,
      amount       REAL NOT NULL,
      amount_paise INTEGER NOT NULL DEFAULT 0,
      wallet       TEXT NOT NULL DEFAULT 'UPI',
      memo         TEXT DEFAULT '',
      created_at   INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    -- ── Multi-Device Synchronization, Pairing, Security & Backup Tables ─────
    CREATE TABLE IF NOT EXISTS local_device_identity (
      id              INTEGER PRIMARY KEY CHECK(id = 1),
      device_id       TEXT UNIQUE NOT NULL,
      device_name     TEXT NOT NULL,
      platform        TEXT NOT NULL,
      public_key      TEXT NOT NULL,
      private_key     TEXT NOT NULL,
      fingerprint     TEXT NOT NULL,
      next_sequence   INTEGER NOT NULL DEFAULT 1,
      created_at      TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS devices (
      device_id     TEXT PRIMARY KEY,
      device_name   TEXT NOT NULL,
      platform      TEXT NOT NULL,
      public_key    TEXT NOT NULL,
      fingerprint   TEXT NOT NULL,
      shared_secret TEXT NOT NULL,
      host          TEXT,
      port          INTEGER,
      status        TEXT NOT NULL DEFAULT 'Paired' CHECK(status IN ('Paired', 'Paused', 'Revoked')),
      paired_at     TEXT NOT NULL,
      last_seen_at  TEXT,
      last_sync_at  TEXT,
      revoked_at    TEXT
    );

    CREATE TABLE IF NOT EXISTS pairing_sessions (
      session_id           TEXT PRIMARY KEY,
      token_hash           TEXT NOT NULL,
      ephemeral_public_key TEXT NOT NULL,
      ephemeral_private_key TEXT NOT NULL,
      remote_device_id     TEXT,
      remote_device_name   TEXT,
      remote_platform      TEXT,
      remote_public_key    TEXT,
      remote_fingerprint   TEXT,
      remote_ephemeral_key TEXT,
      remote_host          TEXT,
      remote_port          INTEGER,
      local_approved       INTEGER NOT NULL DEFAULT 0,
      remote_approved      INTEGER NOT NULL DEFAULT 0,
      status               TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Completed', 'Rejected', 'Expired')),
      expires_at           TEXT NOT NULL,
      created_at           TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_operations (
      operation_id     TEXT PRIMARY KEY,
      entity_type      TEXT NOT NULL,
      entity_id        TEXT NOT NULL,
      operation_type   TEXT NOT NULL CHECK(operation_type IN ('CREATE', 'UPDATE', 'DELETE')),
      origin_device_id TEXT NOT NULL,
      origin_sequence  INTEGER NOT NULL,
      schema_version   INTEGER NOT NULL DEFAULT 1,
      base_revision    INTEGER NOT NULL DEFAULT 0,
      changed_fields   TEXT NOT NULL DEFAULT '[]',
      payload          TEXT NOT NULL,
      created_at       TEXT NOT NULL,
      checksum         TEXT NOT NULL,
      UNIQUE(origin_device_id, origin_sequence)
    );
    CREATE INDEX IF NOT EXISTS idx_sync_ops_origin_seq ON sync_operations(origin_device_id, origin_sequence);
    CREATE INDEX IF NOT EXISTS idx_sync_ops_entity ON sync_operations(entity_type, entity_id);

    CREATE TABLE IF NOT EXISTS sync_cursors (
      peer_device_id   TEXT NOT NULL,
      origin_device_id TEXT NOT NULL,
      last_sequence    INTEGER NOT NULL DEFAULT 0,
      updated_at       TEXT NOT NULL,
      PRIMARY KEY(peer_device_id, origin_device_id)
    );

    CREATE TABLE IF NOT EXISTS sync_receipts (
      operation_id   TEXT NOT NULL,
      peer_device_id TEXT NOT NULL,
      received_at    TEXT NOT NULL,
      PRIMARY KEY(operation_id, peer_device_id)
    );

    CREATE TABLE IF NOT EXISTS sync_nonces (
      nonce      TEXT PRIMARY KEY,
      device_id  TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conflicts (
      conflict_id        TEXT PRIMARY KEY,
      entity_type        TEXT NOT NULL,
      entity_id          TEXT NOT NULL,
      field_name         TEXT NOT NULL,
      local_value        TEXT,
      remote_value       TEXT,
      local_operation_id TEXT,
      remote_operation_id TEXT,
      remote_device_id   TEXT,
      conflict_type      TEXT NOT NULL,
      status             TEXT NOT NULL DEFAULT 'Open' CHECK(status IN ('Open', 'Resolved')),
      resolution_choice  TEXT,
      resolved_at        TEXT,
      created_at         TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tombstones (
      entity_type      TEXT NOT NULL,
      entity_id        TEXT NOT NULL,
      deleted_at       TEXT NOT NULL,
      origin_device_id TEXT NOT NULL,
      operation_id     TEXT NOT NULL,
      PRIMARY KEY(entity_type, entity_id)
    );

    CREATE TABLE IF NOT EXISTS backup_history (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      backup_id    TEXT UNIQUE NOT NULL,
      file_path    TEXT NOT NULL,
      checksum     TEXT NOT NULL,
      encrypted    INTEGER NOT NULL DEFAULT 1,
      record_count INTEGER NOT NULL DEFAULT 0,
      created_at   TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tags (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT UNIQUE NOT NULL,
      color      TEXT DEFAULT '#059669',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transaction_tags (
      transaction_id INTEGER NOT NULL,
      tag_id         INTEGER NOT NULL,
      PRIMARY KEY(transaction_id, tag_id)
    );

    CREATE TABLE IF NOT EXISTS user_settings (
      key        TEXT PRIMARY KEY,
      value      TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_sessions (
      session_id      TEXT PRIMARY KEY,
      peer_device_id  TEXT NOT NULL,
      started_at      TEXT NOT NULL,
      ended_at        TEXT,
      pulled_count    INTEGER NOT NULL DEFAULT 0,
      pushed_count    INTEGER NOT NULL DEFAULT 0,
      conflicts_count INTEGER NOT NULL DEFAULT 0,
      status          TEXT NOT NULL CHECK(status IN ('Running', 'Success', 'Failed')),
      error_message   TEXT
    );

    CREATE TABLE IF NOT EXISTS database_snapshots (
      snapshot_id     TEXT PRIMARY KEY,
      checksum        TEXT NOT NULL,
      operation_count INTEGER NOT NULL DEFAULT 0,
      created_at      TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS yearly_archives (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      period_key        TEXT UNIQUE NOT NULL,
      period_type       TEXT NOT NULL CHECK(period_type IN ('calendar', 'fy')),
      start_date        TEXT NOT NULL,
      end_date          TEXT NOT NULL,
      transaction_count INTEGER NOT NULL DEFAULT 0,
      total_income      REAL NOT NULL DEFAULT 0,
      total_expense     REAL NOT NULL DEFAULT 0,
      net_savings       REAL NOT NULL DEFAULT 0,
      opening_balances  TEXT NOT NULL DEFAULT '{}',
      closing_balances  TEXT NOT NULL DEFAULT '{}',
      backup_file_path  TEXT,
      csv_file_path     TEXT,
      status            TEXT NOT NULL DEFAULT 'Closed' CHECK(status IN ('Closed', 'Restored')),
      closed_at         TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS archived_transactions (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      period_key       TEXT NOT NULL,
      original_id      INTEGER,
      uuid             TEXT,
      date             TEXT NOT NULL,
      type             TEXT NOT NULL,
      category         TEXT NOT NULL,
      amount           REAL NOT NULL,
      amount_paise     INTEGER,
      currency         TEXT NOT NULL DEFAULT 'INR',
      memo             TEXT NOT NULL DEFAULT '',
      notes            TEXT NOT NULL DEFAULT '',
      fee              REAL NOT NULL DEFAULT 0,
      wallet           TEXT NOT NULL DEFAULT 'UPI',
      transfer_wallet  TEXT DEFAULT NULL,
      archived_at      TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_arch_txn_period ON archived_transactions(period_key);
  `);
  try {
    db.exec('ALTER TABLE categories ADD COLUMN parent_id INTEGER DEFAULT NULL');
  } catch (_) {}
}

function ensureLocalDeviceIdentity(db) {
  const existing = db.prepare('SELECT * FROM local_device_identity WHERE id = 1').get();
  if (existing) return existing;

  const keys = generateDeviceKeys();
  const deviceId = generateUuid();
  const platform = process.platform === 'win32' ? 'Windows' : process.platform === 'android' ? 'Android' : 'Linux';
  const deviceName = `${os.hostname() || 'Device'}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO local_device_identity (id, device_id, device_name, platform, public_key, private_key, fingerprint, next_sequence, created_at)
    VALUES (1, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(deviceId, deviceName, platform, keys.publicKey, keys.privateKey, keys.fingerprint, now);

  return db.prepare('SELECT * FROM local_device_identity WHERE id = 1').get();
}

function addColumnIfMissing(db, table, colName, colDef) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === colName)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${colName} ${colDef}`);
  }
}

function migrateDatabase(db) {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'transactions'")
    .get();
  if (!row || !row.sql) {
    db.exec(INDEX_DDL);
    return;
  }

  const cols = db.prepare('PRAGMA table_info(transactions)').all();
  const hasTransferWallet = cols.some((c) => c.name === 'transfer_wallet');
  const hasTransferCheck = /CHECK\s*\(\s*type\s+IN\s*\([^)]*'Transfer'/i.test(row.sql);

  if (!hasTransferWallet || !hasTransferCheck) {
    const transferColExpr = hasTransferWallet ? 'transfer_wallet' : 'NULL';
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`
        CREATE TABLE transactions_new (
          id                      INTEGER PRIMARY KEY AUTOINCREMENT,
          uuid                    TEXT UNIQUE,
          date                    TEXT    NOT NULL,
          type                    TEXT    NOT NULL CHECK(type IN ('Expense', 'Income', 'Transfer')),
          category                TEXT    NOT NULL,
          amount                  REAL    NOT NULL,
          amount_paise            INTEGER,
          currency                TEXT    NOT NULL DEFAULT 'INR',
          memo                    TEXT    NOT NULL DEFAULT '',
          wallet                  TEXT    NOT NULL DEFAULT 'UPI',
          transfer_wallet         TEXT    DEFAULT NULL,
          origin_device_id        TEXT,
          last_modified_device_id TEXT,
          revision                INTEGER NOT NULL DEFAULT 1,
          updated_at              TEXT,
          deleted_at              TEXT    DEFAULT NULL,
          created_at              INTEGER NOT NULL DEFAULT (strftime('%s','now'))
        );

        INSERT INTO transactions_new (id, date, type, category, amount, currency, memo, wallet, transfer_wallet, created_at)
        SELECT id, date, type, category, amount, currency, memo, wallet, ${transferColExpr}, created_at
        FROM transactions;

        DROP TABLE transactions;
        ALTER TABLE transactions_new RENAME TO transactions;
      `);
      db.exec(`
        DROP INDEX IF EXISTS idx_date;
        DROP INDEX IF EXISTS idx_type;
        DROP INDEX IF EXISTS idx_cat;
      `);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }
  } else {
    // Add new sync & paise columns if migrating from prior v1 schema
    addColumnIfMissing(db, 'transactions', 'uuid', 'TEXT');
    addColumnIfMissing(db, 'transactions', 'amount_paise', 'INTEGER');
    addColumnIfMissing(db, 'transactions', 'origin_device_id', 'TEXT');
    addColumnIfMissing(db, 'transactions', 'last_modified_device_id', 'TEXT');
    addColumnIfMissing(db, 'transactions', 'revision', 'INTEGER NOT NULL DEFAULT 1');
    addColumnIfMissing(db, 'transactions', 'updated_at', 'TEXT');
    addColumnIfMissing(db, 'transactions', 'deleted_at', 'TEXT DEFAULT NULL');
  }

  db.exec(INDEX_DDL);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_txn_uuid_unique ON transactions(uuid) WHERE uuid IS NOT NULL;');

  addColumnIfMissing(db, 'transactions', 'notes', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, 'transactions', 'fee', 'REAL NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'transactions', 'receipt_image', 'TEXT DEFAULT NULL');
  addColumnIfMissing(db, 'wallets', 'archived', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'wallets', 'initial_paise', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'wallets', 'credit_limit', 'REAL NOT NULL DEFAULT 0.0');
  addColumnIfMissing(db, 'wallets', 'billing_day', 'INTEGER DEFAULT NULL');
  addColumnIfMissing(db, 'wallets', 'due_day', 'INTEGER DEFAULT NULL');
  addColumnIfMissing(db, 'budgets', 'limit_paise', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'recurring', 'amount_paise', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'recurring', 'auto_post', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'debts', 'amount_paise', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'debts', 'paid_paise', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'goals', 'target_paise', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'goals', 'saved_paise', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'templates', 'amount_paise', 'INTEGER NOT NULL DEFAULT 0');

  const identity = ensureLocalDeviceIdentity(db);

  // Backfill uuid and integer paise on existing rows
  const missingMeta = db.prepare('SELECT id, amount FROM transactions WHERE uuid IS NULL OR amount_paise IS NULL').all();
  if (missingMeta.length > 0) {
    const upd = db.prepare(`
      UPDATE transactions
      SET uuid = COALESCE(uuid, ?),
          amount_paise = COALESCE(amount_paise, ?),
          origin_device_id = COALESCE(origin_device_id, ?),
          last_modified_device_id = COALESCE(last_modified_device_id, ?),
          updated_at = COALESCE(updated_at, ?)
      WHERE id = ?
    `);
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const r of missingMeta) {
        upd.run(generateUuid(), Math.round(Number(r.amount) * 100), identity.device_id, identity.device_id, now, r.id);
      }
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }
  }
}

/**
 * Initialize SQLite database at dbPath, apply PRAGMAs, schema, and migrations.
 * @param {string} [dbPath]
 * @returns {DatabaseSync}
 */
function initDatabase(dbPath = path.join(__dirname, '..', '..', 'expenses.db')) {
  const target = dbPath || path.join(__dirname, '..', '..', 'expenses.db');
  if (target !== ':memory:') {
    fs.mkdirSync(path.dirname(target), { recursive: true });
  }

  const db = new DatabaseSync(target);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (target !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  createSchema(db);
  migrateDatabase(db);
  return db;
}

module.exports = {
  initDatabase,
  createSchema,
  migrateDatabase,
  ensureLocalDeviceIdentity
};
