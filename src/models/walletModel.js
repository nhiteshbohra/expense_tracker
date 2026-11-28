'use strict';

const WALLET_BALANCE_CTE = `
  WITH txn_agg AS (
    SELECT wallet AS wallet_name,
           SUM(CASE WHEN type = 'Income' THEN COALESCE(amount_paise, CAST(ROUND(amount * 100) AS INTEGER)) ELSE 0 END) AS total_income_paise,
           SUM(CASE WHEN type = 'Expense' THEN COALESCE(amount_paise, CAST(ROUND(amount * 100) AS INTEGER)) ELSE 0 END) AS total_expense_paise,
           SUM(CASE WHEN type = 'Transfer' THEN COALESCE(amount_paise, CAST(ROUND(amount * 100) AS INTEGER)) + CAST(ROUND(COALESCE(fee, 0) * 100) AS INTEGER) ELSE 0 END) AS transfer_out_paise,
           0 AS transfer_in_paise
    FROM transactions
    WHERE deleted_at IS NULL
    GROUP BY wallet
    UNION ALL
    SELECT transfer_wallet AS wallet_name,
           0 AS total_income_paise,
           0 AS total_expense_paise,
           0 AS transfer_out_paise,
           SUM(COALESCE(amount_paise, CAST(ROUND(amount * 100) AS INTEGER))) AS transfer_in_paise
    FROM transactions
    WHERE deleted_at IS NULL AND type = 'Transfer' AND transfer_wallet IS NOT NULL
    GROUP BY transfer_wallet
  ),
  wallet_sums AS (
    SELECT wallet_name,
           SUM(total_income_paise) / 100.0 AS total_income,
           SUM(total_expense_paise) / 100.0 AS total_expense,
           SUM(transfer_out_paise) / 100.0 AS transfer_out,
           SUM(transfer_in_paise) / 100.0 AS transfer_in
    FROM txn_agg
    GROUP BY wallet_name
  )
`;

function createWalletModel(db) {
  function findById(id) {
    return db.prepare('SELECT * FROM wallets WHERE id = ?').get(id) || null;
  }

  function findByName(name) {
    return db.prepare('SELECT * FROM wallets WHERE name = ?').get(name) || null;
  }

  function findAllWithBalances() {
    return db
      .prepare(
        `${WALLET_BALANCE_CTE}
         SELECT w.*,
                ROUND(COALESCE(ws.total_income, 0), 2) AS total_income,
                ROUND(COALESCE(ws.total_expense, 0), 2) AS total_expense,
                ROUND(
                  w.initial_balance
                  + COALESCE(ws.total_income, 0)
                  - COALESCE(ws.total_expense, 0)
                  - COALESCE(ws.transfer_out, 0)
                  + COALESCE(ws.transfer_in, 0),
                  2
                ) AS current_balance
         FROM wallets w
         LEFT JOIN wallet_sums ws ON ws.wallet_name = w.name
         ORDER BY w.id ASC`
      )
      .all();
  }

  function findByIdWithBalance(id) {
    return (
      db
        .prepare(
          `${WALLET_BALANCE_CTE}
           SELECT w.*,
                  ROUND(COALESCE(ws.total_income, 0), 2) AS total_income,
                  ROUND(COALESCE(ws.total_expense, 0), 2) AS total_expense,
                  ROUND(
                    w.initial_balance
                    + COALESCE(ws.total_income, 0)
                    - COALESCE(ws.total_expense, 0)
                    - COALESCE(ws.transfer_out, 0)
                    + COALESCE(ws.transfer_in, 0),
                    2
                  ) AS current_balance
           FROM wallets w
           LEFT JOIN wallet_sums ws ON ws.wallet_name = w.name
           WHERE w.id = ?`
        )
        .get(id) || null
    );
  }

  function create({ name, color, icon, initial_balance, exclude_from_total, credit_limit = 0, billing_day = null, due_day = null }) {
    const info = db
      .prepare(
        `INSERT INTO wallets (name, color, icon, initial_balance, initial_paise, exclude_from_total, credit_limit, billing_day, due_day)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        name,
        color || '#8b5cf6',
        icon || 'wallet',
        initial_balance !== undefined ? initial_balance : 0.0,
        Math.round(Number(initial_balance || 0) * 100),
        exclude_from_total ? 1 : 0,
        Number(credit_limit || 0),
        billing_day ? Number(billing_day) : null,
        due_day ? Number(due_day) : null
      );
    return findByIdWithBalance(info.lastInsertRowid);
  }

  function createIfNotExists({ name, color, icon, initial_balance, exclude_from_total }) {
    db.prepare(
      `INSERT OR IGNORE INTO wallets (name, color, icon, initial_balance, exclude_from_total)
       VALUES (?, ?, ?, ?, ?)`
    ).run(
      name,
      color || '#8b5cf6',
      icon || 'wallet',
      initial_balance !== undefined ? initial_balance : 0.0,
      exclude_from_total ? 1 : 0
    );
    return findByName(name);
  }

  function update(id, { name, color, icon, initial_balance, exclude_from_total, archived = 0, credit_limit = 0, billing_day = null, due_day = null }) {
    const info = db
      .prepare(
        `UPDATE wallets
         SET name = ?, color = ?, icon = ?, initial_balance = ?, initial_paise = ?, exclude_from_total = ?, archived = ?,
             credit_limit = ?, billing_day = ?, due_day = ?
         WHERE id = ?`
      )
      .run(
        name,
        color,
        icon,
        initial_balance,
        Math.round(Number(initial_balance || 0) * 100),
        exclude_from_total ? 1 : 0,
        archived ? 1 : 0,
        Number(credit_limit || 0),
        billing_day ? Number(billing_day) : null,
        due_day ? Number(due_day) : null,
        id
      );
    if (info.changes === 0) return null;
    return findByIdWithBalance(id);
  }

  function remove(id) {
    const info = db.prepare('DELETE FROM wallets WHERE id = ?').run(id);
    return info.changes > 0;
  }

  function countAll() {
    return db.prepare('SELECT COUNT(*) AS count FROM wallets').get().count;
  }

  return {
    findById,
    findByName,
    findAllWithBalances,
    findByIdWithBalance,
    create,
    createIfNotExists,
    update,
    remove,
    countAll
  };
}

module.exports = { createWalletModel };
