'use strict';

function createTemplateModel(db) {
  function findById(id) {
    return db.prepare('SELECT * FROM templates WHERE id = ?').get(id) || null;
  }

  function findAll() {
    return db.prepare('SELECT * FROM templates ORDER BY id ASC').all();
  }

  function create({ name, type, category, amount, wallet, memo }) {
    const info = db
      .prepare(
        `INSERT INTO templates (name, type, category, amount, wallet, memo)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        name,
        type,
        category,
        amount,
        wallet || 'UPI',
        memo !== undefined && memo !== null ? String(memo) : ''
      );
    return findById(info.lastInsertRowid);
  }

  function countByWalletName(name) {
    return db.prepare('SELECT COUNT(*) AS count FROM templates WHERE wallet = ?').get(name).count;
  }

  function renameWalletRefs(oldName, newName) {
    db.prepare('UPDATE templates SET wallet = ? WHERE wallet = ?').run(newName, oldName);
  }

  function update(id, { name, type, category, amount, wallet, memo }) {
    db.prepare(
      `UPDATE templates SET name = ?, type = ?, category = ?, amount = ?, wallet = ?, memo = ? WHERE id = ?`
    ).run(
      name,
      type,
      category,
      amount,
      wallet || 'UPI',
      memo !== undefined && memo !== null ? String(memo) : '',
      id
    );
    return findById(id);
  }

  function remove(id) {
    const info = db.prepare('DELETE FROM templates WHERE id = ?').run(id);
    return info.changes > 0;
  }

  function countAll() {
    return db.prepare('SELECT COUNT(*) AS count FROM templates').get().count;
  }

  return {
    findById,
    findAll,
    create,
    update,
    countByWalletName,
    renameWalletRefs,
    remove,
    countAll
  };
}

module.exports = { createTemplateModel };
