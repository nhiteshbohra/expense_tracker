'use strict';

const { DEFAULT_GOAL_IMAGE_URL } = require('../config/constants');

function enrichGoal(row) {
  if (!row) return null;
  const percentage =
    row.target_amount > 0 ? Math.min(100, Math.round((row.saved_amount / row.target_amount) * 100)) : 0;
  return { ...row, percentage };
}

function createGoalModel(db) {
  function findById(id) {
    const row = db.prepare('SELECT * FROM goals WHERE id = ?').get(id);
    return enrichGoal(row);
  }

  function findAll() {
    return db
      .prepare('SELECT * FROM goals ORDER BY target_amount DESC, id ASC')
      .all()
      .map(enrichGoal);
  }

  function create({ name, target_amount, saved_amount, target_date, image_url }) {
    const info = db
      .prepare(
        `INSERT INTO goals (name, target_amount, saved_amount, target_date, image_url)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        name,
        target_amount,
        saved_amount !== undefined ? saved_amount : 0.0,
        target_date || null,
        image_url || DEFAULT_GOAL_IMAGE_URL
      );
    return findById(info.lastInsertRowid);
  }

  function updateSavedAmount(id, savedAmount) {
    const info = db.prepare('UPDATE goals SET saved_amount = ? WHERE id = ?').run(savedAmount, id);
    if (info.changes === 0) return null;
    return findById(id);
  }

  function remove(id) {
    const info = db.prepare('DELETE FROM goals WHERE id = ?').run(id);
    return info.changes > 0;
  }

  function countAll() {
    return db.prepare('SELECT COUNT(*) AS count FROM goals').get().count;
  }

  return {
    findById,
    findAll,
    create,
    updateSavedAmount,
    remove,
    countAll
  };
}

module.exports = { createGoalModel };
