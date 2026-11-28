'use strict';

function createRecurringModel(db) {
  function findById(id) {
    return db.prepare('SELECT * FROM recurring WHERE id = ?').get(id) || null;
  }

  function findAll() {
    return db.prepare('SELECT * FROM recurring ORDER BY active DESC, next_run_date ASC, id ASC').all();
  }

  function findDueAutoPost(asOfDate) {
    return db
      .prepare(
        `SELECT * FROM recurring
         WHERE active = 1 AND auto_post = 1 AND next_run_date <= ?
         ORDER BY next_run_date ASC, id ASC`
      )
      .all(asOfDate);
  }

  function findUpcoming(untilDate) {
    return db
      .prepare(
        `SELECT * FROM recurring
         WHERE active = 1 AND next_run_date <= ?
         ORDER BY next_run_date ASC, id ASC`
      )
      .all(untilDate);
  }

  function create({ name, type, category, amount, wallet, memo, frequency, next_run_date, active, auto_post = false }) {
    const info = db
      .prepare(
        `INSERT INTO recurring (name, type, category, amount, amount_paise, wallet, memo, frequency, next_run_date, active, auto_post)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        name,
        type,
        category,
        amount,
        Math.round(Number(amount) * 100),
        wallet || 'UPI',
        memo !== undefined && memo !== null ? String(memo) : '',
        frequency || 'monthly',
        next_run_date,
        active !== undefined ? (active ? 1 : 0) : 1,
        auto_post ? 1 : 0
      );
    return findById(info.lastInsertRowid);
  }

  function updateActive(id, active, autoPost) {
    if (autoPost !== undefined) {
      const info = db
        .prepare('UPDATE recurring SET active = ?, auto_post = ? WHERE id = ?')
        .run(active ? 1 : 0, autoPost ? 1 : 0, id);
      if (info.changes === 0) return null;
      return findById(id);
    }
    const info = db.prepare('UPDATE recurring SET active = ? WHERE id = ?').run(active ? 1 : 0, id);
    if (info.changes === 0) return null;
    return findById(id);
  }

  function updateRunDates(id, nextRunDate, lastRunDate) {
    db.prepare('UPDATE recurring SET next_run_date = ?, last_run_date = ? WHERE id = ?').run(
      nextRunDate,
      lastRunDate,
      id
    );
    return findById(id);
  }

  function countByWalletName(name) {
    return db.prepare('SELECT COUNT(*) AS count FROM recurring WHERE wallet = ?').get(name).count;
  }

  function renameWalletRefs(oldName, newName) {
    db.prepare('UPDATE recurring SET wallet = ? WHERE wallet = ?').run(newName, oldName);
  }

  function remove(id) {
    const info = db.prepare('DELETE FROM recurring WHERE id = ?').run(id);
    return info.changes > 0;
  }

  return {
    findById,
    findAll,
    findDueAutoPost,
    findUpcoming,
    create,
    updateActive,
    updateRunDates,
    countByWalletName,
    renameWalletRefs,
    remove
  };
}

module.exports = { createRecurringModel };
