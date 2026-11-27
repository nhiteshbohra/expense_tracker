'use strict';

function enrichBudget(row) {
  const spent = Math.round((row.spent || 0) * 100) / 100;
  const remaining = Math.round(Math.max(0, row.monthly_limit - spent) * 100) / 100;
  const percentage = row.monthly_limit > 0 ? Math.round((spent / row.monthly_limit) * 100) : 0;
  return {
    id: row.id,
    category: row.category,
    monthly_limit: row.monthly_limit,
    created_at: row.created_at,
    spent,
    remaining,
    percentage
  };
}

function createBudgetModel(db) {
  function findById(id) {
    return db.prepare('SELECT * FROM budgets WHERE id = ?').get(id) || null;
  }

  function findByCategory(category) {
    return db.prepare('SELECT * FROM budgets WHERE category = ?').get(category) || null;
  }

  function findAllWithSpent(monthStart, nextMonthStart) {
    const rows = db
      .prepare(
        `SELECT b.*,
                ROUND(COALESCE(SUM(COALESCE(t.amount_paise, CAST(ROUND(t.amount * 100) AS INTEGER))), 0) / 100.0, 2) AS spent
         FROM budgets b
         LEFT JOIN transactions t
           ON t.type = 'Expense'
          AND t.deleted_at IS NULL
          AND t.date >= ?
          AND t.date < ?
          AND (b.category = 'Overall' OR t.category = b.category)
         GROUP BY b.id
         ORDER BY b.monthly_limit DESC, b.id ASC`
      )
      .all(monthStart, nextMonthStart);

    return rows.map(enrichBudget);
  }

  function upsert({ category, monthly_limit }) {
    db.prepare(
      `INSERT INTO budgets (category, monthly_limit) VALUES (?, ?)
       ON CONFLICT(category) DO UPDATE SET monthly_limit = excluded.monthly_limit`
    ).run(category, monthly_limit);
    return findByCategory(category);
  }

  function remove(id) {
    const info = db.prepare('DELETE FROM budgets WHERE id = ?').run(id);
    return info.changes > 0;
  }

  function countAll() {
    return db.prepare('SELECT COUNT(*) AS count FROM budgets').get().count;
  }

  return {
    findById,
    findByCategory,
    findAllWithSpent,
    upsert,
    remove,
    countAll
  };
}

module.exports = { createBudgetModel };
