'use strict';

function escapeLike(str) {
  return String(str).replace(/[\\%_]/g, '\\$&');
}

function buildWhere({ type, category, wallet, from, to, search, excludedWallets } = {}) {
  const clauses = ['1=1'];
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
  if (Array.isArray(excludedWallets) && excludedWallets.length > 0) {
    const placeholders = excludedWallets.map(() => '?').join(', ');
    clauses.push(`wallet NOT IN (${placeholders})`);
    params.push(...excludedWallets);
  }

  return { whereSql: clauses.join(' AND '), params };
}

function createTransactionModel(db) {
  function findById(id) {
    return db.prepare('SELECT * FROM transactions WHERE id = ?').get(id) || null;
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

  function create({ date, type, category, amount, currency, memo, wallet, transfer_wallet }) {
    const info = db
      .prepare(
        `INSERT INTO transactions (date, type, category, amount, currency, memo, wallet, transfer_wallet)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        date,
        type,
        category,
        amount,
        currency || 'INR',
        memo !== undefined && memo !== null ? String(memo) : '',
        wallet || 'UPI',
        transfer_wallet || null
      );
    return findById(info.lastInsertRowid);
  }

  function update(id, { date, type, category, amount, currency, memo, wallet, transfer_wallet }) {
    const info = db
      .prepare(
        `UPDATE transactions
         SET date = ?, type = ?, category = ?, amount = ?, currency = ?, memo = ?, wallet = ?, transfer_wallet = ?
         WHERE id = ?`
      )
      .run(
        date,
        type,
        category,
        amount,
        currency || 'INR',
        memo !== undefined && memo !== null ? String(memo) : '',
        wallet,
        transfer_wallet || null,
        id
      );
    if (info.changes === 0) return null;
    return findById(id);
  }

  function remove(id) {
    const info = db.prepare('DELETE FROM transactions WHERE id = ?').run(id);
    return info.changes > 0;
  }

  function countAll() {
    return db.prepare('SELECT COUNT(*) AS count FROM transactions').get().count;
  }

  function countByWalletName(name) {
    return db
      .prepare('SELECT COUNT(*) AS count FROM transactions WHERE wallet = ? OR transfer_wallet = ?')
      .get(name, name).count;
  }

  function renameWalletRefs(oldName, newName) {
    db.prepare('UPDATE transactions SET wallet = ? WHERE wallet = ?').run(newName, oldName);
    db.prepare('UPDATE transactions SET transfer_wallet = ? WHERE transfer_wallet = ?').run(
      newName,
      oldName
    );
  }

  function getTotals({ from, to, excludedWallets } = {}) {
    const { whereSql, params } = buildWhere({ from, to, excludedWallets });
    const row = db
      .prepare(
        `SELECT
           ROUND(COALESCE(SUM(CASE WHEN type = 'Income' THEN amount ELSE 0 END), 0), 2) AS totalIncome,
           ROUND(COALESCE(SUM(CASE WHEN type = 'Expense' THEN amount ELSE 0 END), 0), 2) AS totalExpense
         FROM transactions
         WHERE ${whereSql}`
      )
      .get(...params);
    return {
      totalIncome: row ? row.totalIncome : 0,
      totalExpense: row ? row.totalExpense : 0
    };
  }

  function getCategoryBreakdown({ from, to, excludedWallets } = {}) {
    const { whereSql, params } = buildWhere({ type: 'Expense', from, to, excludedWallets });
    return db
      .prepare(
        `SELECT category, ROUND(SUM(amount), 2) AS total, COUNT(*) AS count
         FROM transactions
         WHERE ${whereSql}
         GROUP BY category
         ORDER BY total DESC`
      )
      .all(...params);
  }

  function getMonthlyTrend({ from, to, limit = 6, excludedWallets } = {}) {
    const { whereSql, params } = buildWhere({ from, to, excludedWallets });
    return db
      .prepare(
        `SELECT strftime('%Y-%m', date) AS month,
                ROUND(SUM(CASE WHEN type = 'Income' THEN amount ELSE 0 END), 2) AS income,
                ROUND(SUM(CASE WHEN type = 'Expense' THEN amount ELSE 0 END), 2) AS expense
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
