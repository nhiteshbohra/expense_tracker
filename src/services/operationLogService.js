'use strict';

const { generateUuid, computeOperationChecksum } = require('./cryptoService');

function ensureIdentity(db) {
  const row = db.prepare('SELECT * FROM local_device_identity WHERE id = 1').get();
  if (!row) {
    throw new Error('local_device_identity not initialized');
  }
  return row;
}

/**
 * Record an immutable synchronization operation inside the current SQLite transaction.
 */
function recordLocalOperation(db, { entityType, entityId, operationType, baseRevision = 0, changedFields = [], payload = {} }) {
  const identity = ensureIdentity(db);
  const seq = identity.next_sequence;
  db.prepare('UPDATE local_device_identity SET next_sequence = next_sequence + 1 WHERE id = 1').run();

  const op = {
    operation_id: generateUuid(),
    entity_type: entityType,
    entity_id: String(entityId),
    operation_type: operationType,
    origin_device_id: identity.device_id,
    origin_sequence: seq,
    schema_version: 1,
    base_revision: baseRevision,
    changed_fields: changedFields,
    payload,
    created_at: new Date().toISOString()
  };
  const checksum = computeOperationChecksum(op);

  db.prepare(`
    INSERT INTO sync_operations (
      operation_id, entity_type, entity_id, operation_type,
      origin_device_id, origin_sequence, schema_version, base_revision,
      changed_fields, payload, created_at, checksum
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    op.operation_id,
    op.entity_type,
    op.entity_id,
    op.operation_type,
    op.origin_device_id,
    op.origin_sequence,
    op.schema_version,
    op.base_revision,
    JSON.stringify(op.changed_fields),
    JSON.stringify(op.payload),
    op.created_at,
    checksum
  );

  return { ...op, checksum };
}

/**
 * Get current per-origin max sequence vector across all origins stored on this device.
 */
function getSyncVector(db) {
  const rows = db.prepare(`
    SELECT origin_device_id, MAX(origin_sequence) AS max_seq
    FROM sync_operations
    GROUP BY origin_device_id
  `).all();
  const vector = {};
  for (const r of rows) {
    vector[r.origin_device_id] = r.max_seq;
  }
  return vector;
}

/**
 * Retrieve operations missing from a peer's vector (supports transitive relay A -> B -> C).
 */
function getMissingOperations(db, remoteVector = {}, limit = 200) {
  const allRows = db.prepare(`
    SELECT * FROM sync_operations
    ORDER BY origin_device_id ASC, origin_sequence ASC
  `).all();

  const missing = [];
  for (const r of allRows) {
    const knownSeq = Number(remoteVector[r.origin_device_id] || 0);
    if (r.origin_sequence > knownSeq) {
      missing.push({
        operation_id: r.operation_id,
        entity_type: r.entity_type,
        entity_id: r.entity_id,
        operation_type: r.operation_type,
        origin_device_id: r.origin_device_id,
        origin_sequence: r.origin_sequence,
        schema_version: r.schema_version,
        base_revision: r.base_revision,
        changed_fields: JSON.parse(r.changed_fields || '[]'),
        payload: JSON.parse(r.payload || '{}'),
        created_at: r.created_at,
        checksum: r.checksum
      });
      if (missing.length >= limit) break;
    }
  }
  return missing;
}

function getLocalConcurrentChangedFields(db, entityType, entityId, baseRevision, incomingOriginDeviceId) {
  const ops = db.prepare(`
    SELECT changed_fields, origin_device_id, operation_id
    FROM sync_operations
    WHERE entity_type = ? AND entity_id = ? AND base_revision >= ?
    ORDER BY origin_sequence DESC
  `).all(entityType, String(entityId), Math.max(0, baseRevision));

  const fieldToOp = new Map();
  for (const op of ops) {
    if (op.origin_device_id === incomingOriginDeviceId) continue;
    const fields = JSON.parse(op.changed_fields || '[]');
    for (const f of fields) {
      if (!fieldToOp.has(f)) fieldToOp.set(f, op.operation_id);
    }
  }
  return fieldToOp;
}

function createConflictRecord(db, { entityType, entityId, fieldName, localValue, remoteValue, localOpId, remoteOpId, remoteDeviceId, conflictType }) {
  const conflictId = generateUuid();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO conflicts (
      conflict_id, entity_type, entity_id, field_name,
      local_value, remote_value, local_operation_id, remote_operation_id,
      remote_device_id, conflict_type, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Open', ?)
  `).run(
    conflictId,
    entityType,
    String(entityId),
    fieldName,
    localValue !== undefined ? JSON.stringify(localValue) : null,
    remoteValue !== undefined ? JSON.stringify(remoteValue) : null,
    localOpId || null,
    remoteOpId || null,
    remoteDeviceId || null,
    conflictType,
    now
  );
  return conflictId;
}

