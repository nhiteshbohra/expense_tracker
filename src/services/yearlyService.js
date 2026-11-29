'use strict';

const fs = require('fs');
const path = require('path');
const { AppError } = require('../utils/errors');
const { createWalletModel } = require('../models/walletModel');
const { createEncryptedBackup } = require('./backupService');
const { serializeTransactionsCsv } = require('./csvService');
const { generateUuid } = require('./cryptoService');

function resolvePeriodBounds(periodKey, mode = 'calendar') {
  const key = String(periodKey || '').trim();
  if (/^FY\d{4}-\d{2}$/i.test(key)) {
    const startYear = parseInt(key.slice(2, 6), 10);
    const endYear = startYear + 1;
    return {
      periodKey: `FY${startYear}-${String(endYear).slice(-2)}`,
      periodType: 'fy',
      label: `FY ${startYear}-${String(endYear).slice(-2)} (Apr–Mar)`,
      startDate: `${startYear}-04-01T00:00:00.000Z`,
      endDate: `${endYear}-03-31T23:59:59.999Z`
    };
  }
  if (/^\d{4}$/.test(key)) {
    const year = parseInt(key, 10);
    if (mode === 'fy') {
      const endYear = year + 1;
      return {
        periodKey: `FY${year}-${String(endYear).slice(-2)}`,
        periodType: 'fy',
        label: `FY ${year}-${String(endYear).slice(-2)} (Apr–Mar)`,
        startDate: `${year}-04-01T00:00:00.000Z`,
        endDate: `${endYear}-03-31T23:59:59.999Z`
      };
    }
    return {
      periodKey: String(year),
      periodType: 'calendar',
      label: `${year} (Jan–Dec)`,
      startDate: `${year}-01-01T00:00:00.000Z`,
      endDate: `${year}-12-31T23:59:59.999Z`
    };
  }
  throw new AppError('Invalid periodKey (use YYYY like 2026 or FY2025-26)', 400, 'INVALID_PERIOD');
}

function getPeriodKeyForDate(isoDate, mode = 'calendar') {
  const str = String(isoDate || '');
  const year = parseInt(str.slice(0, 4), 10);
  const month = parseInt(str.slice(5, 7), 10);
  if (!Number.isInteger(year)) return null;
  if (mode === 'fy') {
    const fyStart = month >= 4 ? year : year - 1;
    return `FY${fyStart}-${String(fyStart + 1).slice(-2)}`;
  }
  return String(year);
}

function resolveYearlyDir(db, explicitDir, periodKey) {
  let baseDir = explicitDir && String(explicitDir).trim() ? path.resolve(String(explicitDir).trim()) : null;
  if (!baseDir) {
    try {
      const row = db.prepare("SELECT value FROM user_settings WHERE key = 'auto_backup_dir'").get();
      if (row && row.value && String(row.value).trim()) {
        baseDir = path.resolve(String(row.value).trim());
      }
    } catch (_) {}
  }
  if (!baseDir) baseDir = path.join(process.cwd(), 'backups');
  return path.join(baseDir, 'yearly', periodKey);
}

function computeWalletDeltasPaise(txns) {
  const deltas = {};
  const add = (w, p) => {
    if (!w) return;
    deltas[w] = (deltas[w] || 0) + p;
  };
  for (const t of txns) {
    const p = t.amount_paise !== null && t.amount_paise !== undefined
      ? Number(t.amount_paise)
      : Math.round(Number(t.amount || 0) * 100);
    const feeP = Math.round(Number(t.fee || 0) * 100);
    if (t.type === 'Income') add(t.wallet, p);
    else if (t.type === 'Expense') add(t.wallet, -p);
    else if (t.type === 'Transfer') {
      add(t.wallet, -(p + feeP));
      add(t.transfer_wallet, p);
    }
  }
  return deltas;
}

