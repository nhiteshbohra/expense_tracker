'use strict';

const fs = require('fs');
const path = require('path');
const { generateUuid, sha256Hex, encryptBackupData, decryptBackupData } = require('./cryptoService');
const { AppError } = require('../utils/errors');

function buildDatasetSnapshot(db) {
  const tables = [
    'transactions',
    'wallets',
    'categories',
    'budgets',
    'recurring',
    'debts',
    'goals',
    'templates',
    'sync_operations',
    'tombstones'
  ];

  const data = {};
  for (const t of tables) {
    data[t] = db.prepare(`SELECT * FROM ${t}`).all();
  }

  const canonical = JSON.stringify(data);
  return {
    version: 1,
    exported_at: new Date().toISOString(),
    checksum: sha256Hex(canonical),
    counts: {
      transactions: data.transactions.filter((r) => !r.deleted_at).length,
      wallets: data.wallets.length,
      budgets: data.budgets.length,
      debts: data.debts.length,
      goals: data.goals.length
    },
    data
  };
}

function resolveBackupDir(db, explicitDir) {
  if (explicitDir && String(explicitDir).trim()) {
    return path.resolve(String(explicitDir).trim());
  }
  try {
    const row = db.prepare("SELECT value FROM user_settings WHERE key = 'auto_backup_dir'").get();
    if (row && row.value && String(row.value).trim()) {
      return path.resolve(String(row.value).trim());
    }
  } catch (_) {}
  return path.join(process.cwd(), 'backups');
}