function applyTransactionOp(db, op) {
  const uuid = op.entity_id;
  const p = op.payload || {};
  const amountPaise = p.amount_paise !== undefined ? Math.round(Number(p.amount_paise)) : Math.round(Number(p.amount || 0) * 100);
  const amountReal = amountPaise / 100;

  if (op.operation_type === 'CREATE') {
    const existing = db.prepare('SELECT * FROM transactions WHERE uuid = ?').get(uuid);
    if (existing) return { status: 'duplicate' };

    db.prepare(`
      INSERT INTO transactions (
        uuid, date, type, category, amount, amount_paise, currency, memo,
        wallet, transfer_wallet, origin_device_id, last_modified_device_id,
        revision, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)
    `).run(
      uuid,
      p.date || op.created_at,
      p.type || 'Expense',
      p.category || 'Miscellaneous',
      amountReal,
      amountPaise,
      p.currency || 'INR',
      p.memo || '',
      p.wallet || 'UPI',
      p.transfer_wallet || null,
      op.origin_device_id,
      op.origin_device_id,
      op.created_at
    );
    return { status: 'applied' };
  }

  const existing = db.prepare('SELECT * FROM transactions WHERE uuid = ?').get(uuid);

  if (op.operation_type === 'UPDATE') {
    if (!existing) {
      // Out-of-order UPDATE before CREATE or missing entity: upsert cleanly
      db.prepare(`
        INSERT INTO transactions (
          uuid, date, type, category, amount, amount_paise, currency, memo,
          wallet, transfer_wallet, origin_device_id, last_modified_device_id,
          revision, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      `).run(
        uuid, p.date || op.created_at, p.type || 'Expense', p.category || 'Miscellaneous',
        amountReal, amountPaise, p.currency || 'INR', p.memo || '',
        p.wallet || 'UPI', p.transfer_wallet || null,
        op.origin_device_id, op.origin_device_id, (op.base_revision || 1) + 1, op.created_at
      );
      return { status: 'applied' };
    }

    if (existing.deleted_at) {
      // Case D: Delete vs Edit conflict
      createConflictRecord(db, {
        entityType: 'transaction',
        entityId: uuid,
        fieldName: 'deleted_at',
        localValue: { deleted_at: existing.deleted_at },
        remoteValue: p,
        remoteOpId: op.operation_id,
        remoteDeviceId: op.origin_device_id,
        conflictType: 'DELETE_VS_EDIT'
      });
      return { status: 'conflict' };
    }

    const isConcurrent = existing.revision > op.base_revision && existing.last_modified_device_id !== op.origin_device_id;
    const changedFields = Array.isArray(op.changed_fields) && op.changed_fields.length > 0
      ? op.changed_fields
      : ['amount_paise', 'category', 'memo', 'wallet', 'type', 'date', 'transfer_wallet'];

    let hasConflict = false;
    const merged = {
      date: existing.date,
      type: existing.type,
      category: existing.category,
      amount_paise: existing.amount_paise !== null ? existing.amount_paise : Math.round(existing.amount * 100),
      currency: existing.currency,
      memo: existing.memo,
      wallet: existing.wallet,
      transfer_wallet: existing.transfer_wallet
    };

    if (isConcurrent) {
      const localFieldOps = getLocalConcurrentChangedFields(db, 'transaction', uuid, op.base_revision, op.origin_device_id);
      for (const field of changedFields) {
        const remoteVal = field === 'amount_paise' || field === 'amount' ? amountPaise : p[field];
        const localVal = field === 'amount' ? merged.amount_paise : merged[field];
        const normalizedField = field === 'amount' ? 'amount_paise' : field;

        if (localFieldOps.has(field) || localFieldOps.has(normalizedField)) {
          if (remoteVal !== localVal) {
            hasConflict = true;
            createConflictRecord(db, {
              entityType: 'transaction',
              entityId: uuid,
              fieldName: normalizedField,
              localValue: localVal,
              remoteValue: remoteVal,
              localOpId: localFieldOps.get(field) || localFieldOps.get(normalizedField),
              remoteOpId: op.operation_id,
              remoteDeviceId: op.origin_device_id,
              conflictType: 'CONCURRENT_FIELD_EDIT'
            });
          }
        } else if (remoteVal !== undefined) {
          // Case B: Disjoint field — safe auto-merge
          merged[normalizedField] = remoteVal;
        }
      }
    } else {
      for (const field of changedFields) {
        const normalizedField = field === 'amount' ? 'amount_paise' : field;
        const remoteVal = normalizedField === 'amount_paise' ? amountPaise : p[field];
        if (remoteVal !== undefined) merged[normalizedField] = remoteVal;
      }
    }

    db.prepare(`
      UPDATE transactions
      SET date = ?, type = ?, category = ?, amount = ?, amount_paise = ?,
          currency = ?, memo = ?, wallet = ?, transfer_wallet = ?,
          last_modified_device_id = ?, revision = revision + 1, updated_at = ?
      WHERE uuid = ?
    `).run(
      merged.date,
      merged.type,
      merged.category,
      merged.amount_paise / 100,
      merged.amount_paise,
      merged.currency,
      merged.memo,
      merged.wallet,
      merged.transfer_wallet,
      op.origin_device_id,
      op.created_at,
      uuid
    );

    return { status: hasConflict ? 'conflict' : 'applied' };
  }

  if (op.operation_type === 'DELETE') {
    if (!existing) {
      db.prepare(`
        INSERT OR IGNORE INTO tombstones (entity_type, entity_id, deleted_at, origin_device_id, operation_id)
        VALUES ('transaction', ?, ?, ?, ?)
      `).run(uuid, op.created_at, op.origin_device_id, op.operation_id);
      return { status: 'applied' };
    }

    if (existing.deleted_at) return { status: 'duplicate' };

    if (existing.revision > op.base_revision && existing.last_modified_device_id !== op.origin_device_id) {
      // Case D: Edit vs Delete conflict
      createConflictRecord(db, {
        entityType: 'transaction',
        entityId: uuid,
        fieldName: 'deleted_at',
        localValue: {
          amount_paise: existing.amount_paise,
          category: existing.category,
          memo: existing.memo,
          wallet: existing.wallet,
          revision: existing.revision
        },
        remoteValue: { deleted_at: op.created_at },
        remoteOpId: op.operation_id,
        remoteDeviceId: op.origin_device_id,
        conflictType: 'EDIT_VS_DELETE'
      });
      return { status: 'conflict' };
    }

    db.prepare(`
      UPDATE transactions
      SET deleted_at = ?, last_modified_device_id = ?, revision = revision + 1, updated_at = ?
      WHERE uuid = ?
    `).run(op.created_at, op.origin_device_id, op.created_at, uuid);

    db.prepare(`
      INSERT OR REPLACE INTO tombstones (entity_type, entity_id, deleted_at, origin_device_id, operation_id)
      VALUES ('transaction', ?, ?, ?, ?)
    `).run(uuid, op.created_at, op.origin_device_id, op.operation_id);
    return { status: 'applied' };
  }

  return { status: 'ignored' };
}

