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

  function create({ name, type, color, icon, parent_id = null }) {
    const info = db
      .prepare(
        `INSERT INTO categories (name, type, color, icon, parent_id)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(name, type, color || '#8b5cf6', icon || 'tag', parent_id || null);
    return findById(info.lastInsertRowid);
  }

  function update(id, { name, color, icon, parent_id }) {
    const existing = findById(id);
    if (!existing) return null;
    const nextName = name !== undefined ? String(name).trim() : existing.name;
    const nextColor = color !== undefined ? color : existing.color;
    const nextIcon = icon !== undefined ? icon : existing.icon;
    const nextParent = parent_id !== undefined ? parent_id : existing.parent_id;

    db.prepare(
      `UPDATE categories SET name = ?, color = ?, icon = ?, parent_id = ? WHERE id = ?`
    ).run(nextName, nextColor, nextIcon, nextParent, id);

    if (nextName !== existing.name) {
      db.prepare('UPDATE transactions SET category = ? WHERE category = ?').run(nextName, existing.name);
      db.prepare('UPDATE budgets SET category = ? WHERE category = ?').run(nextName, existing.name);
    }
    return findById(id);
  }

  function createIfNotExists({ name, type, color, icon }) {
    db.prepare(
      `INSERT OR IGNORE INTO categories (name, type, color, icon)
       VALUES (?, ?, ?, ?)`
    ).run(name, type, color || '#8b5cf6', icon || 'tag');
    return findByName(name);
  }

  function remove(id) {
    db.prepare('DELETE FROM categories WHERE parent_id = ?').run(id);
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
    update,
    createIfNotExists,
    remove,
    countAll
  };
}

module.exports = { createCategoryModel };