function createEncryptedBackup(db, { passphrase, backupDir }) {
  if (!passphrase || String(passphrase).length < 4) {
    throw new AppError('Backup passphrase must be at least 4 characters', 400, 'INVALID_PASSPHRASE');
  }

  const snapshot = buildDatasetSnapshot(db);
  const encryptedEnvelope = encryptBackupData(JSON.stringify(snapshot), passphrase);
  const backupId = generateUuid();
  const dir = resolveBackupDir(db, backupDir);
  fs.mkdirSync(dir, { recursive: true });

  const fileName = `backup_${new Date().toISOString().replace(/[:.]/g, '-')}.mmbak`;
  const filePath = path.join(dir, fileName);
  fs.writeFileSync(filePath, encryptedEnvelope, 'utf8');

  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO backup_history (backup_id, file_path, checksum, encrypted, record_count, created_at)
    VALUES (?, ?, ?, 1, ?, ?)
  `).run(backupId, filePath, snapshot.checksum, snapshot.counts.transactions, now);

  return {
    backup_id: backupId,
    file_name: fileName,
    file_path: filePath,
    checksum: snapshot.checksum,
    counts: snapshot.counts,
    created_at: now,
    encrypted_data: encryptedEnvelope
  };
}

function previewEncryptedBackup(encryptedContent, passphrase) {
  let snapshot;
  try {
    const plaintext = decryptBackupData(encryptedContent, passphrase);
    snapshot = JSON.parse(plaintext);
  } catch (err) {
    throw new AppError('Invalid passphrase or corrupted backup file', 400, 'BACKUP_DECRYPT_FAILED');
  }

  const expectedChecksum = sha256Hex(JSON.stringify(snapshot.data));
  if (expectedChecksum !== snapshot.checksum) {
    throw new AppError('Backup integrity checksum mismatch', 400, 'BACKUP_CORRUPTED');
  }

  return {
    valid: true,
    exported_at: snapshot.exported_at,
    checksum: snapshot.checksum,
    counts: snapshot.counts
  };
}

function restoreEncryptedBackup(db, encryptedContent, passphrase) {
  let snapshot;
  try {
    const plaintext = decryptBackupData(encryptedContent, passphrase);
    snapshot = JSON.parse(plaintext);
  } catch (err) {
    throw new AppError('Invalid passphrase or corrupted backup file', 400, 'BACKUP_DECRYPT_FAILED');
  }

  const expectedChecksum = sha256Hex(JSON.stringify(snapshot.data));
  if (expectedChecksum !== snapshot.checksum) {
    throw new AppError('Backup integrity checksum mismatch', 400, 'BACKUP_CORRUPTED');
  }

  const d = snapshot.data;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      DELETE FROM transactions;
      DELETE FROM wallets;
      DELETE FROM categories;
      DELETE FROM budgets;
      DELETE FROM recurring;
      DELETE FROM debts;
      DELETE FROM goals;
      DELETE FROM templates;
      DELETE FROM sync_operations;
      DELETE FROM tombstones;
    `);

    const insTxn = db.prepare(`
      INSERT INTO transactions (
        id, uuid, date, type, category, amount, amount_paise, currency, memo, notes, fee, receipt_image,
        wallet, transfer_wallet, origin_device_id, last_modified_device_id,
        revision, updated_at, deleted_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of d.transactions || []) {
      const paise = r.amount_paise !== null && r.amount_paise !== undefined ? r.amount_paise : Math.round(Number(r.amount) * 100);
      insTxn.run(
        r.id, r.uuid, r.date, r.type, r.category, paise / 100, paise, r.currency || 'INR', r.memo || '', r.notes || '', Number(r.fee) || 0, r.receipt_image || null,
        r.wallet || 'UPI', r.transfer_wallet || null, r.origin_device_id || null, r.last_modified_device_id || null,
        r.revision || 1, r.updated_at || null, r.deleted_at || null, r.created_at || Math.floor(Date.now() / 1000)
      );
    }

    const insWallet = db.prepare(`
      INSERT INTO wallets (
        id, name, color, icon, initial_balance, initial_paise, exclude_from_total, archived,
        credit_limit, billing_day, due_day, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const w of d.wallets || []) {
      insWallet.run(
        w.id, w.name, w.color, w.icon, w.initial_balance,
        w.initial_paise || Math.round(Number(w.initial_balance || 0) * 100),
        w.exclude_from_total || 0, w.archived || 0,
        Number(w.credit_limit || 0), w.billing_day || null, w.due_day || null, w.created_at
      );
    }

    const insCat = db.prepare('INSERT INTO categories (id, name, type, color, icon, parent_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const c of d.categories || []) {
      insCat.run(c.id, c.name, c.type, c.color, c.icon, c.parent_id || null, c.created_at);
    }

    const insBudget = db.prepare('INSERT INTO budgets (id, category, monthly_limit, limit_paise, created_at) VALUES (?, ?, ?, ?, ?)');
    for (const b of d.budgets || []) {
      insBudget.run(b.id, b.category, b.monthly_limit, b.limit_paise || Math.round(b.monthly_limit * 100), b.created_at);
    }

    const insRec = db.prepare(`
      INSERT INTO recurring (
        id, name, type, category, amount, amount_paise, wallet, memo, frequency,
        next_run_date, last_run_date, active, auto_post, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of d.recurring || []) {
      insRec.run(
        r.id, r.name, r.type, r.category, r.amount,
        r.amount_paise || Math.round(Number(r.amount || 0) * 100),
        r.wallet || 'UPI', r.memo || '', r.frequency || 'monthly',
        r.next_run_date, r.last_run_date || null,
        r.active !== undefined ? r.active : 1,
        r.auto_post ? 1 : 0,
        r.created_at
      );
    }

    const insDebt = db.prepare('INSERT INTO debts (id, person, type, amount, amount_paise, paid_amount, paid_paise, due_date, note, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const dt of d.debts || []) {
      insDebt.run(dt.id, dt.person, dt.type, dt.amount, dt.amount_paise || Math.round(dt.amount * 100), dt.paid_amount, dt.paid_paise || Math.round(dt.paid_amount * 100), dt.due_date, dt.note, dt.status, dt.created_at);
    }

    const insGoal = db.prepare('INSERT INTO goals (id, name, target_amount, target_paise, saved_amount, saved_paise, target_date, image_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const g of d.goals || []) {
      insGoal.run(g.id, g.name, g.target_amount, g.target_paise || Math.round(g.target_amount * 100), g.saved_amount, g.saved_paise || Math.round(g.saved_amount * 100), g.target_date, g.image_url, g.created_at);
    }

    const insTpl = db.prepare('INSERT INTO templates (id, name, type, category, amount, amount_paise, wallet, memo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const t of d.templates || []) {
      insTpl.run(t.id, t.name, t.type, t.category, t.amount, t.amount_paise || Math.round(t.amount * 100), t.wallet, t.memo, t.created_at);
    }

    const insOp = db.prepare('INSERT INTO sync_operations (operation_id, entity_type, entity_id, operation_type, origin_device_id, origin_sequence, schema_version, base_revision, changed_fields, payload, created_at, checksum) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const op of d.sync_operations || []) {
      insOp.run(op.operation_id, op.entity_type, op.entity_id, op.operation_type, op.origin_device_id, op.origin_sequence, op.schema_version, op.base_revision, op.changed_fields, op.payload, op.created_at, op.checksum);
    }

    const insTomb = db.prepare('INSERT INTO tombstones (entity_type, entity_id, deleted_at, origin_device_id, operation_id) VALUES (?, ?, ?, ?, ?)');
    for (const tb of d.tombstones || []) {
      insTomb.run(tb.entity_type, tb.entity_id, tb.deleted_at, tb.origin_device_id, tb.operation_id);
    }

    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }

  return { restored: true, counts: snapshot.counts };
}

function listBackups(db) {
  return db.prepare('SELECT * FROM backup_history ORDER BY id DESC').all();
}

/**
 * Run automatic daily backup if no backup exists for today, and prune beyond retentionCount.
 */
function runDailyAutoBackup(db, { backupDir, passphrase = 'local-auto-backup-key', retentionCount = 7 } = {}) {
  const effectiveDir = resolveBackupDir(db, null) !== path.join(process.cwd(), 'backups')
    ? resolveBackupDir(db, null)
    : backupDir;
  const today = new Date().toISOString().slice(0, 10);
  const existingToday = db
    .prepare('SELECT id FROM backup_history WHERE substr(created_at, 1, 10) = ? LIMIT 1')
    .get(today);

  let created = null;
  if (!existingToday) {
    created = createEncryptedBackup(db, { passphrase, backupDir: effectiveDir });
  }

  const all = listBackups(db);
  if (all.length > retentionCount) {
    const toRemove = all.slice(retentionCount);
    const delStmt = db.prepare('DELETE FROM backup_history WHERE id = ?');
    for (const row of toRemove) {
      delStmt.run(row.id);
      try {
        if (row.file_path && fs.existsSync(row.file_path)) {
          fs.unlinkSync(row.file_path);
        }
      } catch (_) {}
    }
  }

  return { ran: Boolean(created), created };
}

module.exports = {
  createEncryptedBackup,
  previewEncryptedBackup,
  restoreEncryptedBackup,
  listBackups,
  runDailyAutoBackup
};
