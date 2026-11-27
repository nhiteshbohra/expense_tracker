'use strict';

function createCategoryModel(db) {
  function findById(id) {
    return db.prepare('SELECT * FROM categories WHERE id = ?').get(id) || null;
  }

  function findByName(name) {
    return db.prepare('SELECT * FROM categories WHERE name = ?').get(name) || null;
  }

  function findAll({ type } = {}) {
    if (type) {
      return db
        .prepare('SELECT * FROM categories WHERE type = ? ORDER BY name ASC')
        .all(type);
    }
    return db.prepare('SELECT * FROM categories ORDER BY type ASC, name ASC').all();
  }

  function create({ name, type, color, icon }) {
    const info = db
      .prepare(
        `INSERT INTO categories (name, type, color, icon)
         VALUES (?, ?, ?, ?)`
      )
      .run(name, type, color || '#8b5cf6', icon || 'tag');
    return findById(info.lastInsertRowid);
  }

  function createIfNotExists({ name, type, color, icon }) {
    db.prepare(
      `INSERT OR IGNORE INTO categories (name, type, color, icon)
       VALUES (?, ?, ?, ?)`
    ).run(name, type, color || '#8b5cf6', icon || 'tag');
    return findByName(name);
  }

  function remove(id) {
    const info = db.prepare('DELETE FROM categories WHERE id = ?').run(id);
    return info.changes > 0;
  }

  function countAll() {
    return db.prepare('SELECT COUNT(*) AS count FROM categories').get().count;
  }

  return {
    findById,
    findByName,
    findAll,
    create,
    createIfNotExists,
    remove,
    countAll
  };
}

module.exports = { createCategoryModel };
