'use strict';

const STORE_KEY = 'mm_standalone_db_v1';

function defaultDb() {
  return {
    nextId: 100,
    wallets: [
      { id: 1, name: 'UPI', color: '#059669', icon: 'smartphone', initial_balance: 0, exclude_from_total: 0 },
      { id: 2, name: 'Cash', color: '#10b981', icon: 'banknote', initial_balance: 0, exclude_from_total: 0 },
      { id: 3, name: 'Bank Account', color: '#3b82f6', icon: 'landmark', initial_balance: 0, exclude_from_total: 0 },
      { id: 4, name: 'Card', color: '#ec4899', icon: 'credit-card', initial_balance: 0, exclude_from_total: 0 }
    ],
    categories: [
      { id: 1, name: 'Food', type: 'Expense', color: '#f59e0b' },
      { id: 2, name: 'Personal', type: 'Expense', color: '#ec4899' },
      { id: 3, name: 'Transportation', type: 'Expense', color: '#14b8a6' },
      { id: 4, name: 'College', type: 'Expense', color: '#6366f1' },
      { id: 5, name: 'Intership', type: 'Expense', color: '#8b5cf6' },
      { id: 6, name: 'Rent', type: 'Expense', color: '#f43f5e' },
      { id: 7, name: 'Bills', type: 'Expense', color: '#3b82f6' },
      { id: 8, name: 'Miscellaneous', type: 'Expense', color: '#64748b' },
      { id: 9, name: 'Work', type: 'Income', color: '#10b981' },
      { id: 10, name: 'Return', type: 'Income', color: '#0284c7' },
      { id: 11, name: 'Gift', type: 'Income', color: '#f97316' },
      { id: 12, name: 'Other', type: 'Income', color: '#94a3b8' }
    ],
    templates: [
      { id: 1, name: 'Chai / Tea', type: 'Expense', category: 'Food', amount: 20, wallet: 'UPI', memo: 'chai' },
      { id: 2, name: 'Metro / Taxi', type: 'Expense', category: 'Transportation', amount: 50, wallet: 'UPI', memo: 'taxi' }
    ],
    transactions: [],
    budgets: [],
    goals: [],
    debts: [],
    recurring: [],
    devices: [],
    conflicts: [],
    backups: [],
    tags: [],
    settings: {}
  };
}

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? JSON.parse(raw) : defaultDb();
  } catch (_) {
    return defaultDb();
  }
}

function save(db) {
  localStorage.setItem(STORE_KEY, JSON.stringify(db));
}

function toPaise(val) {
  return Math.round(Number(val || 0) * 100);
}

function computeWallets(db) {
  return db.wallets.map((w) => {
    let incP = 0;
    let expP = 0;
    let xOutP = 0;
    let xInP = 0;
    for (const t of db.transactions) {
      const p = toPaise(t.amount);
      if (t.wallet === w.name && t.type === 'Income') incP += p;
      if (t.wallet === w.name && t.type === 'Expense') expP += p;
      if (t.wallet === w.name && t.type === 'Transfer') xOutP += p + toPaise(t.fee || 0);
      if (t.transfer_wallet === w.name && t.type === 'Transfer') xInP += p;
    }
    const balP = toPaise(w.initial_balance) + incP - expP - xOutP + xInP;
    return {
      ...w,
      total_income: incP / 100,
      total_expense: expP / 100,
      current_balance: balP / 100
    };
  });
}

function computeSummary(db, { from, to, tag } = {}) {
  const wallets = computeWallets(db);
  const cleanTag = tag ? String(tag).replace(/^#/, '').trim().toLowerCase() : '';
  const matchTag = (t) => !cleanTag || String(t.memo || '').toLowerCase().includes(`#${cleanTag}`) || String(t.notes || '').toLowerCase().includes(`#${cleanTag}`);
  const matchRange = (t) => {
    const d = String(t.date || '');
    if (from && d < from) return false;
    if (to && d > `${to}T23:59:59.999Z`) return false;
    return matchTag(t);
  };

  let incP = 0;
  let expP = 0;
  const catMap = {};
  const monthMap = {};
  for (const t of db.transactions) {
    if (!matchRange(t)) continue;
    const p = toPaise(t.amount);
    const m = String(t.date || '').slice(0, 7) || '2026-01';
    if (!monthMap[m]) monthMap[m] = { month: m, incP: 0, expP: 0 };
    if (t.type === 'Income') { incP += p; monthMap[m].incP += p; }
    if (t.type === 'Expense') {
      expP += p;
      monthMap[m].expP += p;
      if (!catMap[t.category]) catMap[t.category] = { category: t.category, paise: 0, count: 0 };
      catMap[t.category].paise += p;
      catMap[t.category].count += 1;
    }
  }

  const now = new Date();
  const curMonth = now.toISOString().slice(0, 7);
  const prevDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const prevMonth = prevDate.toISOString().slice(0, 7);
  let curExp = 0; let prevExp = 0; let curInc = 0;
  const curCat = {}; const prevCat = {};
  for (const t of db.transactions) {
    if (!matchTag(t)) continue;
    const ym = String(t.date || '').slice(0, 7);
    const amt = Number(t.amount || 0);
    if (ym === curMonth) {
      if (t.type === 'Expense') { curExp += amt; curCat[t.category] = (curCat[t.category] || 0) + amt; }
      if (t.type === 'Income') curInc += amt;
    } else if (ym === prevMonth && t.type === 'Expense') {
      prevExp += amt;
      prevCat[t.category] = (prevCat[t.category] || 0) + amt;
    }
  }
  const dayOfMonth = Math.max(1, now.getUTCDate());
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const dailyBurnRate = Math.round((curExp / dayOfMonth) * 100) / 100;
  const projectedMonthExpense = Math.round(dailyBurnRate * daysInMonth * 100) / 100;
  const expenseDelta = Math.round((curExp - prevExp) * 100) / 100;
  const expenseDeltaPct = prevExp > 0 ? Math.round((expenseDelta / prevExp) * 1000) / 10 : null;
  const savingsRatePct = curInc > 0 ? Math.round(((curInc - curExp) / curInc) * 1000) / 10 : null;
  const topMovers = [...new Set([...Object.keys(curCat), ...Object.keys(prevCat)])]
    .map((category) => {
      const current = Math.round((curCat[category] || 0) * 100) / 100;
      const previous = Math.round((prevCat[category] || 0) * 100) / 100;
      const delta = Math.round((current - previous) * 100) / 100;
      return { category, current, previous, delta, deltaPct: previous > 0 ? Math.round((delta / previous) * 1000) / 10 : null };
    })
    .filter((m) => Math.abs(m.delta) >= 0.01)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, 4);

  const monthlyTrend = Object.values(monthMap).sort((a, b) => a.month.localeCompare(b.month)).slice(-6).map((m) => ({
    month: m.month,
    income: m.incP / 100,
    expense: m.expP / 100
  }));

  const currentNetWorth = Math.round(
    wallets.filter((w) => !w.exclude_from_total).reduce((s, w) => s + Number(w.current_balance || 0), 0) * 100
  ) / 100;
  const netWorthTrend = [];
  let running = currentNetWorth;
  for (let i = monthlyTrend.length - 1; i >= 0; i -= 1) {
    const m = monthlyTrend[i];
    netWorthTrend.unshift({ month: m.month, netWorth: Math.round(running * 100) / 100, income: m.income, expense: m.expense });
    running -= (m.income - m.expense);
  }

  const todayStr = now.toISOString().slice(0, 10);
  const untilStr = new Date(now.getTime() + 3 * 86400000).toISOString().slice(0, 10);
  const upcomingBills = (db.recurring || [])
    .filter((r) => r.active && r.next_run_date && r.next_run_date <= untilStr)
    .map((r) => {
      const daysUntil = Math.round((new Date(`${r.next_run_date}T00:00:00Z`) - new Date(`${todayStr}T00:00:00Z`)) / 86400000);
      return { ...r, days_until: daysUntil, overdue: daysUntil < 0 };
    });

  const lentPending = (db.debts || [])
    .filter((d) => d.type === 'Lent' && d.status !== 'Settled')
    .reduce((s, d) => s + Math.max(0, Number(d.amount || 0) - Number(d.paid_amount || 0)), 0);
  const borrowedPending = (db.debts || [])
    .filter((d) => d.type === 'Borrowed' && d.status !== 'Settled')
    .reduce((s, d) => s + Math.max(0, Number(d.amount || 0) - Number(d.paid_amount || 0)), 0);

  return {
    totalIncome: incP / 100,
    totalExpense: expP / 100,
    netBalance: (!from && !to && !cleanTag) ? currentNetWorth : (incP - expP) / 100,
    byCategory: Object.values(catMap).map((c) => ({ category: c.category, total: c.paise / 100, count: c.count })).sort((a, b) => b.total - a.total),
    wallets,
    monthlyTrend,
    budgets: db.budgets,
    debts: {
      lentPending: Math.round(lentPending * 100) / 100,
      borrowedPending: Math.round(borrowedPending * 100) / 100
    },
    goals: db.goals,
    insights: {
      currentMonthExpense: Math.round(curExp * 100) / 100,
      previousMonthExpense: Math.round(prevExp * 100) / 100,
      expenseDelta,
      expenseDeltaPct,
      currentMonthIncome: Math.round(curInc * 100) / 100,
      savingsRatePct,
      dailyBurnRate,
      projectedMonthExpense,
      topMovers,
      netWorthTrend
    },
    upcomingBills
  };
}

function notifyPeerRevokeAndCleanup(target) {
  if (!target || !target.host || !target.port) return;
  const targetUrl = `http://${target.host}:${target.port}`;
  if (localStorage.getItem('mm_server_url') === targetUrl) {
    localStorage.removeItem('mm_server_url');
  }
  const self = localStore.getCurrentDevice();
  fetch(`${targetUrl}/api/devices/${encodeURIComponent(self.device_id)}/revoke`, { method: 'POST' }).catch(() => {});
}

const te = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function bytesToHex(bytes) {
  return Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex) {
  const clean = String(hex || '').trim();
  if (!clean || clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < clean.length; i += 2) {
    out[i / 2] = parseInt(clean.slice(i, i + 2), 16) || 0;
  }
  return out;
}

