'use strict';

const { generateUuid } = require('../services/cryptoService');
const { recordLocalOperation } = require('../services/operationLogService');

function escapeLike(str) {
  return String(str).replace(/[\\%_]/g, '\\$&');
}

function withSavepoint(db, name, fn) {
  db.exec(`SAVEPOINT ${name}`);
  try {
    const res = fn();
    db.exec(`RELEASE ${name}`);
    return res;
  } catch (err) {
    try {
      db.exec(`ROLLBACK TO ${name}`);
      db.exec(`RELEASE ${name}`);
    } catch (_) {}
    throw err;
  }
}

function buildWhere({ type, category, wallet, from, to, search, tag, excludedWallets, includeDeleted = false } = {}) {
  const clauses = [];
  if (!includeDeleted) {
    clauses.push('deleted_at IS NULL');
  } else {
    clauses.push('1=1');
  }
  const params = [];

  if (type) {
    clauses.push('type = ?');
    params.push(type);
  }
  if (category) {
    clauses.push('category = ?');
    params.push(category);
  }
  if (wallet) {
    clauses.push('(wallet = ? OR transfer_wallet = ?)');
    params.push(wallet, wallet);
  }
  if (from) {
    clauses.push('date >= ?');
    params.push(from);
  }
  if (to) {
    clauses.push('date <= ?');
    params.push(to);
  }
  if (search) {
    const pattern = `%${escapeLike(search)}%`;
    clauses.push("(memo LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\')");
    params.push(pattern, pattern);
  }
  if (tag) {
    const cleanTag = String(tag).replace(/^#/, '').trim();
    if (cleanTag) {
      const hashPattern = `%#${escapeLike(cleanTag)}%`;
      clauses.push(
        "(memo LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\' OR id IN (SELECT tt.transaction_id FROM transaction_tags tt JOIN tags tg ON tg.id = tt.tag_id WHERE LOWER(tg.name) = LOWER(?)))"
      );
      params.push(hashPattern, hashPattern, cleanTag);
    }
  }
  if (Array.isArray(excludedWallets) && excludedWallets.length > 0) {
    const placeholders = excludedWallets.map(() => '?').join(', ');
    clauses.push(`wallet NOT IN (${placeholders})`);
    params.push(...excludedWallets);
  }

  return { whereSql: clauses.join(' AND '), params };
}

function createTransactionModel(db) {
  function findById(id) {
    return db.prepare('SELECT * FROM transactions WHERE id = ? AND deleted_at IS NULL').get(id) || null;
  }

  function findByUuid(uuid) {
    return db.prepare('SELECT * FROM transactions WHERE uuid = ? AND deleted_at IS NULL').get(uuid) || null;
  }

  function findAllRows(filters = {}) {
    const { whereSql, params } = buildWhere(filters);
    const sql = `SELECT * FROM transactions WHERE ${whereSql} ORDER BY date DESC, id DESC`;
    return db.prepare(sql).all(...params);
  }

  function findAll(filters = {}) {
    const { limit, offset } = filters;
    const { whereSql, params } = buildWhere(filters);

    if (limit !== undefined && limit !== null) {
      const parsedLimit = parseInt(limit, 10);
      const parsedOffset = parseInt(offset || 0, 10);
      const total = db
        .prepare(`SELECT COUNT(*) AS total FROM transactions WHERE ${whereSql}`)
        .get(...params).total;
      const transactions = db
        .prepare(
          `SELECT * FROM transactions WHERE ${whereSql} ORDER BY date DESC, id DESC LIMIT ? OFFSET ?`
        )
        .all(...params, parsedLimit, parsedOffset);

      return {
        transactions,
        total,
        limit: parsedLimit,
        offset: parsedOffset
      };
    }

    const transactions = db
      .prepare(`SELECT * FROM transactions WHERE ${whereSql} ORDER BY date DESC, id DESC`)
      .all(...params);

    return {
      transactions,
      total: transactions.length,
      limit: null,
      offset: 0
    };
  }

  function create({ date, type, category, amount, currency, memo, notes = '', fee = 0, receipt_image = null, wallet, transfer_wallet }) {
    return withSavepoint(db, 'sp_txn_create', () => {
      const identity = db.prepare('SELECT device_id FROM local_device_identity WHERE id = 1').get();
      const deviceId = identity ? identity.device_id : 'local';
      const uuid = generateUuid();
      const amountPaise = Math.round(Number(amount) * 100);
      const amountReal = amountPaise / 100;
      const now = new Date().toISOString();
      const normalizedMemo = memo !== undefined && memo !== null ? String(memo) : '';
      const normalizedNotes = notes !== undefined && notes !== null ? String(notes) : '';
      const normalizedFee = Number.isFinite(Number(fee)) && Number(fee) > 0 ? Number(fee) : 0;
      const normalizedReceipt = receipt_image || null;
      const normalizedWallet = wallet || 'UPI';
      const normalizedCurrency = currency || 'INR';

      const info = db
        .prepare(
          `INSERT INTO transactions (
            uuid, date, type, category, amount, amount_paise, currency, memo, notes, fee, receipt_image,
            wallet, transfer_wallet, origin_device_id, last_modified_device_id,
            revision, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`
        )
        .run(
          uuid,
          date,
          type,
          category,
          amountReal,
          amountPaise,
          normalizedCurrency,
          normalizedMemo,
          normalizedNotes,
          normalizedFee,
          normalizedReceipt,
          normalizedWallet,
          transfer_wallet || null,
          deviceId,
          deviceId,
          now
        );

      recordLocalOperation(db, {
        entityType: 'transaction',
        entityId: uuid,
        operationType: 'CREATE',
        baseRevision: 0,
        changedFields: ['date', 'type', 'category', 'amount_paise', 'currency', 'memo', 'wallet', 'transfer_wallet'],
        payload: {
          date,
          type,
          category,
          amount_paise: amountPaise,
          currency: normalizedCurrency,
          memo: normalizedMemo,
          wallet: normalizedWallet,
          transfer_wallet: transfer_wallet || null
        }
      });

      return findById(info.lastInsertRowid);
    });
  }

  function update(id, { date, type, category, amount, currency, memo, notes, fee, receipt_image, wallet, transfer_wallet }) {
    return withSavepoint(db, 'sp_txn_update', () => {
      const existing = findById(id);
      if (!existing) return null;

      const identity = db.prepare('SELECT device_id FROM local_device_identity WHERE id = 1').get();
      const deviceId = identity ? identity.device_id : 'local';
      const amountPaise = Math.round(Number(amount) * 100);
      const amountReal = amountPaise / 100;
      const now = new Date().toISOString();
      const normalizedMemo = memo !== undefined && memo !== null ? String(memo) : '';
      const normalizedNotes = notes !== undefined ? String(notes || '') : (existing.notes || '');
      const normalizedFee = fee !== undefined ? (Number.isFinite(Number(fee)) && Number(fee) > 0 ? Number(fee) : 0) : (existing.fee || 0);
      const normalizedReceipt = receipt_image !== undefined ? (receipt_image || null) : (existing.receipt_image || null);
      const normalizedCurrency = currency || 'INR';

      const changedFields = [];
      const payload = {};
      if (date !== existing.date) { changedFields.push('date'); payload.date = date; }
      if (type !== existing.type) { changedFields.push('type'); payload.type = type; }
      if (category !== existing.category) { changedFields.push('category'); payload.category = category; }
      if (amountPaise !== (existing.amount_paise ?? Math.round(existing.amount * 100))) {
        changedFields.push('amount_paise');
        payload.amount_paise = amountPaise;
      }
      if (normalizedCurrency !== existing.currency) { changedFields.push('currency'); payload.currency = normalizedCurrency; }
      if (normalizedMemo !== existing.memo) { changedFields.push('memo'); payload.memo = normalizedMemo; }
      if (wallet !== existing.wallet) { changedFields.push('wallet'); payload.wallet = wallet; }
      if ((transfer_wallet || null) !== (existing.transfer_wallet || null)) {
        changedFields.push('transfer_wallet');
        payload.transfer_wallet = transfer_wallet || null;
      }

      db.prepare(
        `UPDATE transactions
         SET date = ?, type = ?, category = ?, amount = ?, amount_paise = ?, currency = ?, memo = ?,
             notes = ?, fee = ?, receipt_image = ?, wallet = ?, transfer_wallet = ?,
             last_modified_device_id = ?, revision = revision + 1, updated_at = ?
         WHERE id = ? AND deleted_at IS NULL`
      ).run(
        date,
        type,
        category,
        amountReal,
        amountPaise,
        normalizedCurrency,
        normalizedMemo,
        normalizedNotes,
        normalizedFee,
        normalizedReceipt,
        wallet,
        transfer_wallet || null,
        deviceId,
        now,
        id
      );

      if (changedFields.length > 0 && existing.uuid) {
        recordLocalOperation(db, {
          entityType: 'transaction',
          entityId: existing.uuid,
          operationType: 'UPDATE',
          baseRevision: existing.revision || 1,
          changedFields,
          payload
        });
      }

      return findById(id);
    });
  }

  function remove(id) {
    return withSavepoint(db, 'sp_txn_delete', () => {
      const existing = findById(id);
      if (!existing) return false;

      const identity = db.prepare('SELECT device_id FROM local_device_identity WHERE id = 1').get();
      const deviceId = identity ? identity.device_id : 'local';
      const now = new Date().toISOString();

      const info = db.prepare(`
        UPDATE transactions
        SET deleted_at = ?, last_modified_device_id = ?, revision = revision + 1, updated_at = ?
        WHERE id = ? AND deleted_at IS NULL
      `).run(now, deviceId, now, id);

      if (info.changes > 0 && existing.uuid) {
        const op = recordLocalOperation(db, {
          entityType: 'transaction',
          entityId: existing.uuid,
          operationType: 'DELETE',
          baseRevision: existing.revision || 1,
          changedFields: ['deleted_at'],
          payload: { deleted_at: now }
        });

        db.prepare(`
          INSERT OR REPLACE INTO tombstones (entity_type, entity_id, deleted_at, origin_device_id, operation_id)
          VALUES ('transaction', ?, ?, ?, ?)
        `).run(existing.uuid, now, deviceId, op.operation_id);
      }

      return info.changes > 0;
    });
  }

  function countAll() {
    return db.prepare('SELECT COUNT(*) AS count FROM transactions WHERE deleted_at IS NULL').get().count;
  }

  function countByWalletName(name) {
    return db
      .prepare('SELECT COUNT(*) AS count FROM transactions WHERE deleted_at IS NULL AND (wallet = ? OR transfer_wallet = ?)')
      .get(name, name).count;
  }

  function renameWalletRefs(oldName, newName) {
    db.prepare('UPDATE transactions SET wallet = ? WHERE wallet = ?').run(newName, oldName);
    db.prepare('UPDATE transactions SET transfer_wallet = ? WHERE transfer_wallet = ?').run(
      newName,
      oldName
    );
  }

  function getTotals({ from, to, tag, excludedWallets } = {}) {
    const { whereSql, params } = buildWhere({ from, to, tag, excludedWallets });
    const row = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN type = 'Income' THEN COALESCE(amount_paise, CAST(ROUND(amount * 100) AS INTEGER)) ELSE 0 END), 0) AS incomePaise,
           COALESCE(SUM(CASE WHEN type = 'Expense' THEN COALESCE(amount_paise, CAST(ROUND(amount * 100) AS INTEGER)) ELSE 0 END), 0) AS expensePaise
         FROM transactions
         WHERE ${whereSql}`
      )
      .get(...params);
    return {
      totalIncome: row ? row.incomePaise / 100 : 0,
      totalExpense: row ? row.expensePaise / 100 : 0,
      totalIncomePaise: row ? row.incomePaise : 0,
      totalExpensePaise: row ? row.expensePaise : 0
    };
  }

  function getCategoryBreakdown({ from, to, tag, excludedWallets } = {}) {
    const { whereSql, params } = buildWhere({ type: 'Expense', from, to, tag, excludedWallets });
    return db
      .prepare(
        `SELECT category,
                ROUND(SUM(COALESCE(amount_paise, CAST(ROUND(amount * 100) AS INTEGER))) / 100.0, 2) AS total,
                COUNT(*) AS count
         FROM transactions
         WHERE ${whereSql}
         GROUP BY category
         ORDER BY total DESC`
      )
      .all(...params);
  }

  function getMonthlyTrend({ from, to, tag, limit = 6, excludedWallets } = {}) {
    const { whereSql, params } = buildWhere({ from, to, tag, excludedWallets });
    return db
      .prepare(
        `SELECT strftime('%Y-%m', date) AS month,
                ROUND(SUM(CASE WHEN type = 'Income' THEN COALESCE(amount_paise, CAST(ROUND(amount * 100) AS INTEGER)) ELSE 0 END) / 100.0, 2) AS income,
                ROUND(SUM(CASE WHEN type = 'Expense' THEN COALESCE(amount_paise, CAST(ROUND(amount * 100) AS INTEGER)) ELSE 0 END) / 100.0, 2) AS expense
         FROM transactions
         WHERE date IS NOT NULL AND ${whereSql}
         GROUP BY strftime('%Y-%m', date)
         ORDER BY month DESC
         LIMIT ?`
      )
      .all(...params, limit)
      .reverse();
  }

  return {
    findById,
    findByUuid,
    findAll,
    findAllRows,
    create,
    update,
    remove,
    countAll,
    countByWalletName,
    renameWalletRefs,
    getTotals,
    getCategoryBreakdown,
    getMonthlyTrend
  };
}

module.exports = { createTransactionModel };