function applyGenericEntityOp(db, op) {
  const p = op.payload || {};
  if (op.entity_type === 'wallet') {
    if (op.operation_type === 'CREATE' || op.operation_type === 'UPDATE') {
      const initPaise = Math.round(Number(p.initial_balance || 0) * 100);
      db.prepare(`
        INSERT INTO wallets (name, color, icon, initial_balance, initial_paise, exclude_from_total)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(name) DO UPDATE SET
          color = excluded.color,
          icon = excluded.icon,
          initial_balance = excluded.initial_balance,
          initial_paise = excluded.initial_paise,
          exclude_from_total = excluded.exclude_from_total
      `).run(p.name || op.entity_id, p.color || '#059669', p.icon || 'wallet', initPaise / 100, initPaise, p.exclude_from_total ? 1 : 0);
    } else if (op.operation_type === 'DELETE') {
      db.prepare('DELETE FROM wallets WHERE name = ?').run(op.entity_id);
    }
    return { status: 'applied' };
  }

  if (op.entity_type === 'category') {
    if (op.operation_type === 'CREATE' || op.operation_type === 'UPDATE') {
      db.prepare(`
        INSERT INTO categories (name, type, color, icon) VALUES (?, ?, ?, ?)
        ON CONFLICT(name) DO UPDATE SET type = excluded.type, color = excluded.color, icon = excluded.icon
      `).run(p.name || op.entity_id, p.type || 'Expense', p.color || '#059669', p.icon || 'tag');
    }
    return { status: 'applied' };
  }

  if (op.entity_type === 'budget') {
    if (op.operation_type === 'CREATE' || op.operation_type === 'UPDATE') {
      const limitPaise = Math.round(Number(p.monthly_limit || 0) * 100);
      db.prepare(`
        INSERT INTO budgets (category, monthly_limit, limit_paise) VALUES (?, ?, ?)
        ON CONFLICT(category) DO UPDATE SET monthly_limit = excluded.monthly_limit, limit_paise = excluded.limit_paise
      `).run(p.category || op.entity_id, limitPaise / 100, limitPaise);
    } else if (op.operation_type === 'DELETE') {
      db.prepare('DELETE FROM budgets WHERE category = ?').run(op.entity_id);
    }
    return { status: 'applied' };
  }

  return { status: 'applied' };
}