async function sha256HexWebCrypto(text) {
  const data = te.encode(String(text || ''));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

async function hmacSha256Bytes(keyBytes, msgBytes) {
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, msgBytes);
  return new Uint8Array(sig);
}

async function deriveSharedSecretHexWebCrypto(privateKey, theirPubHex, sessionId) {
  const remoteBytes = hexToBytes(theirPubHex);
  const remoteKey = await crypto.subtle.importKey('raw', remoteBytes, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const rawSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: remoteKey }, privateKey, 256));
  const saltBytes = te.encode(String(sessionId || 'expensetracker-sync-v1'));
  const infoBytes = te.encode('sync-hmac-key');
  const prk = await hmacSha256Bytes(saltBytes, rawSecret);
  const expandInput = new Uint8Array(infoBytes.length + 1);
  expandInput.set(infoBytes, 0);
  expandInput[infoBytes.length] = 0x01;
  const okm = await hmacSha256Bytes(prk, expandInput);
  return bytesToHex(okm);
}

async function verifySyncHmacWebCrypto(sharedSecretHex, { method, path, timestamp, nonce, bodyStr, signature }) {
  if (!sharedSecretHex || !signature) return false;
  const bodyHash = await sha256HexWebCrypto(bodyStr || '');
  const message = `${String(method || 'POST').toUpperCase()}|${path}|${timestamp}|${nonce}|${bodyHash}`;
  const sigBytes = await hmacSha256Bytes(hexToBytes(sharedSecretHex), te.encode(message));
  return bytesToHex(sigBytes).toLowerCase() === String(signature).toLowerCase();
}

async function signSyncHmacWebCrypto(sharedSecretHex, { method, path, timestamp, nonce, bodyStr }) {
  const bodyHash = await sha256HexWebCrypto(bodyStr || '');
  const message = `${String(method || 'POST').toUpperCase()}|${path}|${timestamp}|${nonce}|${bodyHash}`;
  const sigBytes = await hmacSha256Bytes(hexToBytes(sharedSecretHex), te.encode(message));
  return bytesToHex(sigBytes);
}