function createYearlyService(db) {
  const walletModel = createWalletModel(db);

  function listYears({ mode = 'calendar' } = {}) {
    const normalizedMode = mode === 'fy' ? 'fy' : 'calendar';
    const activeRows = db
      .prepare('SELECT id, date, type, amount, amount_paise, wallet FROM transactions WHERE deleted_at IS NULL')
      .all();

    const buckets = new Map();
    for (const r of activeRows) {
      const key = getPeriodKeyForDate(r.date, normalizedMode);
      if (!key) continue;
      if (!buckets.has(key)) {
        const bounds = resolvePeriodBounds(key, normalizedMode);
        buckets.set(key, {
          ...bounds,
          status: 'Active',
          transactionCount: 0,
          incomePaise: 0,
          expensePaise: 0,
          backupFilePath: null,
          csvFilePath: null,
          closedAt: null
        });
      }
      const b = buckets.get(key);
      b.transactionCount += 1;
      const p = r.amount_paise !== null && r.amount_paise !== undefined
        ? Number(r.amount_paise)
        : Math.round(Number(r.amount || 0) * 100);
      if (r.type === 'Income') b.incomePaise += p;
      else if (r.type === 'Expense') b.expensePaise += p;
    }

    // Ensure current year always appears even if empty
    const currentKey = getPeriodKeyForDate(new Date().toISOString(), normalizedMode);
    if (currentKey && !buckets.has(currentKey)) {
      const bounds = resolvePeriodBounds(currentKey, normalizedMode);
      buckets.set(currentKey, {
        ...bounds,
        status: 'Active',
        transactionCount: 0,
        incomePaise: 0,
        expensePaise: 0,
        backupFilePath: null,
        csvFilePath: null,
        closedAt: null
      });
    }

    const activeList = Array.from(buckets.values()).map((b) => ({
      periodKey: b.periodKey,
      label: b.label,
      periodType: b.periodType,
      startDate: b.startDate.slice(0, 10),
      endDate: b.endDate.slice(0, 10),
      status: 'Active',
      transactionCount: b.transactionCount,
      totalIncome: Math.round(b.incomePaise) / 100,
      totalExpense: Math.round(b.expensePaise) / 100,
      netSavings: Math.round(b.incomePaise - b.expensePaise) / 100,
      backupFilePath: null,
      csvFilePath: null,
      closedAt: null
    }));

    const archives = db
      .prepare("SELECT * FROM yearly_archives WHERE status = 'Closed' ORDER BY start_date DESC")
      .all()
      .map((a) => ({
        periodKey: a.period_key,
        label: a.period_type === 'fy' ? `${a.period_key.replace(/^FY/i, 'FY ')} (Apr–Mar)` : `${a.period_key} (Jan–Dec)`,
        periodType: a.period_type,
        startDate: a.start_date.slice(0, 10),
        endDate: a.end_date.slice(0, 10),
        status: a.status,
        transactionCount: a.transaction_count,
        totalIncome: a.total_income,
        totalExpense: a.total_expense,
        netSavings: a.net_savings,
        openingBalances: JSON.parse(a.opening_balances || '{}'),
        closingBalances: JSON.parse(a.closing_balances || '{}'),
        backupFilePath: a.backup_file_path,
        csvFilePath: a.csv_file_path,
        closedAt: a.closed_at
      }));

    // Merge: closed archives take their own entry unless same key also has new active rows
    const merged = [...activeList];
    for (const arch of archives) {
      const idx = merged.findIndex((m) => m.periodKey === arch.periodKey);
      if (idx >= 0 && merged[idx].transactionCount === 0) {
        merged[idx] = arch;
      } else {
        merged.push(arch);
      }
    }

    merged.sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)) || (a.status === 'Active' ? -1 : 1));
    return merged;
  }

  function backupYear(periodKey, { mode = 'calendar', passphrase = 'local-auto-backup-key', backupDir = null } = {}) {
    const bounds = resolvePeriodBounds(periodKey, mode);
    const txns = db
      .prepare('SELECT * FROM transactions WHERE deleted_at IS NULL AND date >= ? AND date <= ? ORDER BY date DESC, id DESC')
      .all(bounds.startDate, bounds.endDate);

    const archTxns = txns.length > 0
      ? txns
      : db.prepare('SELECT * FROM archived_transactions WHERE period_key = ? ORDER BY date DESC, id DESC').all(bounds.periodKey);

    const yearDir = resolveYearlyDir(db, backupDir, bounds.periodKey);
    fs.mkdirSync(yearDir, { recursive: true });

    const effectivePass = passphrase && String(passphrase).length >= 4 ? String(passphrase) : 'local-auto-backup-key';
    const bkp = createEncryptedBackup(db, { passphrase: effectivePass, backupDir: yearDir });
    const csvContent = serializeTransactionsCsv(archTxns);
    const csvPath = path.join(yearDir, `RupeeTrack_${bounds.periodKey}.csv`);
    fs.writeFileSync(csvPath, csvContent, 'utf8');

    let incP = 0;
    let expP = 0;
    for (const t of archTxns) {
      const p = t.amount_paise !== null && t.amount_paise !== undefined ? Number(t.amount_paise) : Math.round(Number(t.amount || 0) * 100);
      if (t.type === 'Income') incP += p;
      else if (t.type === 'Expense') expP += p;
    }

    return {
      periodKey: bounds.periodKey,
      label: bounds.label,
      transactionCount: archTxns.length,
      totalIncome: incP / 100,
      totalExpense: expP / 100,
      netSavings: (incP - expP) / 100,
      backupFilePath: bkp.file_path,
      csvFilePath: csvPath
    };
  }

  function closeAndRolloverYear(periodKey, { mode = 'calendar', passphrase = 'local-auto-backup-key', backupDir = null } = {}) {
    const bounds = resolvePeriodBounds(periodKey, mode);
    const existingClosed = db
      .prepare("SELECT * FROM yearly_archives WHERE period_key = ? AND status = 'Closed'")
      .get(bounds.periodKey);
    if (existingClosed) {
      throw new AppError(`Period ${bounds.periodKey} is already closed and archived`, 409, 'ALREADY_CLOSED');
    }

    const txns = db
      .prepare('SELECT * FROM transactions WHERE deleted_at IS NULL AND date >= ? AND date <= ? ORDER BY date ASC, id ASC')
      .all(bounds.startDate, bounds.endDate);
    if (txns.length === 0) {
      throw new AppError(`No active transactions found in ${bounds.periodKey} to archive`, 400, 'NO_TRANSACTIONS');
    }

    // 1. Always create verified full encrypted backup + plain CSV archive BEFORE mutating DB
    const bkpResult = backupYear(bounds.periodKey, { mode: bounds.periodType, passphrase, backupDir });

    const walletsBefore = walletModel.findAllWithBalances();
    const openingBalances = {};
    const closingBalances = {};
    for (const w of walletsBefore) {
      openingBalances[w.name] = Number(w.initial_balance || 0);
    }

    const deltasPaise = computeWalletDeltasPaise(txns);
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE');
    try {
      const insArch = db.prepare(`
        INSERT INTO archived_transactions (
          period_key, original_id, uuid, date, type, category, amount, amount_paise,
          currency, memo, notes, fee, wallet, transfer_wallet, archived_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const delTxn = db.prepare('DELETE FROM transactions WHERE id = ?');

      for (const t of txns) {
        const paise = t.amount_paise !== null && t.amount_paise !== undefined
          ? Number(t.amount_paise)
          : Math.round(Number(t.amount || 0) * 100);
        insArch.run(
          bounds.periodKey,
          t.id,
          t.uuid || null,
          t.date,
          t.type,
          t.category,
          paise / 100,
          paise,
          t.currency || 'INR',
          t.memo || '',
          t.notes || '',
          Number(t.fee || 0),
          t.wallet || 'UPI',
          t.transfer_wallet || null,
          now
        );
        delTxn.run(t.id);
      }

      // Carry forward each wallet's period net delta into initial_balance so live current_balance is unchanged
      const updWallet = db.prepare('UPDATE wallets SET initial_balance = ?, initial_paise = ? WHERE id = ?');
      for (const w of walletsBefore) {
        const deltaP = deltasPaise[w.name] || 0;
        const oldInitP = Math.round(Number(w.initial_balance || 0) * 100);
        const newInitP = oldInitP + deltaP;
        updWallet.run(newInitP / 100, newInitP, w.id);
        closingBalances[w.name] = newInitP / 100;
      }

      db.prepare(`
        INSERT INTO yearly_archives (
          period_key, period_type, start_date, end_date, transaction_count,
          total_income, total_expense, net_savings, opening_balances, closing_balances,
          backup_file_path, csv_file_path, status, closed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Closed', ?)
        ON CONFLICT(period_key) DO UPDATE SET
          transaction_count = excluded.transaction_count,
          total_income = excluded.total_income,
          total_expense = excluded.total_expense,
          net_savings = excluded.net_savings,
          opening_balances = excluded.opening_balances,
          closing_balances = excluded.closing_balances,
          backup_file_path = excluded.backup_file_path,
          csv_file_path = excluded.csv_file_path,
          status = 'Closed',
          closed_at = excluded.closed_at
      `).run(
        bounds.periodKey,
        bounds.periodType,
        bounds.startDate,
        bounds.endDate,
        bkpResult.transactionCount,
        bkpResult.totalIncome,
        bkpResult.totalExpense,
        bkpResult.netSavings,
        JSON.stringify(openingBalances),
        JSON.stringify(closingBalances),
        bkpResult.backupFilePath,
        bkpResult.csvFilePath,
        now
      );

      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }

    return {
      ok: true,
      periodKey: bounds.periodKey,
      archivedCount: txns.length,
      totalIncome: bkpResult.totalIncome,
      totalExpense: bkpResult.totalExpense,
      netSavings: bkpResult.netSavings,
      closingBalances,
      backupFilePath: bkpResult.backupFilePath,
      csvFilePath: bkpResult.csvFilePath
    };
  }

  function getYearTransactions(periodKey, { mode = 'calendar' } = {}) {
    const bounds = resolvePeriodBounds(periodKey, mode);
    const archive = db.prepare('SELECT * FROM yearly_archives WHERE period_key = ?').get(bounds.periodKey) || null;
    if (archive && archive.status === 'Closed') {
      const transactions = db
        .prepare('SELECT * FROM archived_transactions WHERE period_key = ? ORDER BY date DESC, id DESC')
        .all(bounds.periodKey);
      return {
        periodKey: bounds.periodKey,
        status: 'Closed',
        archive,
        transactions
      };
    }

    const transactions = db
      .prepare('SELECT * FROM transactions WHERE deleted_at IS NULL AND date >= ? AND date <= ? ORDER BY date DESC, id DESC')
      .all(bounds.startDate, bounds.endDate);
    return {
      periodKey: bounds.periodKey,
      status: 'Active',
      archive,
      transactions
    };
  }

  function exportYearCsv(periodKey, { mode = 'calendar' } = {}) {
    const res = getYearTransactions(periodKey, { mode });
    return {
      fileName: `RupeeTrack_${res.periodKey}.csv`,
      csv: serializeTransactionsCsv(res.transactions)
    };
  }

  function restoreArchivedYear(periodKey) {
    const bounds = resolvePeriodBounds(periodKey);
    const archive = db
      .prepare("SELECT * FROM yearly_archives WHERE period_key = ? AND status = 'Closed'")
      .get(bounds.periodKey);
    if (!archive) {
      throw new AppError(`No closed archive found for ${bounds.periodKey}`, 404, 'NOT_FOUND');
    }

    const archRows = db
      .prepare('SELECT * FROM archived_transactions WHERE period_key = ? ORDER BY date ASC, id ASC')
      .all(bounds.periodKey);

    const deltasPaise = computeWalletDeltasPaise(archRows);
    const walletsNow = walletModel.findAllWithBalances();
    const identity = db.prepare('SELECT device_id FROM local_device_identity WHERE id = 1').get();
    const deviceId = identity ? identity.device_id : 'local';
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE');
    try {
      const insTxn = db.prepare(`
        INSERT INTO transactions (
          uuid, date, type, category, amount, amount_paise, currency, memo, notes, fee,
          wallet, transfer_wallet, origin_device_id, last_modified_device_id, revision, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)
      `);

      for (const r of archRows) {
        const paise = r.amount_paise !== null && r.amount_paise !== undefined
          ? Number(r.amount_paise)
          : Math.round(Number(r.amount || 0) * 100);
        const safeUuid = r.uuid && !db.prepare('SELECT 1 FROM transactions WHERE uuid = ?').get(r.uuid)
          ? r.uuid
          : generateUuid();
        insTxn.run(
          safeUuid,
          r.date,
          r.type,
          r.category,
          paise / 100,
          paise,
          r.currency || 'INR',
          r.memo || '',
          r.notes || '',
          Number(r.fee || 0),
          r.wallet || 'UPI',
          r.transfer_wallet || null,
          deviceId,
          deviceId,
          now
        );
      }

      const updWallet = db.prepare('UPDATE wallets SET initial_balance = ?, initial_paise = ? WHERE id = ?');
      for (const w of walletsNow) {
        const deltaP = deltasPaise[w.name] || 0;
        const oldInitP = Math.round(Number(w.initial_balance || 0) * 100);
        const restoredInitP = oldInitP - deltaP;
        updWallet.run(restoredInitP / 100, restoredInitP, w.id);
      }

      db.prepare('DELETE FROM archived_transactions WHERE period_key = ?').run(bounds.periodKey);
      db.prepare("UPDATE yearly_archives SET status = 'Restored' WHERE period_key = ?").run(bounds.periodKey);

      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }

    return { ok: true, periodKey: bounds.periodKey, restoredCount: archRows.length };
  }

  return {
    listYears,
    backupYear,
    closeAndRolloverYear,
    getYearTransactions,
    exportYearCsv,
    restoreArchivedYear
  };
}

module.exports = { createYearlyService, resolvePeriodBounds, getPeriodKeyForDate };