/**
 * Validate, deduplicate, and apply incoming operations atomically.
 */
function applyIncomingOperations(db, peerDeviceId, operations = []) {
  if (!Array.isArray(operations)) {
    throw new Error('Operations payload must be an array');
  }

  const now = new Date().toISOString();
  let applied = 0;
  let duplicates = 0;
  let conflictsCreated = 0;
  let rejected = 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const op of operations) {
      if (!op || !op.operation_id || !op.entity_type || !op.entity_id || !op.origin_device_id || !op.checksum) {
        rejected++;
        continue;
      }

      const expectedChecksum = computeOperationChecksum(op);
      if (expectedChecksum !== op.checksum) {
        rejected++;
        continue;
      }

      const dup = db.prepare('SELECT operation_id FROM sync_operations WHERE operation_id = ?').get(op.operation_id);
      if (dup) {
        duplicates++;
        db.prepare(`
          INSERT OR IGNORE INTO sync_receipts (operation_id, peer_device_id, received_at)
          VALUES (?, ?, ?)
        `).run(op.operation_id, peerDeviceId, now);
        continue;
      }

      db.prepare(`
        INSERT INTO sync_operations (
          operation_id, entity_type, entity_id, operation_type,
          origin_device_id, origin_sequence, schema_version, base_revision,
          changed_fields, payload, created_at, checksum
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        op.operation_id,
        op.entity_type,
        String(op.entity_id),
        op.operation_type,
        op.origin_device_id,
        op.origin_sequence,
        op.schema_version || 1,
        op.base_revision || 0,
        JSON.stringify(op.changed_fields || []),
        JSON.stringify(op.payload || {}),
        op.created_at,
        op.checksum
      );

      let outcome;
      if (op.entity_type === 'transaction') {
        outcome = applyTransactionOp(db, op);
      } else {
        outcome = applyGenericEntityOp(db, op);
      }

      if (outcome.status === 'conflict') conflictsCreated++;
      else if (outcome.status === 'duplicate') duplicates++;
      else applied++;

      db.prepare(`
        INSERT OR IGNORE INTO sync_receipts (operation_id, peer_device_id, received_at)
        VALUES (?, ?, ?)
      `).run(op.operation_id, peerDeviceId, now);

      db.prepare(`
        INSERT INTO sync_cursors (peer_device_id, origin_device_id, last_sequence, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(peer_device_id, origin_device_id) DO UPDATE SET
          last_sequence = MAX(sync_cursors.last_sequence, excluded.last_sequence),
          updated_at = excluded.updated_at
      `).run(peerDeviceId, op.origin_device_id, op.origin_sequence, now);
    }

    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }

  return { applied, duplicates, conflictsCreated, rejected };
}

function listConflicts(db, status = 'Open') {
  if (status) {
    return db.prepare('SELECT * FROM conflicts WHERE status = ? ORDER BY created_at DESC').all(status);
  }
  return db.prepare('SELECT * FROM conflicts ORDER BY created_at DESC').all();
}

function resolveConflict(db, conflictId, { choice, customValue } = {}) {
  const conflict = db.prepare('SELECT * FROM conflicts WHERE conflict_id = ?').get(conflictId);
  if (!conflict) return null;
  if (conflict.status === 'Resolved') return conflict;

  const identity = ensureIdentity(db);
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db.prepare('SELECT * FROM transactions WHERE uuid = ?').get(conflict.entity_id);
    if (existing) {
      if (conflict.conflict_type === 'DELETE_VS_EDIT' || conflict.conflict_type === 'EDIT_VS_DELETE') {
        const keepDeleted =
          (conflict.conflict_type === 'DELETE_VS_EDIT' && choice === 'local') ||
          (conflict.conflict_type === 'EDIT_VS_DELETE' && choice === 'remote');

        if (keepDeleted) {
          db.prepare('UPDATE transactions SET deleted_at = ?, last_modified_device_id = ?, revision = revision + 1, updated_at = ? WHERE uuid = ?')
            .run(now, identity.device_id, now, conflict.entity_id);
          recordLocalOperation(db, {
            entityType: 'transaction',
            entityId: conflict.entity_id,
            operationType: 'DELETE',
            baseRevision: existing.revision,
            changedFields: ['deleted_at'],
            payload: { deleted_at: now }
          });
        } else {
          const remotePayload = conflict.conflict_type === 'DELETE_VS_EDIT' ? JSON.parse(conflict.remote_value || '{}') : JSON.parse(conflict.local_value || '{}');
          const restoredPaise = remotePayload.amount_paise !== undefined ? remotePayload.amount_paise : existing.amount_paise;
          db.prepare(`
            UPDATE transactions
            SET deleted_at = NULL, amount_paise = ?, amount = ?, category = COALESCE(?, category),
                memo = COALESCE(?, memo), last_modified_device_id = ?, revision = revision + 1, updated_at = ?
            WHERE uuid = ?
          `).run(restoredPaise, restoredPaise / 100, remotePayload.category || null, remotePayload.memo !== undefined ? remotePayload.memo : null, identity.device_id, now, conflict.entity_id);
          recordLocalOperation(db, {
            entityType: 'transaction',
            entityId: conflict.entity_id,
            operationType: 'UPDATE',
            baseRevision: existing.revision,
            changedFields: ['deleted_at', 'amount_paise', 'category', 'memo'],
            payload: { deleted_at: null, amount_paise: restoredPaise, category: remotePayload.category || existing.category, memo: remotePayload.memo !== undefined ? remotePayload.memo : existing.memo }
          });
        }
      } else {
        // CONCURRENT_FIELD_EDIT
        let chosenVal;
        if (choice === 'local') chosenVal = JSON.parse(conflict.local_value);
        else if (choice === 'remote') chosenVal = JSON.parse(conflict.remote_value);
        else chosenVal = customValue;

        const field = conflict.field_name;
        if (field === 'amount_paise') {
          const paise = Math.round(Number(chosenVal));
          db.prepare('UPDATE transactions SET amount_paise = ?, amount = ?, last_modified_device_id = ?, revision = revision + 1, updated_at = ? WHERE uuid = ?')
            .run(paise, paise / 100, identity.device_id, now, conflict.entity_id);
          recordLocalOperation(db, {
            entityType: 'transaction',
            entityId: conflict.entity_id,
            operationType: 'UPDATE',
            baseRevision: existing.revision,
            changedFields: ['amount_paise'],
            payload: { amount_paise: paise }
          });
        } else if (['category', 'memo', 'wallet', 'type', 'date', 'transfer_wallet'].includes(field)) {
          db.prepare(`UPDATE transactions SET ${field} = ?, last_modified_device_id = ?, revision = revision + 1, updated_at = ? WHERE uuid = ?`)
            .run(chosenVal, identity.device_id, now, conflict.entity_id);
          recordLocalOperation(db, {
            entityType: 'transaction',
            entityId: conflict.entity_id,
            operationType: 'UPDATE',
            baseRevision: existing.revision,
            changedFields: [field],
            payload: { [field]: chosenVal }
          });
        }
      }
    }

    db.prepare(`
      UPDATE conflicts
      SET status = 'Resolved', resolution_choice = ?, resolved_at = ?
      WHERE conflict_id = ?
    `).run(choice || 'custom', now, conflictId);

    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }

  return db.prepare('SELECT * FROM conflicts WHERE conflict_id = ?').get(conflictId);
}

module.exports = {
  recordLocalOperation,
  getSyncVector,
  getMissingOperations,
  applyIncomingOperations,
  listConflicts,
  resolveConflict
};