function genLocalUuid() {
  return (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `txn-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function emitLocalDataChanged(reason = 'mutation') {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('rupeetrack:data-changed', { detail: { reason } }));
    }
  } catch {}
}

function ensureSelfIdentity(db) {
  if (!db.selfDevice) {
    const rand = Math.random().toString(16).slice(2, 10);
    db.selfDevice = {
      device_id: `android-${rand}`,
      device_name: 'Android-Phone',
      platform: 'Android',
      fingerprint: rand.toUpperCase()
    };
  }
  return db.selfDevice;
}

function buildTxnOpPayload(t, revision = 1) {
  return {
    uuid: t.uuid,
    date: t.date,
    type: t.type,
    category: t.category,
    amount: t.amount,
    amount_paise: toPaise(t.amount),
    currency: t.currency || 'INR',
    memo: t.memo || '',
    notes: t.notes || '',
    fee: t.fee || 0,
    wallet: t.wallet || 'UPI',
    transfer_wallet: t.transfer_wallet || null,
    revision
  };
}

function recordLocalTxnOpSync(db, txn, operationType, changedFields = ['date', 'type', 'category', 'amount', 'currency', 'memo', 'notes', 'fee', 'wallet', 'transfer_wallet']) {
  const self = ensureSelfIdentity(db);
  if (!txn.uuid) txn.uuid = genLocalUuid();
  const baseRevision = operationType === 'CREATE' ? 0 : (Number(txn._rev) || 1);
  const nextRevision = operationType === 'CREATE' ? 1 : baseRevision + 1;
  txn._rev = nextRevision;

  db.nextSeq = Number(db.nextSeq || 1);
  const seq = db.nextSeq++;
  if (!Array.isArray(db.syncOperations)) db.syncOperations = [];
  if (!db.syncVector || typeof db.syncVector !== 'object') db.syncVector = {};
  db.syncVector[self.device_id] = Math.max(Number(db.syncVector[self.device_id] || 0), seq);

  db.syncOperations.push({
    operation_id: genLocalUuid(),
    entity_type: 'transaction',
    entity_id: String(txn.uuid),
    operation_type: operationType,
    origin_device_id: self.device_id,
    origin_sequence: seq,
    schema_version: 1,
    base_revision: baseRevision,
    changed_fields: changedFields,
    payload: operationType === 'DELETE' ? { uuid: txn.uuid, revision: nextRevision } : buildTxnOpPayload(txn, nextRevision),
    created_at: new Date().toISOString()
  });
}

function ensureBackfilledLocalOps(db) {
  if (!Array.isArray(db.syncOperations)) db.syncOperations = [];
  if (!db.syncVector || typeof db.syncVector !== 'object') db.syncVector = {};
  const knownEntityIds = new Set(db.syncOperations.map((o) => o.entity_id));
  let dirty = false;
  for (const t of db.transactions || []) {
    if (t._synced) continue;
    if (!t.uuid) {
      t.uuid = `txn-legacy-${t.id}`;
      dirty = true;
    }
    if (!knownEntityIds.has(t.uuid)) {
      recordLocalTxnOpSync(db, t, 'CREATE');
      knownEntityIds.add(t.uuid);
      dirty = true;
    }
  }
  return dirty;
}

function getLocalSyncVector(db) {
  if (ensureBackfilledLocalOps(db)) save(db);
  const vec = { ...(db.syncVector || {}) };
  for (const op of db.syncOperations || []) {
    vec[op.origin_device_id] = Math.max(Number(vec[op.origin_device_id] || 0), Number(op.origin_sequence || 0));
  }
  return vec;
}

async function getMissingLocalOpsWithChecksums(db, remoteVector = {}, limit = 100) {
  if (ensureBackfilledLocalOps(db)) save(db);
  const ops = [];
  for (const op of db.syncOperations || []) {
    const knownSeq = Number((remoteVector && remoteVector[op.origin_device_id]) || 0);
    if (Number(op.origin_sequence || 0) > knownSeq) {
      const withSum = op.checksum ? op : { ...op, checksum: await computeOpChecksumWebCrypto(op) };
      ops.push(withSum);
      if (ops.length >= limit) break;
    }
  }
  return ops;
}

function applyIncomingSyncOps(db, ops) {
  if (!Array.isArray(db.transactions)) db.transactions = [];
  if (!Array.isArray(db.syncOperations)) db.syncOperations = [];
  if (!db.syncVector || typeof db.syncVector !== 'object') db.syncVector = {};
  const seenOps = new Set(db.seenOpIds || []);
  let applied = 0;

  for (const op of ops || []) {
    if (!op || !op.operation_id || seenOps.has(op.operation_id)) continue;
    seenOps.add(op.operation_id);
    if (op.origin_device_id && op.origin_sequence) {
      db.syncVector[op.origin_device_id] = Math.max(
        Number(db.syncVector[op.origin_device_id] || 0),
        Number(op.origin_sequence || 0)
      );
    }

    if (op.entity_type === 'transaction' && op.payload) {
      const p = op.payload;
      const idx = db.transactions.findIndex((x) => x.uuid && x.uuid === op.entity_id);
      if (op.operation_type === 'DELETE') {
        if (idx !== -1) {
          db.transactions.splice(idx, 1);
          applied += 1;
        }
      } else if (op.operation_type === 'UPDATE') {
        const amt = p.amount_paise !== undefined ? Math.round(Number(p.amount_paise)) / 100 : Number(p.amount || 0);
        if (idx !== -1) {
          db.transactions[idx] = {
            ...db.transactions[idx],
            ...p,
            amount: amt,
            uuid: op.entity_id,
            _rev: Math.max(Number(db.transactions[idx]._rev || 1), Number(p.revision || (op.base_revision || 1) + 1)),
            _synced: true
          };
          applied += 1;
        } else {
          db.transactions.unshift({
            id: ++db.nextId,
            uuid: op.entity_id,
            date: p.date || op.created_at,
            type: p.type || 'Expense',
            category: p.category || 'Miscellaneous',
            amount: amt,
            currency: p.currency || 'INR',
            memo: p.memo || '',
            notes: p.notes || '',
            fee: p.fee || 0,
            wallet: p.wallet || 'UPI',
            transfer_wallet: p.transfer_wallet || null,
            _rev: Number(p.revision || 1),
            _synced: true
          });
          applied += 1;
        }
      } else if (idx === -1) {
        const amt = p.amount_paise !== undefined ? Math.round(Number(p.amount_paise)) / 100 : Number(p.amount || 0);
        db.transactions.unshift({
          id: ++db.nextId,
          uuid: op.entity_id,
          date: p.date || op.created_at,
          type: p.type || 'Expense',
          category: p.category || 'Miscellaneous',
          amount: amt,
          currency: p.currency || 'INR',
          memo: p.memo || '',
          notes: p.notes || '',
          fee: p.fee || 0,
          wallet: p.wallet || 'UPI',
          transfer_wallet: p.transfer_wallet || null,
          _rev: Number(p.revision || 1),
          _synced: true
        });
        applied += 1;
      }
    }
  }

  db.seenOpIds = Array.from(seenOps).slice(-2000);
  return { applied };
}

async function computeOpChecksumWebCrypto(op) {
  const canonical = JSON.stringify({
    operation_id: op.operation_id,
    entity_type: op.entity_type,
    entity_id: op.entity_id,
    operation_type: op.operation_type,
    origin_device_id: op.origin_device_id,
    origin_sequence: op.origin_sequence,
    schema_version: op.schema_version || 1,
    base_revision: op.base_revision || 0,
    changed_fields: op.changed_fields || [],
    payload: op.payload || {},
    created_at: op.created_at
  });
  return sha256HexWebCrypto(canonical);
}

async function formatVerificationCodeWebCrypto(sessionId) {
  const hex = (await sha256HexWebCrypto(sessionId)).slice(0, 8);
  const num = parseInt(hex, 16) % 1000000;
  const padded = String(num).padStart(6, '0');
  return `${padded.slice(0, 3)} ${padded.slice(3)}`;
}

export const localStore = {
  getSummary: (params = {}) => computeSummary(load(), params),
  getTransactions: (params = {}) => {
    const db = load();
    let list = [...db.transactions].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    if (params.type) list = list.filter((t) => t.type === params.type);
    if (params.wallet) list = list.filter((t) => t.wallet === params.wallet || t.transfer_wallet === params.wallet);
    if (params.category) list = list.filter((t) => t.category === params.category);
    if (params.tag) {
      const cleanTag = String(params.tag).replace(/^#/, '').trim().toLowerCase();
      if (cleanTag) {
        list = list.filter((t) => String(t.memo || '').toLowerCase().includes(`#${cleanTag}`) || String(t.notes || '').toLowerCase().includes(`#${cleanTag}`));
      }
    }
    if (params.search) {
      const q = params.search.toLowerCase();
      list = list.filter((t) => (t.memo || '').toLowerCase().includes(q) || (t.category || '').toLowerCase().includes(q));
    }
    if (params.from) {
      const f = String(params.from).slice(0, 10);
      list = list.filter((t) => String(t.date || '').slice(0, 10) >= f);
    }
    if (params.to) {
      const to = String(params.to).slice(0, 10);
      list = list.filter((t) => String(t.date || '').slice(0, 10) <= to);
    }
    const total = list.length;
    const offset = Math.max(0, Number(params.offset) || 0);
    const limit = Number(params.limit) > 0 ? Number(params.limit) : null;
    if (limit !== null) {
      list = list.slice(offset, offset + limit);
    } else if (offset > 0) {
      list = list.slice(offset);
    }
    return { transactions: list, total, limit, offset };
  },
  createTransaction: (payload) => {
    const db = load();
    const uuid = payload.uuid || genLocalUuid();
    const row = { id: ++db.nextId, uuid, currency: 'INR', ...payload, amount: toPaise(payload.amount) / 100 };
    recordLocalTxnOpSync(db, row, 'CREATE');
    db.transactions.unshift(row);
    save(db);
    emitLocalDataChanged('createTransaction');
    return row;
  },
  createSplitExpense: (payload) => {
    const db = load();
    const total = Number(payload.total_amount ?? payload.amount);
    const split = payload.split || {};
    const person = String(split.person || payload.person || '').trim();
    const myShare = Number(split.my_share ?? payload.my_share) || Math.round((total / (Number(split.ways) || 2)) * 100) / 100;
    const lent = Math.round((total - myShare) * 100) / 100;
    const baseMemo = String(payload.memo || '').trim();
    const transaction = {
      id: ++db.nextId,
      uuid: genLocalUuid(),
      currency: payload.currency || 'INR',
      ...payload,
      type: 'Expense',
      amount: myShare,
      memo: baseMemo ? `${baseMemo} (Split w/ ${person})` : `Split bill with ${person}`
    };
    const debt = {
      id: ++db.nextId,
      person,
      type: 'Lent',
      amount: lent,
      paid_amount: 0,
      status: 'Pending',
      due_date: split.due_date || null,
      note: split.note || `Split from ${payload.category || 'Expense'}`
    };
    recordLocalTxnOpSync(db, transaction, 'CREATE');
    db.transactions.unshift(transaction);
    db.debts.push(debt);
    save(db);
    emitLocalDataChanged('createSplitExpense');
    return { transaction, debt, total_amount: total, my_share: myShare, lent_amount: lent };
  },
  bulkTransactions: ({ action, ids = [], category, tag } = {}) => {
    const db = load();
    const idSet = new Set(ids.map(Number));
    let affected = 0;
    if (action === 'delete') {
      const kept = [];
      for (const t of db.transactions) {
        if (idSet.has(t.id)) {
          recordLocalTxnOpSync(db, t, 'DELETE', []);
          affected += 1;
        } else {
          kept.push(t);
        }
      }
      db.transactions = kept;
    } else if (action === 'category' && category) {
      db.transactions.forEach((t) => {
        if (idSet.has(t.id) && t.type !== 'Transfer') {
          t.category = category;
          recordLocalTxnOpSync(db, t, 'UPDATE', ['category']);
          affected += 1;
        }
      });
    } else if (action === 'tag' && tag) {
      const token = `#${String(tag).replace(/^#/, '').trim()}`;
      db.transactions.forEach((t) => {
        if (idSet.has(t.id)) {
          if (!String(t.memo || '').toLowerCase().includes(token.toLowerCase())) {
            t.memo = `${t.memo ? `${t.memo} ` : ''}${token}`.trim();
          }
          recordLocalTxnOpSync(db, t, 'UPDATE', ['memo']);
          affected += 1;
        }
      });
    }
    save(db);
    if (affected > 0) emitLocalDataChanged('bulkTransactions');
    return { ok: true, action, affected };
  },
  updateTransaction: (id, payload) => {
    const db = load();
    const idx = db.transactions.findIndex((t) => t.id === Number(id));
    if (idx === -1) return null;
    const updated = { ...db.transactions[idx], ...payload, amount: toPaise(payload.amount) / 100 };
    recordLocalTxnOpSync(db, updated, 'UPDATE');
    db.transactions[idx] = updated;
    save(db);
    emitLocalDataChanged('updateTransaction');
    return db.transactions[idx];
  },
  deleteTransaction: (id) => {
    const db = load();
    const target = db.transactions.find((t) => t.id === Number(id));
    if (target) {
      recordLocalTxnOpSync(db, target, 'DELETE', []);
    }
    db.transactions = db.transactions.filter((t) => t.id !== Number(id));
    save(db);
    if (target) emitLocalDataChanged('deleteTransaction');
    return { ok: true };
  },
  getWallets: () => computeWallets(load()),
  createWallet: (payload) => {
    const db = load();
    const w = { id: ++db.nextId, initial_balance: 0, exclude_from_total: 0, archived: 0, icon: 'wallet', ...payload };
    db.wallets.push(w);
    save(db);
    return w;
  },
  updateWallet: (id, payload) => {
    const db = load();
    const idx = db.wallets.findIndex((w) => w.id === Number(id));
    if (idx === -1) throw new Error('Wallet not found');
    const oldName = db.wallets[idx].name;
    db.wallets[idx] = { ...db.wallets[idx], ...payload, id: Number(id) };
    if (payload.name && payload.name !== oldName) {
      db.transactions.forEach((t) => {
        if (t.wallet === oldName) t.wallet = payload.name;
        if (t.transfer_wallet === oldName) t.transfer_wallet = payload.name;
      });
    }
    save(db);
    return computeWallets(db).find((w) => w.id === Number(id));
  },
  adjustWalletBalance: (id, targetBalance) => {
    const db = load();
    const w = computeWallets(db).find((item) => item.id === Number(id));
    if (!w) throw new Error('Wallet not found');
    const diff = Math.round((Number(targetBalance) - Number(w.current_balance || 0)) * 100) / 100;
    let adjustment = null;
    if (Math.abs(diff) >= 0.01) {
      adjustment = {
        id: ++db.nextId,
        date: new Date().toISOString(),
        type: diff > 0 ? 'Income' : 'Expense',
        category: 'Miscellaneous',
        amount: Math.abs(diff),
        currency: 'INR',
        memo: 'Balance Adjustment',
        wallet: w.name
      };
      db.transactions.unshift(adjustment);
      save(db);
    }
    return { wallet: computeWallets(load()).find((item) => item.id === Number(id)), adjustment };
  },
  getCategories: () => load().categories,
  createCategory: (payload) => {
    const db = load();
    const c = {
      id: ++db.nextId,
      color: '#059669',
      parent_id: payload.parent_id ? Number(payload.parent_id) : null,
      ...payload
    };
    db.categories.push(c);
    save(db);
    return c;
  },
  updateCategory: (id, payload) => {
    const db = load();
    let updated = null;
    db.categories = db.categories.map((c) => {
      if (c.id !== Number(id)) return c;
      const oldName = c.name;
      updated = {
        ...c,
        ...(payload.name !== undefined ? { name: String(payload.name).trim() } : {}),
        ...(payload.color !== undefined ? { color: payload.color } : {}),
        ...(payload.parent_id !== undefined ? { parent_id: payload.parent_id ? Number(payload.parent_id) : null } : {})
      };
      if (updated.name !== oldName) {
        db.transactions = db.transactions.map((t) => (t.category === oldName ? { ...t, category: updated.name } : t));
        db.budgets = db.budgets.map((b) => (b.category === oldName ? { ...b, category: updated.name } : b));
      }
      return updated;
    });
    save(db);
    return updated;
  },
  deleteCategory: (id) => {
    const db = load();
    const numId = Number(id);
    db.categories = db.categories.filter((c) => c.id !== numId && c.parent_id !== numId);
    save(db);
    return { ok: true };
  },
  getBudgets: () => {
    const db = load();
    const monthPrefix = new Date().toISOString().slice(0, 7);
    return db.budgets.map((b) => {
      const spentP = db.transactions
        .filter((t) => t.type === 'Expense' && String(t.date).startsWith(monthPrefix) && (b.category === 'Overall' || t.category === b.category))
        .reduce((s, t) => s + toPaise(t.amount), 0);
      const spent = spentP / 100;
      const pct = b.monthly_limit > 0 ? Math.round((spent / b.monthly_limit) * 100) : 0;
      return { ...b, spent, remaining: Math.max(0, b.monthly_limit - spent), percentage: pct };
    });
  },
  saveBudget: (payload) => {
    const db = load();
    const existing = db.budgets.find((b) => b.category === payload.category);
    if (existing) existing.monthly_limit = Number(payload.monthly_limit);
    else db.budgets.push({ id: ++db.nextId, ...payload });
    save(db);
    return payload;
  },
  deleteBudget: (id) => {
    const db = load();
    db.budgets = db.budgets.filter((b) => b.id !== Number(id));
    save(db);
    return { ok: true };
  },
  getGoals: () => load().goals.map((g) => ({
    ...g,
    percentage: g.target_amount > 0 ? Math.min(100, Math.round((g.saved_amount / g.target_amount) * 100)) : 0
  })),
  createGoal: (payload) => {
    const db = load();
    const g = { id: ++db.nextId, saved_amount: 0, ...payload };
    db.goals.push(g);
    save(db);
    return g;
  },
  addGoalFunds: (id, amount) => {
    const db = load();
    const g = db.goals.find((x) => x.id === Number(id));
    if (g) g.saved_amount = (toPaise(g.saved_amount) + toPaise(amount)) / 100;
    save(db);
    return g;
  },
  deleteGoal: (id) => {
    const db = load();
    db.goals = db.goals.filter((g) => g.id !== Number(id));
    save(db);
    return { ok: true };
  },
  getDebts: () => load().debts,
  createDebt: (payload) => {
    const db = load();
    const d = { id: ++db.nextId, paid_amount: 0, status: 'Pending', ...payload };
    db.debts.push(d);
    save(db);
    return d;
  },
  payDebt: (id, amount) => {
    const db = load();
    const d = db.debts.find((x) => x.id === Number(id));
    if (d) {
      d.paid_amount = Math.min(d.amount, (toPaise(d.paid_amount) + toPaise(amount)) / 100);
      d.status = d.paid_amount >= d.amount ? 'Settled' : 'Partially Paid';
    }
    save(db);
    return d;
  },
  deleteDebt: (id) => {
    const db = load();
    db.debts = db.debts.filter((d) => d.id !== Number(id));
    save(db);
    return { ok: true };
  },
  getRecurring: () => load().recurring,
  processDueRecurring: () => {
    const db = load();
    const todayStr = new Date().toISOString().slice(0, 10);
    const posted = [];
    const advanceDate = (dStr, freq) => {
      const d = new Date(`${dStr}T00:00:00Z`);
      if (freq === 'daily') d.setUTCDate(d.getUTCDate() + 1);
      else if (freq === 'weekly') d.setUTCDate(d.getUTCDate() + 7);
      else if (freq === 'yearly') d.setUTCFullYear(d.getUTCFullYear() + 1);
      else d.setUTCMonth(d.getUTCMonth() + 1);
      return d.toISOString().slice(0, 10);
    };
    for (const r of db.recurring || []) {
      let guard = 0;
      while (r.active && r.auto_post && r.next_run_date && r.next_run_date <= todayStr && guard < 12) {
        const txn = {
          id: ++db.nextId,
          date: `${r.next_run_date}T09:00:00.000Z`,
          type: r.type,
          category: r.category,
          amount: r.amount,
          wallet: r.wallet,
          memo: `[Recurring] ${r.name}`
        };
        db.transactions.unshift(txn);
        posted.push(txn);
        r.last_run_date = txn.date;
        r.next_run_date = advanceDate(r.next_run_date, r.frequency);
        guard += 1;
      }
    }
    if (posted.length > 0) save(db);
    return { postedCount: posted.length, transactions: posted };
  },
  createRecurring: (payload) => {
    const db = load();
    const r = { id: ++db.nextId, active: 1, auto_post: payload.auto_post ? 1 : 0, ...payload };
    db.recurring.push(r);
    save(db);
    return r;
  },
  executeRecurring: (id) => {
    const db = load();
    const r = db.recurring.find((x) => x.id === Number(id));
    if (!r) return null;
    const txn = { id: ++db.nextId, date: new Date().toISOString(), type: r.type, category: r.category, amount: r.amount, wallet: r.wallet, memo: `[Recurring] ${r.name}` };
    db.transactions.unshift(txn);
    save(db);
    return txn;
  },
  toggleRecurring: (id, active, autoPost) => {
    const db = load();
    const r = db.recurring.find((x) => x.id === Number(id));
    if (r) {
      if (active !== undefined) r.active = active ? 1 : 0;
      if (autoPost !== undefined) r.auto_post = autoPost ? 1 : 0;
    }
    save(db);
    return r;
  },
  deleteRecurring: (id) => {
    const db = load();
    db.recurring = db.recurring.filter((r) => r.id !== Number(id));
    save(db);
    return { ok: true };
  },
  getTemplates: () => load().templates,
  createTemplate: (payload) => {
    const db = load();
    const t = { id: ++db.nextId, ...payload };
    db.templates.push(t);
    save(db);
    return t;
  },
  updateTemplate: (id, payload) => {
    const db = load();
    const idx = db.templates.findIndex((t) => t.id === Number(id));
    if (idx === -1) throw new Error('Preset not found');
    db.templates[idx] = { ...db.templates[idx], ...payload, id: Number(id) };
    save(db);
    return db.templates[idx];
  },
  deleteTemplate: (id) => {
    const db = load();
    db.templates = db.templates.filter((t) => t.id !== Number(id));
    save(db);
    return { ok: true };
  },
  listSyncSessions: () => load().syncSessions || [],
  listTags: () => load().tags || [],
  createTag: (name, color = '#059669') => {
    const db = load();
    if (!db.tags) db.tags = [];
    const t = { id: ++db.nextId, name, color, created_at: new Date().toISOString() };
    db.tags.push(t);
    save(db);
    return t;
  },
  deleteTag: (id) => {
    const db = load();
    db.tags = (db.tags || []).filter((t) => t.id !== Number(id));
    save(db);
    return { ok: true };
  },
  getSettings: () => load().settings || {},
  updateSettings: (settings) => {
    const db = load();
    db.settings = { ...(db.settings || {}), ...settings };
    save(db);
    return db.settings;
  },
  discoverNearby: async (onProgress) => {
    const self = localStore.getCurrentDevice();
    const selfIps = new Set(Array.isArray(self.lan_ips) ? self.lan_ips : []);
    const isSelfPeer = (peer) => {
      if (!peer || !peer.device_id) return true;
      if (peer.device_id === self.device_id) return true;
      if (self.fingerprint && peer.fingerprint && peer.fingerprint === self.fingerprint) return true;
      if (peer.host && (selfIps.has(peer.host) || peer.host === '127.0.0.1' || peer.host === '0.0.0.0')) return true;
      if (Array.isArray(peer.lan_ips) && peer.lan_ips.some((ip) => selfIps.has(ip))) return true;
      return false;
    };

    let savedHost = '';
    let savedPort = 18473;
    const saved = localStorage.getItem('mm_server_url');
    if (saved) {
      try {
        const u = new URL(saved);
        if (selfIps.has(u.hostname) || u.hostname === '127.0.0.1') {
          localStorage.removeItem('mm_server_url');
        } else {
          savedHost = u.hostname;
          savedPort = Number(u.port) || 18473;
        }
      } catch {}
    }

    const seenPairedIds = new Set();
    const handleDiscoveredPeer = (peer, foundList, seenIds) => {
      if (isSelfPeer(peer)) return;
      const storedDb = load();
      const pairedMatch = (storedDb.devices || []).find((d) => d.device_id === peer.device_id && d.status === 'Paired');
      if (pairedMatch) {
        if (peer.host && Number(peer.port) > 0) {
          storedDb.devices = storedDb.devices.map((d) => (
            d.device_id === peer.device_id
              ? { ...d, host: peer.host, port: Number(peer.port), last_seen_at: new Date().toISOString() }
              : d
          ));
          save(storedDb);
        }
        if (!seenPairedIds.has(peer.device_id)) {
          seenPairedIds.add(peer.device_id);
          localStore.syncPeer(peer.device_id)
            .then((res) => {
              if (res && (res.pulled > 0 || res.pushed > 0) && typeof window.__onBackgroundSyncComplete === 'function') {
                window.__onBackgroundSyncComplete({ ...res, peer_name: pairedMatch.device_name });
              }
            })
            .catch(() => {});
        }
        return;
      }
      if (!seenIds.has(peer.device_id)) {
        seenIds.add(peer.device_id);
        foundList.push({ ...peer, paired: false });
        if (onProgress) onProgress([...foundList]);
      }
    };

    // Prefer instant native Android Java UDP + exact-subnet LAN discovery when available
    if (typeof window !== 'undefined' && window.RupeeTrackDiscovery && typeof window.RupeeTrackDiscovery.discoverNearby === 'function') {
      try {
        if (typeof window.RupeeTrackDiscovery.setLocalDevice === 'function') {
          window.RupeeTrackDiscovery.setLocalDevice(self.device_id, self.device_name, self.fingerprint || 'ANDROID');
        }
      } catch {}
      return new Promise((resolve) => {
        const found = [];
        const seenIds = new Set();
        let settled = false;
        const finish = (list) => {
          if (settled) return;
          settled = true;
          clearTimeout(guardTimer);
          window.__onNearbyPeerFound = null;
          window.__onNearbyScanDone = null;
          resolve(list);
        };
        const guardTimer = setTimeout(() => finish([...found]), 8500);
        window.__onNearbyPeerFound = (peer) => handleDiscoveredPeer(peer, found, seenIds);
        window.__onNearbyScanDone = (allPeers) => {
          if (Array.isArray(allPeers)) {
            allPeers.forEach((peer) => handleDiscoveredPeer(peer, found, seenIds));
          }
          finish([...found]);
        };
        try {
          window.RupeeTrackDiscovery.discoverNearby(savedHost, savedPort);
        } catch {
          finish([...found]);
        }
      });
    }

    // Fallback JS HTTP probe
    const found = [];
    const seenIds = new Set();
    const probeHost = async (host, port = 18473) => {
      if (!host || selfIps.has(host) || host === '127.0.0.1') return;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1200);
      try {
        const res = await fetch(`http://${host}:${port}/api/devices/self`, { signal: ctrl.signal });
        if (!res.ok) return;
        const dev = await res.json();
        handleDiscoveredPeer({ ...dev, host, port, can_accept_http: true }, found, seenIds);
      } catch {} finally {
        clearTimeout(timer);
      }
    };

    if (savedHost) {
      await probeHost(savedHost, savedPort);
    }

    const prefixes = new Set(['192.168.1', '192.168.0', '192.168.29', '192.168.43']);
    selfIps.forEach((ip) => {
      const p = ip.split('.');
      if (p.length === 4) prefixes.add(`${p[0]}.${p[1]}.${p[2]}`);
    });
    for (const prefix of prefixes) {
      for (let start = 1; start <= 254; start += 8) {
        const batch = [];
        for (let i = start; i < Math.min(255, start + 8); i += 1) {
          batch.push(probeHost(`${prefix}.${i}`, 18473));
        }
        await Promise.all(batch);
        if (found.length > 0) break;
      }
      if (found.length > 0) break;
    }
    return found;
  },
  _outgoingPairs: {},
  _incomingPairs: {},
  initiatePairing: async (peer) => {
    const host = String(peer?.host || '').trim();
    const port = Number(peer?.port) || 18473;
    if (!host) throw new Error('Target device IP is required');
    const self = localStore.getCurrentDevice();

    // Deferred-key protocol: send ONLY identity metadata (NO ECDH key until BOTH Allow!)
    const res = await fetch(`http://${host}:${port}/api/pairing/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: self.device_id,
        device_name: self.device_name,
        platform: self.platform,
        fingerprint: self.fingerprint,
        host: (self.lan_ips && self.lan_ips[0]) || null,
        port: self.port || 18473
      })
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.session_id) {
      throw new Error(json.error || `Could not reach ${peer?.device_name || host} on port ${port}`);
    }
    localStore._outgoingPairs[json.session_id] = {
      host,
      port,
      targetName: peer?.device_name || host,
      initiatorApproved: false,
      keyPair: null,
      inFlightExchange: null
    };
    return {
      mode: 'http',
      status: 'Pending',
      session_id: json.session_id,
      verification_code: json.verification_code,
      expires_at: json.expires_at,
      initiator_approved: false,
      responder_approved: false,
      target_name: peer?.device_name || host,
      target_platform: peer?.platform || 'Device',
      host,
      port
    };
  },
  _executeLocalInitiatorKeyExchange: async (sessionId, tracked) => {
    if (tracked.inFlightExchange) return tracked.inFlightExchange;
    tracked.inFlightExchange = (async () => {
      if (typeof crypto === 'undefined' || !crypto.subtle) {
        throw new Error('Secure ECDH key generation unavailable on this device');
      }
      const keyPair = tracked.keyPair || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
      tracked.keyPair = keyPair;
      const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
      const ephPubHex = bytesToHex(rawPub);
      const self = localStore.getCurrentDevice();
      const baseUrl = `http://${tracked.host}:${tracked.port}`;

      const res = await fetch(`${baseUrl}/api/pairing/request/${encodeURIComponent(sessionId)}/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          device_id: self.device_id,
          device_name: self.device_name,
          platform: self.platform,
          public_key: `apk-${self.device_id}`,
          fingerprint: self.fingerprint,
          ephemeral_public_key: ephPubHex,
          host: (self.lan_ips && self.lan_ips[0]) || null,
          port: self.port || 18473
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ephemeral_public_key || !json.device) {
        throw new Error(json.error || 'Key exchange failed');
      }

      const sharedSecretHex = await deriveSharedSecretHexWebCrypto(keyPair.privateKey, json.ephemeral_public_key, sessionId);
      delete localStore._outgoingPairs[sessionId];
      localStorage.setItem('mm_server_url', baseUrl);
      const db = load();
      const peerId = json.device.device_id || `peer-${tracked.host}`;
      const existing = (db.devices || []).find((d) => d.device_id === peerId);
      const pairedPeer = {
        device_id: peerId,
        device_name: json.device.device_name || tracked.targetName || `Device (${tracked.host})`,
        platform: json.device.platform || 'Desktop',
        fingerprint: json.device.fingerprint || 'LAN',
        shared_secret: sharedSecretHex,
        host: tracked.host,
        port: tracked.port,
        status: 'Paired',
        last_sync_at: null
      };
      db.devices = existing
        ? db.devices.map((d) => (d.device_id === peerId ? { ...d, ...pairedPeer } : d))
        : [...(db.devices || []), pairedPeer];
      save(db);
      return { status: 'Completed', session_id: sessionId, device: pairedPeer };
    })();
    return tracked.inFlightExchange;
  },
  decideOutgoingPairing: async (sessionId, approved) => {
    const tracked = localStore._outgoingPairs[sessionId];
    if (!tracked) return { status: 'Expired', session_id: sessionId };
    const baseUrl = `http://${tracked.host}:${tracked.port}`;
    const res = await fetch(`${baseUrl}/api/pairing/request/${encodeURIComponent(sessionId)}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'initiator', approved: Boolean(approved) })
    });
    const json = await res.json().catch(() => ({}));
    if (!approved || json.status === 'Rejected' || json.status === 'Expired') {
      delete localStore._outgoingPairs[sessionId];
      return { status: json.status || 'Rejected', session_id: sessionId };
    }
    tracked.initiatorApproved = true;
    if (json.status === 'Approved') {
      return localStore._executeLocalInitiatorKeyExchange(sessionId, tracked);
    }
    return {
      status: 'Pending',
      session_id: sessionId,
      initiator_approved: true,
      responder_approved: Boolean(json.local_approved)
    };
  },
  pollOutgoingPairing: async (sessionId) => {
    const tracked = localStore._outgoingPairs[sessionId];
    if (!tracked) return { status: 'Expired', session_id: sessionId };
    const baseUrl = `http://${tracked.host}:${tracked.port}`;
    const res = await fetch(`${baseUrl}/api/pairing/request/${encodeURIComponent(sessionId)}/status`);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || 'Failed to check pairing status');

    if (json.status === 'Rejected' || json.status === 'Expired') {
      delete localStore._outgoingPairs[sessionId];
      return { status: json.status, session_id: sessionId };
    }
    if (json.status === 'Approved' && tracked.initiatorApproved) {
      return localStore._executeLocalInitiatorKeyExchange(sessionId, tracked);
    }
    return {
      status: 'Pending',
      session_id: sessionId,
      initiator_approved: Boolean(tracked.initiatorApproved),
      responder_approved: Boolean(json.local_approved)
    };
  },
  listPendingIncomingRequests: () => {
    const now = Date.now();
    const out = [];
    for (const [sid, s] of Object.entries(localStore._incomingPairs)) {
      if (s.expiresAtMs < now || s.status !== 'Pending') {
        if (s.expiresAtMs < now) delete localStore._incomingPairs[sid];
        continue;
      }
      if (!s.local_approved) {
        out.push({
          session_id: s.session_id,
          verification_code: s.verification_code,
          ...s.remote,
          expires_at: new Date(s.expiresAtMs).toISOString()
        });
      }
    }
    return out;
  },
  pollIncomingPairingStatus: (req) => {
    const sess = req && localStore._incomingPairs[req.session_id];
    if (!sess) return { status: 'Expired', session_id: req?.session_id };
    return {
      status: sess.status,
      session_id: sess.session_id,
      local_approved: sess.local_approved,
      remote_approved: sess.remote_approved,
      responder_approved: sess.local_approved === 1,
      initiator_approved: sess.remote_approved === 1,
      device: sess.paired_device || null
    };
  },
  acceptIncomingPairing: async (req) => {
    const sess = req && localStore._incomingPairs[req.session_id];
    if (!sess || sess.status !== 'Pending') throw new Error('Pairing request expired or cancelled');
    if (typeof crypto === 'undefined' || !crypto.subtle) {
      throw new Error('Secure ECDH key generation unavailable');
    }
    const keyPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
    sess.keyPair = keyPair;
    sess.myPubHex = bytesToHex(rawPub);
    sess.local_approved = 1;
    const bothApproved = sess.local_approved === 1 && sess.remote_approved === 1;
    return {
      session_id: sess.session_id,
      status: bothApproved ? 'Approved' : 'Pending',
      both_approved: bothApproved,
      local_approved: 1,
      remote_approved: sess.remote_approved
    };
  },
  declineIncomingPairing: (req) => {
    const sess = req && localStore._incomingPairs[req.session_id];
    if (sess) {
      sess.status = 'Rejected';
      sess.local_approved = 0;
      sess.remote_approved = 0;
      sess.keyPair = null;
      sess.myPubHex = '';
    }
    return { status: 'Rejected' };
  },
  getCurrentDevice: () => {
    const db = load();
    if (!db.selfDevice) {
      const rand = Math.random().toString(16).slice(2, 10);
      db.selfDevice = {
        device_id: `android-${rand}`,
        device_name: 'Android-Phone',
        platform: 'Android',
        fingerprint: rand.toUpperCase()
      };
      save(db);
    }
    let lanIps = [];
    let httpPort = 18473;
    try {
      if (typeof window !== 'undefined' && window.RupeeTrackDiscovery) {
        if (typeof window.RupeeTrackDiscovery.setLocalDevice === 'function') {
          window.RupeeTrackDiscovery.setLocalDevice(db.selfDevice.device_id, db.selfDevice.device_name, db.selfDevice.fingerprint || 'ANDROID');
        }
        if (typeof window.RupeeTrackDiscovery.getLocalIps === 'function') {
          lanIps = JSON.parse(window.RupeeTrackDiscovery.getLocalIps() || '[]');
        }
        if (typeof window.RupeeTrackDiscovery.getHttpPort === 'function') {
          httpPort = Number(window.RupeeTrackDiscovery.getHttpPort()) || 18473;
        }
      }
    } catch {}
    return { ...db.selfDevice, lan_ips: lanIps, port: httpPort, can_accept_http: true };
  },
  renameCurrentDevice: (device_name) => {
    const db = load();
    const self = localStore.getCurrentDevice();
    db.selfDevice = { ...self, device_name: String(device_name || 'Android-Phone').trim() };
    save(db);
    try {
      if (typeof window !== 'undefined' && window.RupeeTrackDiscovery && typeof window.RupeeTrackDiscovery.setLocalDevice === 'function') {
        window.RupeeTrackDiscovery.setLocalDevice(db.selfDevice.device_id, db.selfDevice.device_name, db.selfDevice.fingerprint || 'ANDROID');
      }
    } catch {}
    return db.selfDevice;
  },
  listDevices: () => load().devices || [],
  renameDevice: (id, device_name) => {
    const db = load();
    db.devices = (db.devices || []).map((d) => (d.device_id === id ? { ...d, device_name } : d));
    save(db);
    return { ok: true };
  },
  deleteDevice: async (id) => {
    const db = load();
    const target = (db.devices || []).find((d) => d.device_id === id);
    db.devices = (db.devices || []).filter((d) => d.device_id !== id);
    save(db);
    notifyPeerRevokeAndCleanup(target);
    return { ok: true };
  },
  pauseDevice: (id) => {
    const db = load();
    db.devices = (db.devices || []).map((d) => (d.device_id === id ? { ...d, status: 'Paused' } : d));
    save(db);
    return { ok: true };
  },
  resumeDevice: (id) => {
    const db = load();
    db.devices = (db.devices || []).map((d) => (d.device_id === id ? { ...d, status: 'Paired' } : d));
    save(db);
    return { ok: true };
  },
  revokeDevice: async (id) => {
    const db = load();
    const target = (db.devices || []).find((d) => d.device_id === id);
    db.devices = (db.devices || []).map((d) => (d.device_id === id ? { ...d, status: 'Revoked' } : d));
    save(db);
    notifyPeerRevokeAndCleanup(target);
    return { ok: true };
  },
  handleNativeHttpRequest: async ({ method, path, headers = {}, body = '' }) => {
    const cleanPath = String(path || '/').split('?')[0];
    const queryStr = String(path || '').includes('?') ? String(path).split('?')[1] : '';
    let jsonBody = {};
    if (body && typeof body === 'string' && body.trim().startsWith('{')) {
      try { jsonBody = JSON.parse(body); } catch {}
    }

    if (method === 'GET' && cleanPath === '/api/devices/self') {
      return { status: 200, body: localStore.getCurrentDevice() };
    }
    if (method === 'GET' && cleanPath === '/api/health') {
      return { status: 200, body: { ok: true, platform: 'Android', port: localStore.getCurrentDevice().port || 18473 } };
    }

    // 1. Incoming Pairing Alert (NO key sent yet)
    if (method === 'POST' && cleanPath === '/api/pairing/request') {
      const self = localStore.getCurrentDevice();
      if (!jsonBody.device_id) return { status: 400, body: { ok: false, error: 'device_id is required' } };
      if (jsonBody.device_id === self.device_id) return { status: 400, body: { ok: false, error: 'Cannot pair with self' } };

      const sessionId = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `pair-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      const verificationCode = await formatVerificationCodeWebCrypto(sessionId);
      const remoteHost = jsonBody.host || headers._remote_ip || '';
      const remotePort = Number(jsonBody.port) || 18473;
      const remoteInfo = {
        device_id: jsonBody.device_id,
        device_name: jsonBody.device_name || 'Nearby Device',
        platform: jsonBody.platform || 'Desktop',
        fingerprint: jsonBody.fingerprint || 'LAN',
        host: remoteHost,
        port: remotePort
      };
      localStore._incomingPairs[sessionId] = {
        session_id: sessionId,
        verification_code: verificationCode,
        remote: remoteInfo,
        local_approved: 0,
        remote_approved: 0,
        status: 'Pending',
        keyPair: null,
        myPubHex: '',
        paired_device: null,
        expiresAtMs: Date.now() + 2 * 60 * 1000
      };
      if (typeof window.__onIncomingPairRequest === 'function') {
        setTimeout(() => window.__onIncomingPairRequest({ session_id: sessionId, verification_code: verificationCode, ...remoteInfo }), 10);
      }
      return { status: 201, body: { session_id: sessionId, verification_code: verificationCode, status: 'Pending', remote: remoteInfo } };
    }

    const statusMatch = cleanPath.match(/^\/api\/pairing\/request\/([^/]+)\/status$/);
    if (method === 'GET' && statusMatch) {
      const sid = decodeURIComponent(statusMatch[1]);
      const sess = localStore._incomingPairs[sid];
      if (!sess) return { status: 404, body: { ok: false, error: 'Pairing session not found' } };
      if (sess.status === 'Pending' && sess.expiresAtMs < Date.now()) {
        sess.status = 'Expired';
        return { status: 200, body: { session_id: sid, status: 'Expired' } };
      }
      if (sess.status === 'Pending' && sess.local_approved === 1 && sess.remote_approved === 1) {
        return {
          status: 200,
          body: { session_id: sid, status: 'Approved', both_approved: true, local_approved: 1, remote_approved: 1, verification_code: sess.verification_code }
        };
      }
      return {
        status: 200,
        body: { session_id: sid, status: sess.status, local_approved: sess.local_approved, remote_approved: sess.remote_approved, verification_code: sess.verification_code }
      };
    }

    const decMatch = cleanPath.match(/^\/api\/pairing\/request\/([^/]+)\/decision$/);
    if (method === 'POST' && decMatch) {
      const sid = decodeURIComponent(decMatch[1]);
      const sess = localStore._incomingPairs[sid];
      if (!sess) return { status: 404, body: { ok: false, error: 'Pairing session not found' } };
      if (!jsonBody.approved) {
        sess.status = 'Rejected';
        sess.local_approved = 0;
        sess.remote_approved = 0;
        sess.keyPair = null;
        sess.myPubHex = '';
        if (typeof window.__onOutgoingPairEvent === 'function') {
          window.__onOutgoingPairEvent('pairing_rejected', { session_id: sid, status: 'Rejected' });
        }
        return { status: 200, body: { session_id: sid, status: 'Rejected' } };
      }
      if (jsonBody.role === 'initiator') sess.remote_approved = 1;
      else sess.local_approved = 1;
      const bothApproved = sess.local_approved === 1 && sess.remote_approved === 1;
      return {
        status: 200,
        body: {
          session_id: sid,
          status: bothApproved ? 'Approved' : 'Pending',
          both_approved: bothApproved,
          local_approved: sess.local_approved,
          remote_approved: sess.remote_approved
        }
      };
    }

    const exchMatch = cleanPath.match(/^\/api\/pairing\/request\/([^/]+)\/exchange$/);
    if (method === 'POST' && exchMatch) {
      const sid = decodeURIComponent(exchMatch[1]);
      const sess = localStore._incomingPairs[sid];
      if (!sess) return { status: 404, body: { ok: false, error: 'Pairing session not found' } };
      if (sess.status !== 'Pending') return { status: 409, body: { ok: false, error: `Pairing session is ${sess.status}` } };
      if (sess.local_approved !== 1 || sess.remote_approved !== 1) {
        return { status: 403, body: { ok: false, error: 'Both devices must click Allow before keys are shared' } };
      }
      if (!jsonBody.ephemeral_public_key) return { status: 400, body: { ok: false, error: 'ephemeral_public_key is required' } };
      if (!sess.keyPair) {
        sess.keyPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
        sess.myPubHex = bytesToHex(new Uint8Array(await crypto.subtle.exportKey('raw', sess.keyPair.publicKey)));
      }
      const sharedSecretHex = await deriveSharedSecretHexWebCrypto(sess.keyPair.privateKey, jsonBody.ephemeral_public_key, sid);
      const db = load();
      const peerId = jsonBody.device_id || sess.remote.device_id;
      const peerRecord = {
        device_id: peerId,
        device_name: jsonBody.device_name || sess.remote.device_name,
        platform: jsonBody.platform || sess.remote.platform,
        fingerprint: jsonBody.fingerprint || sess.remote.fingerprint,
        shared_secret: sharedSecretHex,
        host: jsonBody.host || sess.remote.host || headers._remote_ip || '',
        port: Number(jsonBody.port) || sess.remote.port || 18473,
        status: 'Paired',
        last_sync_at: null
      };
      const exists = (db.devices || []).find((d) => d.device_id === peerId);
      db.devices = exists ? db.devices.map((d) => (d.device_id === peerId ? { ...d, ...peerRecord } : d)) : [...(db.devices || []), peerRecord];
      save(db);
      sess.status = 'Completed';
      sess.paired_device = peerRecord;
      const self = localStore.getCurrentDevice();
      if (typeof window.__onOutgoingPairEvent === 'function') {
        window.__onOutgoingPairEvent('pairing_approved', { session_id: sid, status: 'Completed', device: peerRecord });
      }
      return {
        status: 200,
        body: {
          status: 'Completed',
          session_id: sid,
          ephemeral_public_key: sess.myPubHex,
          peer_device: peerRecord,
          device: {
            device_id: self.device_id,
            device_name: self.device_name,
            platform: self.platform,
            public_key: `apk-${self.device_id}`,
            fingerprint: self.fingerprint
          }
        }
      };
    }

    const revMatch = cleanPath.match(/^\/api\/devices\/([^/]+)\/revoke$/);
    if (method === 'POST' && revMatch) {
      const devId = decodeURIComponent(revMatch[1]);
      const db = load();
      db.devices = (db.devices || []).map((d) => (d.device_id === devId ? { ...d, status: 'Revoked' } : d));
      save(db);
      return { status: 200, body: { ok: true } };
    }

    // Authenticated sync helper for Desktop/Android peers hitting this phone on port 18473
    const authenticateSync = async () => {
      const devId = headers['x-device-id'];
      const ts = headers['x-timestamp'];
      const nonce = headers['x-nonce'];
      const sig = headers['x-signature'];
      const db = load();
      const peer = (db.devices || []).find((d) => d.device_id === devId);
      if (!peer) return { err: { status: 403, body: { ok: false, error: 'Unknown or unpaired device' } } };
      if (peer.status !== 'Paired') return { err: { status: 403, body: { ok: false, error: `Device is ${peer.status}` } } };
      const ok = await verifySyncHmacWebCrypto(peer.shared_secret, { method, path, timestamp: ts, nonce, bodyStr: body || '', signature: sig });
      if (!ok) return { err: { status: 401, body: { ok: false, error: 'Invalid sync encryption signature' } } };
      return { peer, db };
    };

    if (method === 'POST' && cleanPath === '/api/sync/handshake') {
      const auth = await authenticateSync();
      if (auth.err) return auth.err;
      const self = localStore.getCurrentDevice();
      const vector = getLocalSyncVector(auth.db);
      return { status: 200, body: { ok: true, protocol_version: 1, device_id: self.device_id, vector } };
    }

    if (method === 'POST' && cleanPath === '/api/sync/pull') {
      const auth = await authenticateSync();
      if (auth.err) return auth.err;
      const remoteVector = jsonBody.vector || {};
      const limit = Number(jsonBody.limit) || 100;
      const operations = await getMissingLocalOpsWithChecksums(auth.db, remoteVector, limit);
      return { status: 200, body: { ok: true, operations } };
    }

    if (method === 'POST' && cleanPath === '/api/sync/push') {
      const auth = await authenticateSync();
      if (auth.err) return auth.err;
      const db = auth.db;
      const ops = Array.isArray(jsonBody.operations) ? jsonBody.operations : [];
      const { applied } = applyIncomingSyncOps(db, ops);
      const now = new Date().toISOString();
      db.devices = (db.devices || []).map((d) => (
        d.device_id === auth.peer.device_id ? { ...d, last_sync_at: now, last_seen_at: now } : d
      ));
      save(db);
      if (applied > 0 && typeof window.__onBackgroundSyncComplete === 'function') {
        setTimeout(() => window.__onBackgroundSyncComplete({ pulled: applied, pushed: 0, peer_name: auth.peer.device_name }), 20);
      }
      return { status: 200, body: { ok: true, applied, conflictsCreated: 0 } };
    }

    // Phone <-> Phone transaction sync endpoints (also work with GET/POST /api/transactions)
    if (method === 'GET' && cleanPath === '/api/transactions') {
      const qs = new URLSearchParams(queryStr);
      return { status: 200, body: localStore.getTransactions({ limit: Number(qs.get('limit')) || 2000 }) };
    }
    if (method === 'POST' && cleanPath === '/api/transactions') {
      return { status: 201, body: localStore.createTransaction(jsonBody) };
    }
    if (method === 'GET' && cleanPath === '/api/wallets') {
      return { status: 200, body: localStore.getWallets() };
    }
    if (method === 'GET' && cleanPath === '/api/categories') {
      return { status: 200, body: localStore.getCategories() };
    }
    if (method === 'POST' && cleanPath === '/api/sync/client-ack') {
      return { status: 200, body: { ok: true, synced_at: new Date().toISOString() } };
    }

    return { status: 404, body: { ok: false, error: 'Endpoint not found on Android peer' } };
  },
  _syncInFlight: {},
  _sendSignedPeerPost: async (baseUrl, selfDeviceId, peer, urlPath, bodyObj) => {
    const timestamp = String(Date.now());
    const rand = new Uint8Array(16);
    crypto.getRandomValues(rand);
    const nonce = bytesToHex(rand);
    const bodyStr = bodyObj ? JSON.stringify(bodyObj) : '';
    const signature = await signSyncHmacWebCrypto(peer.shared_secret, {
      method: 'POST',
      path: urlPath,
      timestamp,
      nonce,
      bodyStr
    });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(`${baseUrl}${urlPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Id': selfDeviceId,
          'X-Timestamp': timestamp,
          'X-Nonce': nonce,
          'X-Signature': signature
        },
        body: bodyStr,
        signal: ctrl.signal
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `Peer sync failed (${res.status})`);
      return json;
    } finally {
      clearTimeout(timer);
    }
  },
  syncPeer: async (id) => {
    if (localStore._syncInFlight[id]) return localStore._syncInFlight[id];
    const run = (async () => {
      const db = load();
      const peer = (db.devices || []).find((d) => d.device_id === id);
      if (!peer) throw new Error('Paired device not found');
      if (peer.status !== 'Paired') throw new Error(`Cannot sync: device is ${peer.status}`);

      const self = localStore.getCurrentDevice();
      const selfIps = new Set(Array.isArray(self.lan_ips) ? self.lan_ips : []);
      const candidates = [];
      if (peer.host && peer.port) candidates.push({ host: peer.host, port: peer.port });

      let baseUrl = '';
      for (const c of candidates) {
        if (!c.host || c.host === '127.0.0.1' || c.host === '0.0.0.0' || selfIps.has(c.host)) continue;
        const url = `http://${c.host}:${c.port}`;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 1600);
        try {
          const res = await fetch(`${url}/api/devices/self`, { signal: ctrl.signal });
          clearTimeout(timer);
          if (res.ok) {
            const dev = await res.json().catch(() => null);
            if (!dev || !dev.device_id || dev.device_id === self.device_id || (peer.device_id && dev.device_id !== peer.device_id)) {
              continue;
            }
            baseUrl = url;
            peer.host = c.host;
            peer.port = c.port;
            break;
          }
        } catch {
          clearTimeout(timer);
        }
      }

      const now = new Date().toISOString();
      if (!baseUrl) {
        db.syncSessions = [
          { id: db.nextId++, status: 'Failed', pulled_count: 0, pushed_count: 0, conflicts_count: 0, started_at: now, error_message: 'Device unreachable on Wi-Fi' },
          ...(db.syncSessions || []).slice(0, 39)
        ];
        save(db);
        throw new Error('Device unreachable on Wi-Fi');
      }

      let pulled = 0;
      let pushed = 0;
      try {
        if (peer.shared_secret && typeof crypto !== 'undefined' && crypto.subtle) {
          const freshDb = load();
          const localVector = getLocalSyncVector(freshDb);
          const handshake = await localStore._sendSignedPeerPost(baseUrl, self.device_id, peer, '/api/sync/handshake', {
            protocol_version: 1,
            vector: localVector
          });

          let pullMore = true;
          let pullCursor = { ...localVector };
          while (pullMore) {
            const pullRes = await localStore._sendSignedPeerPost(baseUrl, self.device_id, peer, '/api/sync/pull', {
              vector: pullCursor,
              limit: 100
            });
            const ops = pullRes.operations || [];
            if (ops.length === 0) break;
            const outcome = applyIncomingSyncOps(freshDb, ops);
            pulled += outcome.applied;
            for (const op of ops) {
              pullCursor[op.origin_device_id] = Math.max(Number(pullCursor[op.origin_device_id] || 0), Number(op.origin_sequence || 0));
            }
            pullMore = ops.length === 100;
          }

          const peerVector = handshake.vector || {};
          const toPush = await getMissingLocalOpsWithChecksums(freshDb, peerVector, 200);
          if (toPush.length > 0) {
            const pushRes = await localStore._sendSignedPeerPost(baseUrl, self.device_id, peer, '/api/sync/push', {
              operations: toPush
            });
            pushed = Number(pushRes.applied || toPush.length);
          }

          await fetch(`${baseUrl}/api/sync/client-ack`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ device_id: self.device_id, pulled, pushed })
          }).catch(() => {});

          freshDb.devices = (freshDb.devices || []).map((d) => (
            d.device_id === id ? { ...d, host: peer.host, port: peer.port, last_seen_at: now, last_sync_at: now } : d
          ));
          freshDb.syncSessions = [
            { id: freshDb.nextId++, status: 'Completed', pulled_count: pulled, pushed_count: pushed, conflicts_count: 0, started_at: now },
            ...(freshDb.syncSessions || []).slice(0, 39)
          ];
          save(freshDb);
          return { pulled, pushed, conflicts: 0 };
        }

        // Fallback if no shared_secret (merge only wallets/txns by uuid/signature)
        const remoteRes = await fetch(`${baseUrl}/api/transactions?limit=2000`);
        if (!remoteRes.ok) throw new Error(`Sync failed (${remoteRes.status})`);
        const remoteData = await remoteRes.json();
        const remoteTxns = remoteData.transactions || [];
        const sig = (t) => `${String(t.date || '').slice(0, 16)}|${t.type}|${Number(t.amount).toFixed(2)}|${t.category || ''}|${t.wallet || ''}|${t.memo || ''}`;
        const freshDb = load();
        const localSigs = new Set(freshDb.transactions.map(sig));
        const remoteSigs = new Set(remoteTxns.map(sig));
        for (const rt of remoteTxns) {
          if (!localSigs.has(sig(rt))) {
            freshDb.transactions.push({ ...rt, id: freshDb.nextId++, _synced: true });
            pulled += 1;
          }
        }
        for (const lt of freshDb.transactions) {
          if (!remoteSigs.has(sig(lt))) {
            const pushRes = await fetch(`${baseUrl}/api/transactions`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                date: lt.date, type: lt.type, category: lt.category, amount: lt.amount,
                wallet: lt.wallet, transfer_wallet: lt.transfer_wallet || null,
                memo: lt.memo || '', notes: lt.notes || '', fee: lt.fee || 0
              })
            });
            if (pushRes.ok) pushed += 1;
          }
        }
        freshDb.devices = (freshDb.devices || []).map((d) => (
          d.device_id === id ? { ...d, host: peer.host, port: peer.port, last_seen_at: now, last_sync_at: now } : d
        ));
        freshDb.syncSessions = [
          { id: freshDb.nextId++, status: 'Completed', pulled_count: pulled, pushed_count: pushed, conflicts_count: 0, started_at: now },
          ...(freshDb.syncSessions || []).slice(0, 39)
        ];
        save(freshDb);
        return { pulled, pushed, conflicts: 0 };
      } catch (err) {
        const failDb = load();
        failDb.syncSessions = [
          { id: failDb.nextId++, status: 'Failed', pulled_count: pulled, pushed_count: pushed, conflicts_count: 0, started_at: now, error_message: err.message },
          ...(failDb.syncSessions || []).slice(0, 39)
        ];
        save(failDb);
        throw err;
      }
    })();
    localStore._syncInFlight[id] = run;
    try {
      return await run;
    } finally {
      delete localStore._syncInFlight[id];
    }
  },
  syncAllPairedPeers: async () => {
    const db = load();
    const paired = (db.devices || []).filter((d) => d.status === 'Paired');
    if (paired.length === 0) return { synced: 0, pulled: 0, pushed: 0 };
    let pulled = 0;
    let pushed = 0;
    let synced = 0;
    for (const p of paired) {
      try {
        const res = await localStore.syncPeer(p.device_id);
        pulled += Number(res?.pulled || 0);
        pushed += Number(res?.pushed || 0);
        synced += 1;
      } catch {}
    }
    return { synced, pulled, pushed };
  },
  handleUdpPeerSeen: (peer) => {
    if (!peer || !peer.device_id) return;
    const db = load();
    const match = (db.devices || []).find((d) => d.device_id === peer.device_id && d.status === 'Paired');
    if (!match) return;
    const peerPort = Number(peer.port) || 0;
    if (peer.host && peerPort > 0) {
      db.devices = db.devices.map((d) => (
        d.device_id === peer.device_id
          ? { ...d, host: peer.host, port: peerPort, last_seen_at: new Date().toISOString() }
          : d
      ));
      save(db);
      localStore.syncPeer(peer.device_id)
        .then((res) => {
          if (res && (res.pulled > 0 || res.pushed > 0) && typeof window.__onBackgroundSyncComplete === 'function') {
            window.__onBackgroundSyncComplete({ ...res, peer_name: match.device_name });
          }
        })
        .catch(() => {});
    }
  },
  listConflicts: () => load().conflicts || [],
  resolveConflict: (id) => {
    const db = load();
    db.conflicts = (db.conflicts || []).filter((c) => String(c.conflict_id || c.id) !== String(id));
    save(db);
    return { ok: true };
  },
  listBackups: () => load().backups || [],
  createBackup: (passphrase) => {
    const db = load();
    const snapshot = JSON.stringify({ transactions: db.transactions, wallets: db.wallets, budgets: db.budgets, goals: db.goals, debts: db.debts });
    const encoded = btoa(unescape(encodeURIComponent(JSON.stringify({ v: 1, hint: String(passphrase).slice(0, 2), data: snapshot }))));
    const filename = `backup-${new Date().toISOString().slice(0, 10)}.mmbak`;
    const entry = {
      id: db.nextId++,
      filename,
      file_path: filename,
      record_count: db.transactions.length,
      created_at: new Date().toISOString(),
      size_bytes: encoded.length,
      counts: { transactions: db.transactions.length, wallets: db.wallets.length, budgets: db.budgets.length },
      encrypted_data: encoded
    };
    db.backups = [entry, ...(db.backups || [])];
    save(db);
    return entry;
  },
  previewBackup: (encrypted_data) => {
    const parsed = JSON.parse(decodeURIComponent(escape(atob(String(encrypted_data).trim()))));
    const inner = JSON.parse(parsed.data);
    return {
      exported_at: new Date().toISOString(),
      counts: { transactions: (inner.transactions || []).length, wallets: (inner.wallets || []).length, budgets: (inner.budgets || []).length }
    };
  },
  restoreBackup: (encrypted_data) => {
    const parsed = JSON.parse(decodeURIComponent(escape(atob(String(encrypted_data).trim()))));
    const inner = JSON.parse(parsed.data);
    const db = load();
    if (Array.isArray(inner.transactions)) db.transactions = inner.transactions;
    if (Array.isArray(inner.wallets)) db.wallets = inner.wallets;
    if (Array.isArray(inner.budgets)) db.budgets = inner.budgets;
    if (Array.isArray(inner.goals)) db.goals = inner.goals;
    if (Array.isArray(inner.debts)) db.debts = inner.debts;
    save(db);
    return { counts: { transactions: db.transactions.length } };
  },
  listYears: (mode = 'calendar') => {
    const db = load();
    const m = mode === 'fy' ? 'fy' : 'calendar';
    const keyOf = (iso) => {
      const y = parseInt(String(iso || '').slice(0, 4), 10);
      const mo = parseInt(String(iso || '').slice(5, 7), 10);
      if (!Number.isInteger(y)) return null;
      if (m === 'fy') { const fy = mo >= 4 ? y : y - 1; return `FY${fy}-${String(fy + 1).slice(-2)}`; }
      return String(y);
    };
    const boundsOf = (key) => {
      if (/^FY\d{4}-\d{2}$/i.test(key)) {
        const sy = parseInt(key.slice(2, 6), 10);
        return { label: `FY ${sy}-${String(sy + 1).slice(-2)} (Apr–Mar)`, startDate: `${sy}-04-01`, endDate: `${sy + 1}-03-31`, periodType: 'fy' };
      }
      return { label: `${key} (Jan–Dec)`, startDate: `${key}-01-01`, endDate: `${key}-12-31`, periodType: 'calendar' };
    };
    const map = new Map();
    for (const t of db.transactions || []) {
      const k = keyOf(t.date);
      if (!k) continue;
      if (!map.has(k)) map.set(k, { periodKey: k, ...boundsOf(k), status: 'Active', transactionCount: 0, totalIncome: 0, totalExpense: 0 });
      const b = map.get(k);
      b.transactionCount += 1;
      if (t.type === 'Income') b.totalIncome += Number(t.amount || 0);
      if (t.type === 'Expense') b.totalExpense += Number(t.amount || 0);
    }
    const curK = keyOf(new Date().toISOString());
    if (curK && !map.has(curK)) map.set(curK, { periodKey: curK, ...boundsOf(curK), status: 'Active', transactionCount: 0, totalIncome: 0, totalExpense: 0 });
    const list = Array.from(map.values()).map((b) => ({
      ...b,
      totalIncome: Math.round(b.totalIncome * 100) / 100,
      totalExpense: Math.round(b.totalExpense * 100) / 100,
      netSavings: Math.round((b.totalIncome - b.totalExpense) * 100) / 100
    }));
    const closed = (db.yearlyArchives || []).filter((a) => a.status === 'Closed');
    return [...list, ...closed].sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
  },
  getYearTransactions: (periodKey) => {
    const db = load();
    const arch = (db.yearlyArchives || []).find((a) => a.periodKey === periodKey && a.status === 'Closed');
    if (arch) return { periodKey, status: 'Closed', archive: arch, transactions: arch.transactions || [] };
    const isFy = /^FY\d{4}-\d{2}$/i.test(periodKey);
    const start = isFy ? `${periodKey.slice(2, 6)}-04-01` : `${periodKey}-01-01`;
    const end = isFy ? `${Number(periodKey.slice(2, 6)) + 1}-03-31T23:59:59.999Z` : `${periodKey}-12-31T23:59:59.999Z`;
    const txns = (db.transactions || []).filter((t) => String(t.date || '') >= start && String(t.date || '') <= end);
    return { periodKey, status: 'Active', archive: null, transactions: txns };
  },
  backupYear: (periodKey) => {
    const entry = localStore.createBackup('local-auto-backup-key');
    return { periodKey, backupFilePath: entry.filename, csvFilePath: null };
  },
  closeYear: (periodKey, { mode = 'calendar' } = {}) => {
    const { transactions: txns } = localStore.getYearTransactions(periodKey);
    if (txns.length === 0) throw new Error(`No active transactions found in ${periodKey}`);
    localStore.createBackup('local-auto-backup-key');
    const db = load();
    const idSet = new Set(txns.map((t) => t.id));
    const deltas = {};
    let inc = 0; let exp = 0;
    for (const t of txns) {
      const amt = Number(t.amount || 0);
      if (t.type === 'Income') { inc += amt; deltas[t.wallet] = (deltas[t.wallet] || 0) + amt; }
      else if (t.type === 'Expense') { exp += amt; deltas[t.wallet] = (deltas[t.wallet] || 0) - amt; }
      else if (t.type === 'Transfer') {
        deltas[t.wallet] = (deltas[t.wallet] || 0) - (amt + Number(t.fee || 0));
        if (t.transfer_wallet) deltas[t.transfer_wallet] = (deltas[t.transfer_wallet] || 0) + amt;
      }
    }
    db.wallets.forEach((w) => { w.initial_balance = Math.round((Number(w.initial_balance || 0) + (deltas[w.name] || 0)) * 100) / 100; });
    db.transactions = db.transactions.filter((t) => !idSet.has(t.id));
    const isFy = /^FY\d{4}-\d{2}$/i.test(periodKey) || mode === 'fy';
    const sy = isFy ? Number(periodKey.replace(/^FY/i, '').slice(0, 4)) : Number(periodKey);
    db.yearlyArchives = db.yearlyArchives || [];
    db.yearlyArchives.push({
      periodKey,
      label: isFy ? `FY ${sy}-${String(sy + 1).slice(-2)} (Apr–Mar)` : `${sy} (Jan–Dec)`,
      periodType: isFy ? 'fy' : 'calendar',
      startDate: isFy ? `${sy}-04-01` : `${sy}-01-01`,
      endDate: isFy ? `${sy + 1}-03-31` : `${sy}-12-31`,
      status: 'Closed',
      transactionCount: txns.length,
      totalIncome: Math.round(inc * 100) / 100,
      totalExpense: Math.round(exp * 100) / 100,
      netSavings: Math.round((inc - exp) * 100) / 100,
      deltas,
      transactions: txns,
      closedAt: new Date().toISOString()
    });
    save(db);
    return { ok: true, periodKey, archivedCount: txns.length };
  },
  restoreYear: (periodKey) => {
    const db = load();
    const arch = (db.yearlyArchives || []).find((a) => a.periodKey === periodKey && a.status === 'Closed');
    if (!arch) throw new Error(`No closed archive found for ${periodKey}`);
    const deltas = arch.deltas || {};
    db.wallets.forEach((w) => { w.initial_balance = Math.round((Number(w.initial_balance || 0) - (deltas[w.name] || 0)) * 100) / 100; });
    db.transactions = [...(arch.transactions || []), ...db.transactions];
    arch.status = 'Restored';
    save(db);
    return { ok: true, periodKey, restoredCount: (arch.transactions || []).length };
  }
};

if (typeof window !== 'undefined' && window.RupeeTrackHttp) {
  window.__handleNativeHttpRequest = async (req) => {
    try {
      const result = await localStore.handleNativeHttpRequest(req || {});
      window.RupeeTrackHttp.respond(req.reqId, result.status || 200, JSON.stringify(result.body ?? {}));
    } catch (err) {
      try {
        window.RupeeTrackHttp.respond(req.reqId, 500, JSON.stringify({ ok: false, error: err?.message || 'Android HTTP error' }));
      } catch {}
    }
  };
  try {
    localStore.getCurrentDevice();
    window.RupeeTrackHttp.setReady(true);
  } catch {}
}
