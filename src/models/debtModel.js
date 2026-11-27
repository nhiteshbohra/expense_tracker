'use strict';

function createDebtModel(db) {
  function findById(id) {
    return db.prepare('SELECT * FROM debts WHERE id = ?').get(id) || null;
  }

  function findAll() {
    return db.prepare('SELECT * FROM debts ORDER BY status DESC, id DESC').all();
  }

  function create({ person, type, amount, due_date, note }) {
    const info = db
      .prepare(
        `INSERT INTO debts (person, type, amount, paid_amount, due_date, note, status)
         VALUES (?, ?, ?, 0.0, ?, ?, 'Pending')`
      )
      .run(person, type, amount, due_date || null, note !== undefined && note !== null ? String(note) : '');
    return findById(info.lastInsertRowid);
  }

  function updatePayment(id, paidAmount, status) {
    const info = db
      .prepare('UPDATE debts SET paid_amount = ?, status = ? WHERE id = ?')
      .run(paidAmount, status, id);
    if (info.changes === 0) return null;
    return findById(id);
  }

  function getPendingSummary() {
    const rows = db
      .prepare(
        `SELECT type, ROUND(SUM(amount - paid_amount), 2) AS pending_total
         FROM debts
         WHERE status != 'Settled'
         GROUP BY type`
      )
      .all();

    let lentPending = 0;
    let borrowedPending = 0;
    for (const row of rows) {
      if (row.type === 'Lent') lentPending = row.pending_total || 0;
      if (row.type === 'Borrowed') borrowedPending = row.pending_total || 0;
    }
    return { lentPending, borrowedPending };
  }

  function remove(id) {
    const info = db.prepare('DELETE FROM debts WHERE id = ?').run(id);
    return info.changes > 0;
  }

  return {
    findById,
    findAll,
    create,
    updatePayment,
    getPendingSummary,
    remove
  };
}

module.exports = { createDebtModel };
